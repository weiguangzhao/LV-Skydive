"""Optional SDK integration test. Uses the previous project's MuJoCo server."""
import os
from pathlib import Path
import subprocess
import time
from unittest.mock import patch

import franky
from control import configuration, Franka, Session, distance


def exercise():
    cfg = configuration()
    robot = franky.Robot("127.0.0.88", realtime_config=franky.RealtimeConfig.Ignore)
    with patch.object(franky, "Robot", return_value=robot):
        arm = Franka(cfg, "left")
    session = Session(cfg, arm)

    def run(seq, kind, data=None):
        t = time.monotonic()
        state = session.tick((seq, kind, t, data))
        while not state["ready"]:
            if time.monotonic()-t > 12:
                raise TimeoutError(state)
            time.sleep(.02)
            state = session.tick()
        print(kind, round(time.monotonic()-t, 2), state["q"], flush=True)
        return state["q"]

    try:
        q = session.tick()["q"]
        print("initial", q, flush=True)
        q1 = run(1, "joint", (0, q[0]+2, q))
        assert abs(q1[0]-q[0]-2) < .5
        q2 = run(2, "reset")
        assert distance(q2, cfg["reset_deg"]) < .5
        session.tick((3, "joint", time.monotonic(), (0, 20, q2)))
        time.sleep(.15)
        q3 = run(4, "stop")
        assert q3[0] < 15
    finally:
        arm.stop()


if __name__ == "__main__":
    old = Path(configuration()["loopback"]["simulator_dir"]).expanduser()
    cache = Path(".cache").resolve()
    cache.mkdir(exist_ok=True)
    env = dict(os.environ, LD_LIBRARY_PATH="", HOME=str(cache), XDG_CACHE_HOME=str(cache))
    with subprocess.Popen([old/".sim/bin/python", old/"sim_server.py"],
                          stdin=-1, stdout=-1, env=env) as server:
        if server.stdout.readline() != b"READY\n":
            raise RuntimeError("MuJoCo failed to start")
        exercise()
