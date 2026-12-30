"""Sharpa Wave SDK 5.0.11 adapter. Hardware imports happen only in real mode."""
from contextlib import ExitStack, contextmanager
import math
from pathlib import Path
import sys
import time

SIDES = ("left", "right")


def sdk_module(cfg):
    folder = Path(cfg["sdk"]["python_path"]).expanduser().resolve(strict=True)
    sys.path.insert(0, str(folder))
    import sharpa
    if not Path(sharpa.__file__).resolve().is_relative_to(folder):
        raise ImportError("Sharpa Python SDK 路径错误")
    return sharpa


def call(method, *args):
    reply = method(*args)
    error, value = reply if isinstance(reply, tuple) else (reply, None)
    if error.code:
        raise RuntimeError(f"{method.__name__} [{error.code}] {error.message}")
    return value


def select(sdk, devices, side, spec):
    candidates = [d for d in devices if d.device_type == sdk.DeviceType.HAND
                  and d.hand_side == getattr(sdk.HandSide, side.upper())
                  and all(not spec.get(k) or getattr(d, k) == spec[k] for k in ("ip", "sn"))]
    if len(candidates) > 1:
        raise RuntimeError(f"{side} 匹配多只手，请在 config.yaml 指定 sn 或 ip")
    if not candidates:
        return None
    device = candidates[0]
    if device.status.error_code:
        raise RuntimeError(f"{side} {device.sn} 设备错误 {device.status.error_code}")
    return device


class Wave:
    def __init__(self, sdk, device, info, cfg):
        self.sdk, self.device, self.cfg = sdk, device, cfg
        self.address = f"{info.ip}  {info.sn}"
        self.active = False
        self.packet = self.switch_time = 0
        self.stop_started = None
        self.can_send = lambda: True

    def read(self):
        w = self.device
        faults = w.get_fault_code()
        if faults:
            raise RuntimeError(f"Wave 故障 {faults}")
        stamp = w.get_states().host_recv_time_us
        age = time.time_ns()//1000 - stamp
        if stamp < self.packet or not 0 <= age < self.cfg["stale_ms"]*1000:
            raise TimeoutError("Wave 关节反馈过期")
        self.packet = stamp
        return tuple(map(float, call(w.get_joint_position_degree)))

    def prepare(self):
        """Only after an explicit motion request. POSITION can itself enable motors."""
        if self.active:
            return
        w, sdk, opts = self.device, self.sdk, self.cfg["sdk"]
        self.active = True
        for key in ("speed_coeff", "current_coeff"):
            getter = getattr(w, "get_"+key)
            desired = opts[key]
            before = call(getter)
            if not math.isclose(before, desired, abs_tol=1e-5):
                call(getattr(w, "set_"+key), desired)
                print(f"[Wave] {self.address} {key} {before:g} -> {desired:g}", flush=True)
                yield
        # Both setters can enable motors and block for hundreds of milliseconds.
        # Do not rewrite an already configured hand on every motion.
        if call(w.get_control_source) != sdk.ControlSource.SDK:
            call(w.set_control_source, sdk.ControlSource.SDK)
            yield
        if call(w.get_control_mode) != sdk.ControlMode.POSITION:
            call(w.set_control_mode, sdk.ControlMode.POSITION)
        elif not self.enabled():
            call(w.set_enable_state, True)
        self.switch_time = time.time_ns()//1000

    def ready(self):
        if not self.active or self.packet <= self.switch_time:
            return False
        w = self.device
        if not call(w.get_enable_state):
            return False
        if (call(w.get_control_mode) != self.sdk.ControlMode.POSITION or
                call(w.get_control_source) != self.sdk.ControlSource.SDK):
            raise RuntimeError("SDK 控制源或 POSITION 模式未确认")
        for key in ("speed_coeff", "current_coeff"):
            value = call(getattr(w, "get_"+key))
            desired = self.cfg["sdk"][key]
            if not math.isclose(value, desired, abs_tol=1e-5):
                raise RuntimeError(f"{key} 回读 {value:g}，目标 {desired:g}")
        return True

    def send(self, goal):
        if not self.active or not self.can_send():
            raise RuntimeError("发送前已取消，未下发目标")
        # Submit the complete pose once and let the Wave SDK interpolate.
        call(self.device.set_joint_position, list(map(math.radians, goal)), True)

    def enabled(self):
        return bool(call(self.device.get_enable_state))

    def request_stop(self):
        if self.active and self.stop_started is None:
            self.stop_started = time.monotonic()
            call(self.device.set_enable_state, False)

    def stopped(self):
        if not self.active:
            return True
        elapsed = time.monotonic()-self.stop_started
        if elapsed > self.cfg["setup_timeout_s"]:
            raise TimeoutError(f"{self.address} 断使能未确认，请现场检查")
        # SDK call time counts toward the transition. Poll on later frames
        # when the reported state still lags behind the command.
        if elapsed >= .08 and not self.enabled():
            self.stop_started = None
            self.active = False
            return True
        return False

    def stop(self):
        # Blocking wait only for process teardown, after accepting no more input.
        self.request_stop()
        while not self.stopped():
            time.sleep(.01)


class Sim:
    def __init__(self, cfg, side):
        self.address = "SIM · " + side.upper()
        self.q = tuple((lo+hi)/2 for lo, hi in cfg["limits"])
        self.step = cfg["sim_speed_deg_s"]*cfg["feedback_ms"]/1000
        self.goal = self.q
        self.active = False

    def read(self):
        self.q = tuple(x+max(-self.step, min(self.step, g-x)) for x, g in zip(self.q, self.goal))
        return self.q

    def prepare(self):
        self.active = True
        return iter(())

    def ready(self):
        return self.active

    def enabled(self):
        return self.active

    def send(self, goal):
        self.goal = goal

    def request_stop(self):
        self.active = False
        self.goal = self.q

    def stopped(self):
        return True


@contextmanager
def devices(cfg, sim):
    if sim:
        yield {side: Sim(cfg, side) for side in SIDES}
        return
    sdk = sdk_module(cfg)
    manager = sdk.SharpaWaveManager.get_instance()
    deadline = time.monotonic()+cfg["sdk"]["discovery_s"]
    while True:
        found = manager.get_all_devices()
        match = {s: select(sdk, found, s, cfg[s]) for s in SIDES}
        if all(match.values()):
            break
        if time.monotonic() >= deadline:
            raise TimeoutError("未发现设备 " + ", ".join(s for s in SIDES if not match[s]))
        time.sleep(.2)
    if match["left"].sn == match["right"].sn:
        raise RuntimeError("左右手序列号相同")
    with ExitStack() as stack:
        pair = {}
        for side, info in match.items():
            hand = manager.connect(info.sn, skip_tactile=not cfg.get("tactile_preview", False))
            stack.callback(manager.disconnect, info.sn)
            if not select(sdk, [hand.get_device_info()], side, {"ip": info.ip, "sn": info.sn}):
                raise RuntimeError(f"{side} 连接后身份不符")
            pair[side] = Wave(sdk, hand, info, cfg)
            print(f"[Wave] {side} {pair[side].address}", flush=True)
        for hand in pair.values():
            stack.callback(hand.stop)
        deadline = time.monotonic()+cfg["sdk"]["discovery_s"]
        while not all(h.device.is_hand_ready() and h.device.get_states().host_recv_time_us
                      for h in pair.values()):
            if time.monotonic() >= deadline:
                raise TimeoutError("手部关节通道未就绪")
            time.sleep(.02)
        yield pair
