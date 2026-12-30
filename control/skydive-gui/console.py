"""IPC adapters for the reconstructed desktop workers; all web angles in degrees."""
from functools import partial
import math
import multiprocessing as mp
from queue import Empty
import sys
import time

from sensors import ROOT, CFG, CHANNELS, Sensors, tactile

sys.path[:0] = [str(ROOT.parent), str(ROOT.parent/"sharpa_joint_pos_control")]
from franka_joint_pos_control import control as arm
from sharpa_joint_pos_control import control as hand
from devices import SIDES, devices

KINDS = ("arm", "hand")
KEYS = [(s, k) for s in SIDES for k in KINDS]


def preview_only(cfg, queue, done):
    # Camera mode never creates a physical motion session.
    try:
        with devices(cfg, False) as pair, tactile(pair, queue):
            done.wait()
    except Exception as exc:
        print("触觉预览不可用", exc, flush=True)


class Link:
    def __init__(self, ctx, cfg):
        self.cfg = cfg
        self.pipe, self.child = ctx.Pipe()
        self.queue = ctx.Queue(3)
        self.seq = 0
        self.sample = {}
        self.error = ""

    def poll(self):
        try:
            while True:
                self.sample = self.queue.get_nowait()
        except Empty:
            pass
        if not self.error:
            try:
                if self.pipe.poll():
                    self.error = self.pipe.recv()
            except (EOFError, OSError):
                self.error = "工作进程已断开"

    def send(self, kind, data=None):
        self.seq += 1
        self.pipe.send((self.seq, kind, time.monotonic(), data))

    def state(self):
        d = self.sample
        fresh = bool(d and not self.error and time.monotonic()-d["stamp"] < self.cfg["stale_ms"]/1000)
        busy = bool(d and (d["seq"] != self.seq or d["action"]))
        status = self.error or ("连接中" if not d else "反馈超时" if not fresh else "")
        if not status:
            status = {"stop":"停止中", "enable":"准备中", "reset":"复位中",
                      "joint":"运动中", "pose":"运动中"}.get(d["action"])
            if not status:
                status = (f"J{d['missed']} 未到位" if d.get("missed") else
                          "保持中" if d.get("holding") else "就绪" if d["ready"] else d.get("mode", "等待"))
        return dict(actual=d.get("q", []), target=d.get("goal", []), online=fresh,
                    ready=fresh and d["ready"] and not busy, busy=busy, status=status,
                    address=d.get("address",""), issue="fault" if self.error else "")


