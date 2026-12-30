"""Franka-style click and reset handling for two 22-axis hands."""
from contextlib import nullcontext
import math
from pathlib import Path
from queue import Full
import signal
import time
import traceback

import yaml
from devices import SIDES, devices

ROOT = Path(__file__).resolve().parent


def pose(values):
    if len(values) != 22 or not all(math.isfinite(v) for v in values):
        raise ValueError("需要 22 个有效关节角")
    return tuple(values)


def configuration():
    cfg = yaml.safe_load((ROOT/"config.yaml").read_text())
    rows = yaml.safe_load((ROOT/"joints.yaml").read_text())["joints"]
    cfg["names"], low, high = zip(*rows)
    cfg["limits"] = tuple(zip(pose(low), pose(high)))
    cfg["reset_deg"] = pose(cfg["reset_deg"])
    for i, ((a, b), target) in enumerate(zip(cfg["limits"], cfg["reset_deg"])):
        if a >= b or not a <= target <= b:
            raise ValueError(f"J{i+1} 轨道范围或复位值无效")
    sdk = cfg["sdk"]
    if not (0 < sdk["speed_coeff"] <= .5 and 0 < sdk["current_coeff"] <= .6
            and 0 < cfg["feedback_ms"] < cfg["stale_ms"] < cfg["heartbeat_ms"]
            and .1 < cfg["setup_timeout_s"] < math.inf and 0 < sdk["discovery_s"] < math.inf
            and 0 < cfg["motion_timeout_s"] < math.inf and 0 < cfg["reset_timeout_s"] < math.inf
            and 0 < cfg["tolerance_deg"] < math.inf
            and 0 < cfg["sim_speed_deg_s"] < math.inf):
        raise ValueError("请检查 config.yaml 中的系数或时间设置")
    return cfg


def distance(a, b):
    return max(abs(x-y) for x, y in zip(a, b, strict=True))


