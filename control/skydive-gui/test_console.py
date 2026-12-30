import asyncio
import time
from unittest.mock import patch
from console import Console, KEYS
import json
from queue import Queue
from types import SimpleNamespace
from unittest.mock import Mock
import socket
import subprocess
import unittest

import numpy as np
from websockets.asyncio.client import connect

from sensors import CAM, CFG, CHANNELS, Capture, TipBaseline, TAC, delta_image, depth_image, tactile


def stalled_camera(mode, output, done):
    # Model a camera extension that holds the interpreter lock for 800 ms.
    import ctypes
    time.sleep(.4)
    output.put(({}, {"scene":"starting"}))
    time.sleep(.04)  # let the multiprocessing queue feeder publish the start marker
    ctypes.PyDLL(None).usleep(800000)
    output.put(({}, {"scene":"device busy"}))
    while not done.value:
        time.sleep(.04)


class Tests(unittest.IsolatedAsyncioTestCase):
    def test_camera_stall(self):
        console = Console("sim")
        with patch("sensors.capture", stalled_camera):
            console.start()
        try:
            deadline = time.monotonic()+6
            during = 0
            while time.monotonic() < deadline:
                console.poll()
                both = all(console.links[s, "arm"].state()["ready"] for s in ("left","right"))
                if console.sensors.errors.get("scene") == "starting" and both:
                    during += 1
                if console.sensors.errors.get("scene") == "device busy" and both:
                    break
                time.sleep(.01)
            self.assertGreater(during, 5)
            self.assertEqual(console.sensors.errors.get("scene"), "device busy")
            self.assertTrue(all(console.links[k].state()["ready"] for k in KEYS))
        finally:
            console.close()

    def test_tactile_order(self):
        output = Queue()
        output.cancel_join_thread = Mock()
        pair = {}
        counts = [0]*10
        def frame(channel, timeout):
            self.assertEqual(timeout, 0.0)
            counts[channel] += 1
            field = np.full((60,60,3), 100, np.uint8)
            if counts[channel] > TAC["baseline_frames"]:
                field[10,11,0] -= channel+1
            return {"ts":counts[channel], "content":{"DEFORM3_SE":field}}
        for side in ("left","right"):
            device = Mock()
            device.start.return_value = True
            device.fetch_tactile_frame.side_effect = frame
            pair[side] = SimpleNamespace(device=device)
        with tactile(pair, output):
            batch = output.get(timeout=2)
        self.assertEqual(len(batch), 10)
        for side, first in (("left",10),("right",5)):
            for i in range(5):
                _, image, peak = batch[f"{side}.tip{i}"]
                self.assertEqual(peak, first-i)
                self.assertTrue(image.startswith(bytes([255,216])))
            pair[side].device.stop.assert_called_once()
            pair[side].device.set_enable_state.assert_not_called()
            pair[side].device.set_joint_position.assert_not_called()

    def test_baseline(self):
        a,b = TipBaseline(2), TipBaseline(2)
        sample = np.full((60,60,3), 90, np.uint8)
        self.assertIsNone(a.push(1, sample))
        self.assertIsNone(b.push(1, sample+10))
        self.assertIsNone(a.push(1, sample+10))
        self.assertIsNone(a.push(2, sample+2))
        self.assertEqual(a.push(3, sample+1)[1], 0)
        changed = sample+1
        changed[0,0,:2] = [88,95]
        self.assertEqual(a.push(4, changed)[1], 5)
        self.assertEqual(a.push(5, changed)[1], 5)
        self.assertEqual(b.n, 1)
        with self.assertRaises(ValueError):
            b.push(2, sample*np.nan)
        self.assertIsNone(b.push(2, sample+10))
        self.assertEqual(b.push(3, sample+10)[1], 0)

    def test_scene_reconnect(self):
        self.assertEqual(CHANNELS[:6], ["scene.color", "scene.depth", "left.color",
                                         "left.depth", "right.color", "right.depth"])
        self.assertEqual(CHANNELS[6:16], [f"{s}.tip{i}" for s in ("left","right") for i in range(5)])
        self.assertEqual(CHANNELS[16:], ["scene2.color", "scene2.depth"])
        for side in ("scene", "scene2", "left", "right"):
            with self.subTest(side=side):
                self.check_camera_reconnect(side)

    def check_camera_reconnect(self, side):
        camera = Capture()
        camera.video_present = Mock(side_effect=[False, True, True])
        spec = CAM[side]
        rs = Mock()
        pipe = rs.pipeline.return_value
        profile = Mock()
        profile.get_device.return_value.first_depth_sensor.return_value.get_depth_scale.return_value = .001
        pipe.start.side_effect = [RuntimeError("unplugged"), profile]
        frames = Mock()
        frames.get_color_frame.return_value.get_data.return_value = np.zeros((3,4,3), np.uint8)
        frames.get_depth_frame.return_value.get_data.return_value = np.full((3,4), 750, np.uint16)
        calls = []
        def read(timeout):
            calls.append(timeout)
            if len(calls) == spec["capture_fps"]:
                camera.stop.set()
            return frames
        pipe.wait_for_frames.side_effect = read
        with patch.dict("sys.modules", pyrealsense2=rs), patch.dict(CFG, retry_s=0), patch("sensors.jpeg", return_value=b"frame") as encode, patch("builtins.print"):
            camera.run_camera(side, spec)
        self.assertFalse(camera.errors)
        expected = {f"{side}.color", f"{side}.depth"}
        self.assertEqual(set(camera.frames), expected)
        self.assertEqual(pipe.start.call_count, 2)
        self.assertEqual(encode.call_count, len(expected)*min(spec["capture_fps"], CFG["fps"]))
        cfg = rs.config.return_value
        cfg.enable_device.assert_called_with(spec["serial"])
        cfg.enable_stream.assert_any_call(rs.stream.color, *spec["color_size"], rs.format.bgr8, spec["capture_fps"])
        self.assertEqual(cfg.enable_stream.call_count, len(expected) * pipe.start.call_count)
        cfg.enable_stream.assert_any_call(rs.stream.depth, *spec["depth_size"], rs.format.z16, spec["capture_fps"])

    def test_heat_and_depth(self):
        mid = np.array([[1000]], np.uint16)
        self.assertFalse(np.array_equal(depth_image(mid,.001), depth_image(mid,.001,"left")))
        field = np.zeros((60,60,3))
        field[6,11] = (.3, .4, 0)
        image, peak = delta_image(field)
        self.assertEqual(peak, .5)
        self.assertFalse(np.array_equal(image[6,11], image[0,0]))
        self.assertTrue((depth_image(np.zeros((2,2),np.uint16), .001)==0).all())

    async def test_loopback(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1",0))
            port = s.getsockname()[1]
        host = f"127.0.0.1:{port}"
        def ws(path):
            return connect(f"ws://{host}/{path}", origin="http://"+host, proxy=None)
        server = subprocess.Popen(["./run.sh","--mode","sim","--port",str(port)], stdout=-1)
        try:
            banner = await asyncio.wait_for(asyncio.to_thread(server.stdout.readline), 10)
            self.assertIn(b"| sim |", banner)
            async with ws("control") as c:
                async def send(op, **data):
                    await c.send(json.dumps(dict(op=op, **data)))
                async def until(check):
                    for _ in range(200):
                        data = json.loads(await asyncio.wait_for(c.recv(), 3))
                        if check(data):
                            return data
                        if "error" in data:
                            self.fail(str(data))
                    self.fail(str(data))
                info = json.loads(await c.recv())["info"]
                self.assertEqual(info["mode"],"sim")
                self.assertEqual(len(info["channels"]),18)
                self.assertEqual(len(info["handLimits"]),22)
                snap = await until(lambda d: all(x["ready"] for side in d["state"]["devices"].values()
                                                for x in side.values()) and
                                   all(x["live"] for x in d["state"]["cameras"].values()))
                async with ws("video") as video:
                    await video.send("next")
                    seen = set()
                    while True:
                        frame = await asyncio.wait_for(video.recv(), 2)
                        if frame == "end":
                            break
                        self.assertEqual(frame[1:3], bytes([255,216]))
                        seen.add(frame[0])
                    self.assertEqual(seen,set(range(18)))
                await send("pose", side="left", kind="arm", values=[0]*7)
                await until(lambda d: "error" in d)
                await send("activate", on=True)
                await until(lambda d: d["state"]["active"])
                await send("move", side="right", kind="hand", index=21, value=500)
                await until(lambda d: "error" in d)
                for side in ("left","right"):
                    for kind in ("arm","hand"):
                        before = snap["state"]["devices"][side][kind]["actual"]
                        expected = before.copy()
                        expected[0] += 2
                        expected[-1] -= 2
                        await send("pose", side=side, kind=kind,
                                   values=[expected[0]]+[None]*(len(before)-2)+[expected[-1]])
                        def arrived(msg):
                            dev = msg["state"]["devices"][side][kind]
                            return dev["ready"] and dev["actual"]==expected and dev["target"]==expected
                        await until(arrived)
                await send("home",side="right",kind="hand")
                await until(lambda d: d["state"]["phase"]=="homing")
                await until(lambda d: not d["state"]["active"] and
                            d["state"]["devices"]["right"]["hand"]["actual"]==[0]*22 and
                            d["state"]["phase"]=="ready")
                await send("home")
                await until(lambda d: d["state"]["phase"]=="homing")
                await until(lambda d: d["state"]["phase"]=="ready")
                await send("disable")
                await until(lambda d: not d["state"]["active"])
        finally:
            server.terminate()
            await asyncio.to_thread(server.wait, 12)
            server.stdout.close()
            self.assertEqual(server.returncode, 0)