class Console:
    def __init__(self, mode):
        self.mode = mode
        self.cfg = {"arm":arm.configuration(), "hand":hand.configuration()}
        self.cfg["hand"]["tactile_preview"] = mode != "sim"
        ctx = self.ctx = mp.get_context("spawn")
        self.links = {(s,k): Link(ctx, self.cfg[k]) for s,k in KEYS}
        self.beat = ctx.Value("d", time.monotonic(), lock=False)
        self.done = ctx.Event()
        self.sensors = Sensors(mode, ctx.Queue(2))
        self.epoch = 0
        self.processes = []
        self.arm_processes = {}
        self.recovering = set()
        self.generation = 0
        self.resetting = set()

    def _start_arm(self, side, link):
        proc = self.ctx.Process(target=arm.worker, name=f"franka-{side}",
                                args=(self.cfg["arm"], side, self.mode != "real",
                                      link.child, link.queue, self.beat))
        try:
            proc.start()
        finally:
            link.child.close()
        self.arm_processes[side] = proc

    def _invalidate(self):
        # Every browser must acknowledge the new device state before enabling.
        self.epoch += 1
        self.generation += 1

    def _monitor_arm(self, side):
        key = side, "arm"
        link = self.links[key]
        proc = self.arm_processes[side]
        if not proc.is_alive() and not link.error:
            link.error = "工作进程已断开"
        d = link.state()
        # Include protective modes even if FCI keeps reporting measurements.
        unavailable = link.error or (link.sample and (
            not d["online"] or link.sample["mode"] not in ("Idle", "Move")
            or (link.sample["mode"] == "Move" and not link.sample["action"])))
        if unavailable and side not in self.recovering:
            self.recovering.add(side)
            self._invalidate()
            print(f"[Franka/{side}] input suspended: {d['status']}", flush=True)
        elif side in self.recovering and d["ready"]:
            self.recovering.remove(side)
            self._invalidate()
            print(f"[Franka/{side}] Idle, enable control again", flush=True)

    def _reconnect(self, side):
        if side not in SIDES:
            raise ValueError("Invalid arm")
        key = side, "arm"
        old = self.links[key]
        proc = self.arm_processes[side]
        if not old.error or proc.is_alive():
            raise ValueError("Arm worker still running")
        # Never reuse a failed worker's queue, sequence, goals or pipe.
        proc.join(timeout=0)
        new = Link(self.ctx, self.cfg["arm"])
        try:
            self._start_arm(side, new)
        except OSError:
            new.pipe.close()
            new.queue.close()
            raise
        self.links[key] = new
        old.pipe.close()
        old.queue.close()
        proc.close()
        self.resetting.discard(key)
        self.recovering.add(side)
        self._invalidate()
        print(f"[Franka/{side}] reconnect requested", flush=True)

    def start(self):
        def spawn(fn, *args):
            p = self.ctx.Process(target=fn, args=args)
            p.start()
            self.processes.append(p)
        sim = self.mode != "real"
        for side in SIDES:
            self._start_arm(side, self.links[side, "arm"])
        pipes = {s:self.links[s,"hand"].child for s in SIDES}
        queues = {s:self.links[s,"hand"].queue for s in SIDES}
        preview = partial(tactile, output=self.sensors.queue) if not sim else None
        spawn(hand.worker, self.cfg["hand"], sim, pipes, queues, self.beat, preview)
        if self.mode == "cameras":
            spawn(preview_only, self.cfg["hand"], self.sensors.queue, self.done)
        for child in pipes.values():
            child.close()
        self.sensors.start(self.ctx)

    def poll(self):
        now = time.monotonic()
        gap = now - self.beat.value
        self.beat.value = now
        if gap >= self.cfg["arm"]["stale_ms"]/1000:
            print(f"[Skydive] 后端控制轮询间隔 {gap*1000:.1f} ms", flush=True)
        for link in self.links.values():
            link.poll()
        for side in SIDES:
            self._monitor_arm(side)
        self.resetting = {k for k in self.resetting if self.links[k].state()["busy"] and not self.links[k].error}

    def info(self):
        return dict(mode=self.mode, channels=CHANNELS, depth=CFG["cameras"]["left"]["depth_m"],
                    depthRanges={s:c["depth_m"] for s,c in CFG["cameras"].items()},
                    scale=CFG["tactile"]["delta_scale"], units="deg",
                    armLimits=self.cfg["arm"]["limits"], handLimits=self.cfg["hand"]["limits"],
                    names=self.cfg["hand"]["names"], sides={s:self.cfg["arm"][s] for s in SIDES})

    def snapshot(self, session):
        states = {s:{k:self.links[s,k].state() for k in KINDS} for s in SIDES}
        for side in SIDES:
            states[side]["hand"]["resetTimeoutSeq"] = self.links[side,"hand"].sample.get("reset_timeout_seq")
        for side, proc in self.arm_processes.items():
            d = states[side]["arm"]
            d["canReconnect"] = bool(d["issue"] and not proc.is_alive())
            d["recovering"] = side in self.recovering
            if d["recovering"] and not d["issue"] and not self.links[side,"arm"].sample:
                d["status"] = "重连中"
        return dict(devices=states, generation=self.generation, active=session.get("active")==self.epoch,
                    phase="homing" if self.resetting else "ready", cameras=self.sensors.info())

    def dispatch(self, msg, session):
        op = msg["op"]
        if op == "disable":
            self.epoch += 1
            for link in self.links.values():
                if link.sample and not link.error:
                    try:
                        link.send("stop")
                    except OSError:
                        link.error = "停止指令未送达"
            return
        if self.resetting:
            raise ValueError("复位进行中")
        if self.generation and msg.get("generation") != self.generation and not (
                op == "activate" and msg.get("on") is False):
            raise ValueError("设备状态已变化，请刷新状态后重试")
        if op == "reconnect":
            if msg.get("kind") != "arm":
                raise ValueError("Invalid arm")
            self._reconnect(msg["side"])
            return
        if op == "activate":
            session["active"] = self.epoch if msg["on"] is True else None
            return
        if op == "home":
            keys = [(s,"arm") for s in SIDES] if "side" not in msg else [(msg["side"], msg["kind"])]
            if not all(self.links[k].state()["ready"] for k in keys):
                raise ValueError("请等待所选设备就绪")
            self.epoch += 1
            for key in keys:
                self.links[key].send("reset")
                self.resetting.add(key)
            return
        if op not in ("move", "pose") or session.get("active") != self.epoch:
            raise ValueError("请先激活控制")
        key = msg["side"], msg["kind"]
        link = self.links[key]
        current = link.state()
        if not current["ready"]:
            raise ValueError(current["status"])
        cfg = link.cfg
        ranges = cfg["limits"]
        if op == "move":
            i = msg["index"]
            if type(i) is not int or not 0 <= i < len(ranges):
                raise ValueError("无效关节")
            values = [None]*len(ranges)
            values[i] = msg["value"]
        else:
            values = msg["values"]
        if not isinstance(values, list) or len(values) != len(ranges) or all(v is None for v in values):
            raise ValueError("无效关节组")
        for i, (v,(lo,hi)) in enumerate(zip(values, ranges)):
            if v is not None and (type(v) not in (int,float) or not math.isfinite(v) or not lo <= v <= hi):
                raise ValueError(f"J{i+1} 目标超出可选范围")
        q, base = current["actual"], current["target"]
        if max(abs(a-b) for a,b in zip(q,base)) > cfg["tolerance_deg"]:
            base = q
        link.send("pose", (values, base))

    def close(self):
        self.done.set()
        for link in self.links.values():
            try:
                link.pipe.send(None)
            except OSError:
                pass
        self.sensors.close()
        for p in [*self.processes, *self.arm_processes.values()]:
            p.join()