class Session:
    def __init__(self, cfg, hand):
        self.cfg, self.hand = cfg, hand
        self.goal = None
        self.seq = 0
        self.missed = None
        self.action = ""

    def accept(self, command, q, now):
        self.seq, kind, stamp, data = command
        if kind == "stop":
            self.missed = None
            self.release()
            self.goal = q
            return
        if self.action or now-stamp >= self.cfg["stale_ms"]/1000:
            raise RuntimeError("设备忙碌或点击已过期")
        if kind == "reset":
            self.goal = self.cfg["reset_deg"]
        elif kind == "pose":
            values, base = data
            if self.missed is not None:
                base = q
            if len(values) != 22 or distance(q, pose(base)) > self.cfg["tolerance_deg"]:
                raise RuntimeError("关节数量错误或实际姿态已改变")
            for i, v in enumerate(values):
                lo, hi = self.cfg["limits"][i]
                if v is not None and not lo <= v <= hi:
                    raise ValueError(f"J{i+1} 超出可选范围")
            self.goal = tuple(x if v is None else v for x, v in zip(base, values))
            kind = "joint"
        elif kind == "joint":
            index, value, base = data
            if not 0 <= index < 22:
                raise ValueError("无效关节编号")
            lo, hi = self.cfg["limits"][index]
            if not lo <= value <= hi:
                raise ValueError(f"J{index+1} 超出可选范围")
            if self.missed is not None:
                base = q  # Never replay an unreachable target on a different axis.
            if distance(q, pose(base)) > self.cfg["tolerance_deg"]:
                raise RuntimeError("点击前姿态已变化，请重新核对")
            # Preserve the other axes even when their feedback exceeds the display range.
            self.goal = tuple(value if i == index else x for i, x in enumerate(base))
        else:
            raise ValueError(kind)
        self.missed = None
        self.origin = q
        self.kind = kind
        self.action = "enable"
        self.setup = iter(self.hand.prepare())
        self.deadline = now+self.cfg["setup_timeout_s"]

    def release(self):
        self.hand.request_stop()
        self.action = "" if self.hand.stopped() else "stop"

    def advance(self, q, now):
        if self.action == "stop":
            if self.hand.stopped():
                self.action = ""
        elif self.action == "enable":
            if now >= self.deadline:
                raise TimeoutError("SDK 初始化或使能未确认，未发送目标")
            if distance(q, self.origin) > self.cfg["tolerance_deg"]:
                raise RuntimeError("准备期间姿态变化，未发送目标")
            if self.setup is not None:
                try:
                    next(self.setup)
                except StopIteration:
                    self.setup = None
                return
            if not self.hand.ready():
                return
            if time.monotonic() >= self.deadline or time.monotonic()-now > self.cfg["stale_ms"]/1000:
                raise TimeoutError("准备超时，未发送目标")
            self.hand.send(self.goal)
            self.action = self.kind
            timeout = self.cfg["reset_timeout_s" if self.kind == "reset" else "motion_timeout_s"]
            self.deadline = time.monotonic()+timeout
            self.settled = 0
        elif self.action:
            if not self.hand.enabled():
                raise RuntimeError("运动中断使能")
            if now >= self.deadline:
                # An incomplete reset follows the same per-hand cancellation as a joint miss.
                i = max(range(len(q)), key=lambda j: abs(self.goal[j]-q[j]))
                self.missed = i + 1
                print(f"[Wave] {self.hand.address} J{i+1} 未到位，"
                      f"目标 {self.goal[i]:.2f}°，实测 {q[i]:.2f}°，取消本次目标", flush=True)
                self.release()
                return
            arrived = distance(q, self.goal) <= self.cfg["tolerance_deg"]
            self.settled = self.settled+1 if arrived else 0
            if self.settled >= 3:
                if self.action == "reset":
                    self.release()
                else:
                    self.action = ""
        elif self.hand.active and not self.hand.enabled():
            raise RuntimeError("保持期间断使能")

    def tick(self, command=None):
        q = pose(self.hand.read())
        now = time.monotonic()
        if self.goal is None:
            self.goal = q
        if command is not None:
            self.accept(command, q, now)
        else:
            self.advance(q, now)
        # Do not publish a pre-call timestamp as the next feedback frame.
        if time.monotonic()-now >= self.cfg["feedback_ms"]/1000:
            q = pose(self.hand.read())
            now = time.monotonic()
        if self.missed is not None:
            self.goal = q
        # Repeat the command ID in feedback so a skipped sample cannot lose the notice.
        reset_miss = self.missed is not None and self.kind == "reset"
        return dict(seq=self.seq, q=q, goal=self.goal, action=self.action, missed=self.missed,
                    reset_timeout_seq=self.seq if reset_miss else None,
                    ready=not self.action, stamp=now, address=self.hand.address,
                    holding=self.hand.active and not self.action)


def worker(cfg, sim, pipes, samples, heartbeat, preview=None):
    """One SDK manager. Each side accepts stops between setup and dispatch."""
    closing = False

    def shutdown(*_):
        nonlocal closing
        closing = True

    signal.signal(signal.SIGINT, signal.SIG_IGN)
    for sig in (signal.SIGHUP, signal.SIGTERM):
        signal.signal(sig, shutdown)
    side = ""
    try:
        with devices(cfg, sim) as pair, (preview(pair) if preview else nullcontext()):
            sessions = {s: Session(cfg, pair[s]) for s in SIDES}
            if not sim:
                for key in SIDES:
                    pair[key].can_send = lambda k=key: (
                        not closing and not pipes[k].poll()
                        and time.monotonic()-heartbeat.value < cfg["stale_ms"]/1000)
            while not closing:
                start = time.monotonic()
                for side in SIDES:
                    command = None
                    while pipes[side].poll():
                        command = pipes[side].recv()
                        if command is None:
                            return
                    if closing:
                        return
                    if time.monotonic()-heartbeat.value > cfg["heartbeat_ms"]/1000:
                        raise TimeoutError("界面心跳超时")
                    sample = sessions[side].tick(command)
                    try:
                        samples[side].put_nowait(sample)
                    except Full:
                        pass
                time.sleep(max(0, cfg["feedback_ms"]/1000-(time.monotonic()-start)))
    except Exception as exc:
        traceback.print_exc()
        for pipe in pipes.values():
            try:
                pipe.send(f"{side} {exc}".strip())
            except OSError:
                pass
