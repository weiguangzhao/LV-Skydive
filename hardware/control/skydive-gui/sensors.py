"""Latest-frame JPEG multiplexing. No control or device discovery at import."""
from contextlib import contextmanager
from pathlib import Path
from queue import Empty, Full
import signal
import sys
import threading
import time
import cv2
import numpy as np
import yaml

ROOT = Path(__file__).resolve().parent
CFG = yaml.safe_load((ROOT/"config.yaml").read_text())
CAM = CFG["cameras"]
TAC = CFG["tactile"]
CAMERA_GROUPS = {"scene": ("scene",), "scene2": ("scene2",), "wrists": ("left", "right")}
CAMERA_CHANNELS = [f"{side}.{view}" for side in ("scene","left","right","scene2")
                   for view in ("color","depth")]
TIP_CHANNELS = [f"{s}.tip{i}" for s in ("left", "right") for i in range(5)]
# Keep the original 16 wire IDs, including fingertips at 6..15.
CHANNELS = CAMERA_CHANNELS[:6] + TIP_CHANNELS + CAMERA_CHANNELS[6:]
cv2.setNumThreads(1)


def depth_image(depth, scale, side="scene"):
    lo, hi = CAM[side]["depth_m"]
    value = (hi-depth.astype(np.float32)*scale)/(hi-lo)
    out = cv2.applyColorMap(np.uint8(255*np.clip(value, 0, 1)), cv2.COLORMAP_TURBO)
    out[depth == 0] = 0
    return out


class TipBaseline:
    """Online per-pixel average, finalized independently for each fingertip."""
    def __init__(self, count):
        if not isinstance(count, int) or count < 1:
            raise ValueError("baseline_frames must be positive")
        self.count = count
        self.n = 0
        self.mean = np.zeros((60, 60, 3), np.float32)
        self.last = None

    def push(self, stamp, values):
        if stamp is None or stamp == self.last:
            return None
        field = np.asarray(values, np.float32).reshape(self.mean.shape)
        if not np.isfinite(field).all():
            raise ValueError("触觉数据无效")
        self.last = stamp
        if self.n < self.count:
            self.n += 1
            self.mean += (field-self.mean)/self.n
            return None
        return delta_image(field-self.mean)


def delta_image(delta):
    magnitude = np.linalg.norm(delta, axis=2)
    heat = np.uint8(np.clip(magnitude/TAC["delta_scale"], 0, 1)*255)
    return cv2.applyColorMap(heat, cv2.COLORMAP_TURBO), round(float(magnitude.max()), 4)


def jpeg(image):
    ok, data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, CFG["jpeg_quality"]])
    if not ok:
        raise ValueError("JPEG 编码失败")
    return data.tobytes()


@contextmanager
def tactile(pair, output):
    """The control process owns the same two Wave objects as the preview thread."""
    output.cancel_join_thread()
    stop = threading.Event()
    tips = {name: TipBaseline(TAC["baseline_frames"]) for name in TIP_CHANNELS}
    errors = {}
    active = {}
    for side, hand in pair.items():
        try:
            if hand.device.start():
                active[side] = hand.device
            else:
                print(side, "触觉启动失败", flush=True)
        except Exception as exc:
            print(side, "触觉不可用", exc, flush=True)

    def collect():
        while not stop.is_set():
            batch = {}
            for side, dev in active.items():
                for i, channel in enumerate(TAC[side]):
                    name = f"{side}.tip{i}"
                    try:
                        frame = dev.fetch_tactile_frame(channel, 0.0)
                        if not frame:
                            continue
                        result = tips[name].push(frame["ts"], frame["content"]["DEFORM3_SE"])
                        if result is None:
                            continue
                        heat, peak = result
                        batch[name] = (time.monotonic(), jpeg(heat), peak)
                    except Exception as exc:
                        if errors.get(name) != str(exc):
                            print(name, exc, flush=True)
                            errors[name] = str(exc)
            if batch:
                try:
                    output.put_nowait(batch)
                except Full:
                    pass
            stop.wait(1/TAC["fps"])

    thread = threading.Thread(target=collect, daemon=True)
    thread.start()
    try:
        yield
    finally:
        stop.set()
        thread.join()
        for dev in active.values():
            try:
                dev.stop()
            except Exception as exc:
                print("触觉停止失败", exc, flush=True)


