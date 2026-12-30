"""All angles outside the Franky adapter are degrees, ordered J1 to J7."""
import ipaddress
import math
import signal
import time
import traceback
from pathlib import Path
from queue import Full

import yaml

SIDES = ("left", "right")


def allowed(cfg, q):
    return len(q) == 7 and all(math.isfinite(x) and lo <= x <= hi
                               for x, (lo, hi) in zip(q, cfg["limits"]))


def configuration():
    cfg = yaml.safe_load(Path(__file__).with_name("config.yaml").read_text())
    if len({ipaddress.IPv4Address(cfg[s]) for s in SIDES}) != 2:
        raise ValueError("左右臂地址不能相同")
    cfg["limits"] = [(math.ceil(math.degrees(a)*10)/10, math.floor(math.degrees(b)*10)/10)
                     for a, b in zip(cfg["min_rad"], cfg["max_rad"], strict=True)]
    if (len(cfg["limits"]) != 7 or any(a >= b for a, b in cfg["limits"])
            or not allowed(cfg, cfg["reset_deg"])):
        raise ValueError("关节范围或复位角度无效")
    if not (0 < cfg["relative_dynamics_factor"] <= 1
            and 0 < cfg["feedback_ms"] < cfg["stale_ms"] < cfg["heartbeat_ms"]):
        raise ValueError("动力学系数或刷新周期无效")
    for k in ("motion_timeout_s", "tolerance_deg", "sim_speed_deg_s"):
        if not 0 < cfg[k] < math.inf:
            raise ValueError(k)
    return cfg


class Sim:
    def __init__(self, cfg, side):
        self.q = list(cfg["reset_deg"])
        lo, hi = cfg["limits"][0]
        self.q[0] = min(hi, max(lo, self.q[0] + (10 if side == "left" else -10)))
        self.speed = cfg["sim_speed_deg_s"]
        self.target = None
        self.last = time.monotonic()

    def read(self):
        now = time.monotonic()
        step = (now - self.last) * self.speed
        self.last = now
        if self.target:
            self.q = [x + max(-step, min(step, y-x)) for x, y in zip(self.q, self.target)]
            if distance(self.q, self.target) < 1e-6:
                self.target = None
        return tuple(self.q), "Move" if self.target else "Idle", bool(self.target)

    def move(self, q):
        self.target = q

    def stop(self):
        self.target = None


class Franka:
    def __init__(self, cfg, side):
        import franky
        self.sdk = franky
        self.robot = franky.Robot(cfg[side], realtime_config=franky.RealtimeConfig.Enforce)
        self.robot.relative_dynamics_factor = cfg["relative_dynamics_factor"]
        self.frame = -1
        self.stale = cfg["stale_ms"]/1000
        self.owned = False

    def read(self):
        state = self.robot.state
        frame = state.time.to_msec()
        now = time.monotonic()
        if frame < self.frame:
            raise RuntimeError("机器人时钟回退")
        if frame != self.frame:
            self.frame, self.updated = frame, now
        if now - self.updated > self.stale:
            raise TimeoutError("FCI 反馈停滞")
        if self.owned and self.robot.poll_motion():
            self.owned = False
        return tuple(map(math.degrees, state.q)), state.robot_mode.name, self.owned

    def move(self, q):
        import numpy as np
        motion = self.sdk.JointMotion(np.deg2rad(q))
        self.robot.move(motion, asynchronous=True)
        self.owned = True

    def stop(self):
        if not self.owned:
            return
        try:
            if not self.robot.poll_motion():
                self.robot.move(self.sdk.JointStopMotion(), asynchronous=True)
                if not self.robot.join_motion(timeout=1.0):
                    raise TimeoutError("停止超时")
        except Exception:
            self.robot.stop()
            raise
        finally:
            self.owned = False


def distance(a, b):
    return max(abs(x-y) for x, y in zip(a, b, strict=True))


class Session:
    def __init__(self, cfg, arm):
        self.cfg, self.arm = cfg, arm
        self.goal = self.start = None
        self.resync = False
        self.action = ""
        self.seq = 0

    def tick(self, command=None):
        q, mode, moving = self.arm.read()
        now = time.monotonic()
        if len(q) != 7 or not all(map(math.isfinite, q)):
            raise ValueError("反馈无效")
        if self.start is None:
            self.start = q
            self.goal = q
        valid = allowed(self.cfg, q)
        ready = valid and mode == "Idle" and not moving
        if not self.action:
            # The connection can survive a protective stop or manual guiding.
            if not ready:
                self.resync = True
            elif self.resync:
                self.goal = self.start = q
                self.resync = False
        if self.action:
            if not valid or mode not in ("Move", "Idle"):
                raise RuntimeError("运动中反馈越界或模式异常 " + mode)
            if now - self.sent > self.cfg["motion_timeout_s"]:
                raise TimeoutError("运动超时")
            if ready:
                if self.action == "stop":
                    self.goal = q
                elif distance(q, self.goal) > self.cfg["tolerance_deg"]:
                    raise RuntimeError("运动结束但关节未到位")
                self.action = ""
        if command:
            self.seq, kind, stamp, data = command
            if kind == "stop":
                self.arm.stop()
                self.action, self.sent = "stop", now
            else:
                if not ready or self.action or now-stamp > self.cfg["stale_ms"]/1000:
                    raise RuntimeError("指令已过期或机械臂未就绪")
                if kind == "reset":
                    goal = tuple(self.cfg["reset_deg"])
                elif kind == "pose":
                    # Skydive supplies one sparse stroke in degrees.
                    values, base = data
                    if len(values) != 7 or distance(q, base) > self.cfg["tolerance_deg"]:
                        raise RuntimeError("关节数量错误或实际姿态已改变")
                    goal = tuple(x if v is None else v for x, v in zip(base, values))
                elif kind == "joint":
                    index, value, base = data
                    if distance(q, base) > self.cfg["tolerance_deg"]:
                        raise RuntimeError("实际姿态已改变，请重新检查")
                    goal = list(base)
                    goal[index] = value
                    goal = tuple(goal)
                else:
                    raise ValueError(kind)
                if not allowed(self.cfg, goal):
                    raise ValueError("目标超出限制")
                self.arm.move(goal)
                self.goal, self.action, self.sent = goal, kind, now
        return dict(seq=self.seq, q=q, goal=self.goal, start=self.start, action=self.action,
                    ready=ready and not self.action, stamp=now, mode=mode if valid else "超出控制范围")


def worker(cfg, side, sim, pipe, samples, heartbeat):
    """One SDK owner per arm. Never block motion monitoring on GUI output."""
    closing = False

    def request_exit(*_):
        nonlocal closing
        closing = True

    signal.signal(signal.SIGINT, signal.SIG_IGN)
    for sig in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, request_exit)
    arm = None
    try:
        arm = (Sim if sim else Franka)(cfg, side)
        session = Session(cfg, arm)
        while not closing:
            command = None
            while pipe.poll():
                command = pipe.recv()
                if command is None:
                    return
            if closing:
                return
            if time.monotonic() - heartbeat.value > cfg["heartbeat_ms"]/1000:
                raise TimeoutError("界面心跳中断")
            sample = session.tick(command)
            try:
                samples.put_nowait(sample)
            except Full:
                pass
            time.sleep(cfg["feedback_ms"]/1000)
    except Exception as exc:
        traceback.print_exc()
        pipe.send(str(exc) or type(exc).__name__)
    finally:
        if arm:
            arm.stop()