class Sensors:
    """Only cached JPEG references are accessed from the WebSocket event loop."""
    def __init__(self, mode, queue):
        self.mode, self.queue = mode, queue
        self.frames, self.errors = {}, {}
        self.stop = threading.Event()
        self.threads = []

    def start(self, ctx):
        # An Event.set() waits for acknowledgements from waiters. A USB call
        # holding the child GIL must never delay shutdown in the parent.
        self.done = ctx.RawValue("b", 0)
        # Isolate each scene camera from wrist capture and from control IPC.
        groups = ("sim",) if self.mode == "sim" else CAMERA_GROUPS
        self.processes = []
        self.camera_errors = {}
        self.listen(self.queue, None)
        for group in groups:
            queue = ctx.Queue(2)
            process = ctx.Process(target=capture, name="Skydive-"+group,
                                  args=(group, queue, self.done))
            process.start()
            self.processes.append(process)
            self.listen(queue, group)

    def listen(self, queue, group):
        thread = threading.Thread(target=self.receive, args=(queue,group), daemon=True)
        self.threads.append(thread)
        thread.start()

    def receive(self, queue, group):
        while not self.stop.is_set():
            try:
                batch = queue.get(timeout=.15)
            except Empty:
                continue
            except (EOFError, OSError):
                return
            if group is not None:
                batch, errors = batch
                self.camera_errors[group] = errors
                self.errors = {k:v for part in self.camera_errors.copy().values() for k,v in part.items()}
            self.frames.update(batch)

    def info(self):
        now = time.monotonic()
        result = {}
        for name in CHANNELS:
            stamp, _, peak = self.frames.get(name, (0, None, None))
            live = now-stamp < 1.5 and stamp > 0
            error = self.errors.get(name.split(".")[0], "") if ".tip" not in name else ""
            result[name] = dict(live=live, peak=peak if live else None, error=error)
        return result

    def close(self):
        self.done.value = 1
        # Drain the JPEG queue until its producer has flushed the last batch.
        for process in self.processes:
            process.join(timeout=5)
            if process.is_alive():  # A disconnected USB device may hang inside the SDK.
                process.kill()
                process.join(timeout=1)
        self.stop.set()
        for thread in self.threads:
            thread.join(timeout=.5)


def capture(mode, output, done):
    """RealSense startup and USB waits may hold the GIL. Keep them out of control IPC."""
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    def shutdown(*_):
        done.value = 1
    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGHUP, shutdown)
    sdk = "rs254" if mode == "scene" else "camera"
    sys.path.insert(0, str(ROOT/"build"/sdk))
    cameras = Capture()
    tasks = [(cameras.synthetic, ())] if mode == "sim" else [
        (cameras.run_camera, (s, CAM[s])) for s in CAMERA_GROUPS[mode]]
    threads = [threading.Thread(target=fn, args=args, daemon=True) for fn, args in tasks]
    for thread in threads:
        thread.start()
    sent, reported = {}, {}
    try:
        while not done.value:
            time.sleep(.5/CFG["fps"])
            fresh = {k:v for k,v in cameras.frames.copy().items() if sent.get(k) != v[0]}
            errors = cameras.errors.copy()
            if not fresh and errors == reported:
                continue
            try:
                output.put_nowait((fresh, errors))
            except Full:
                continue
            reported = errors
            sent.update((k,v[0]) for k,v in fresh.items())
    finally:
        cameras.stop.set()
        for thread in threads:
            thread.join(timeout=3)


class Capture:
    def __init__(self):
        self.frames, self.errors = {}, {}
        self.stop = threading.Event()

    @staticmethod
    def video_present(spec):
        # L515 USB serial is the SDK serial padded with leading zeroes.
        if spec["model"] != "L515":
            return True
        for node in Path("/sys/class/video4linux").glob("video*/device/../serial"):
            try:
                serial = node.read_text().strip().lower().lstrip("0")
            except OSError:  # removed while enumerating
                continue
            if serial == spec["serial"].lower().lstrip("0"):
                return True
        return False

    def run_camera(self, side, spec):
        while not self.stop.is_set():
            if self.video_present(spec):
                self.camera(side, spec)
            else:
                self.errors[side] = f'{spec["model"]} {spec["serial"]} 未找到视频节点，等待重连'
            self.stop.wait(CFG["retry_s"])

    def camera(self, side, spec):
        pipe = None
        try:
            import pyrealsense2 as rs
            cfg = rs.config()
            cfg.enable_device(spec["serial"])
            fps = spec["capture_fps"]
            cfg.enable_stream(rs.stream.depth, *spec["depth_size"], rs.format.z16, fps)
            cfg.enable_stream(rs.stream.color, *spec["color_size"], rs.format.bgr8, fps)
            pipe = rs.pipeline()
            profile = pipe.start(cfg)
            scale = profile.get_device().first_depth_sensor().get_depth_scale()
            # Decimate by hardware frames to avoid jitter from USB scheduling.
            credit = 0
            while not self.stop.is_set():
                frames = pipe.wait_for_frames(CFG["timeout_ms"])
                credit += min(fps, CFG["fps"])
                if credit < fps:
                    continue
                credit -= fps
                self.errors.pop(side, None)
                for name, frame in (("color", frames.get_color_frame()), ("depth", frames.get_depth_frame())):
                    if not frame:
                        continue
                    image = np.asanyarray(frame.get_data())
                    if name == "depth":
                        image = depth_image(image, scale, side)
                    image = np.rot90(image, -spec["clockwise"]//90)
                    self.frames[f"{side}.{name}"] = time.monotonic(), jpeg(image), None
        except Exception as exc:
            if self.errors.get(side) != str(exc):
                self.errors[side] = str(exc)
                print("Camera", side, spec["serial"], exc, flush=True)
        finally:
            if pipe is not None:
                try:
                    pipe.stop()
                except RuntimeError:
                    pass

    def synthetic(self):
        y, x = np.mgrid[:60, :60]
        while not self.stop.is_set():
            t = time.monotonic()
            for i, name in enumerate(CHANNELS):
                peak = None
                if name in CAMERA_CHANNELS:
                    canvas = np.full((320, 408, 3), (64, 49, 29), np.uint8)
                    for n in range(0, 408, 32):
                        cv2.line(canvas, (n, 0), (n, 320), (84, 64, 45))
                        cv2.line(canvas, (0, n), (408, n), (84, 64, 45))
                    center = (int(201+70*np.sin(t*.8+i//2)), 155)
                    cv2.circle(canvas, center, 53, (199, 180, 71), -1, cv2.LINE_AA)
                    cv2.rectangle(canvas, (89, 188), (316, 208), (170, 135, 88), -1)
                    if name.endswith(".depth"):
                        canvas = depth_image(730-canvas[:, :, 0].astype(np.uint16)*3, .001, name.split(".")[0])
                    cv2.putText(canvas, "SIM   "+name, (20, 294), 0, .7, (255,)*3, 2, cv2.LINE_AA)
                else:
                    a = t*1.5+i
                    v = np.exp(-((x-30-12*np.sin(a))**2+(y-30-10*np.cos(a))**2)/130)
                    canvas, peak = delta_image(TAC["delta_scale"]*np.stack([v*.2, v*.1, v*(.62+.32*np.sin(a))], axis=2))
                self.frames[name] = t, jpeg(canvas), peak
            self.stop.wait(1/CFG["fps"])
