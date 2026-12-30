"""Exercise real multiprocessing IPC with simulated arms only."""
import time
import unittest
from unittest.mock import Mock, patch

from console import Console, arm


def fail_connect(cfg, side, sim, pipe, samples, beat):
    assert sim
    pipe.send("Net Exception")


class Recovery(unittest.TestCase):
    def wait(self, condition):
        end = time.monotonic() + 6
        while time.monotonic() < end:
            self.c.poll()
            if condition():
                return
            time.sleep(.01)
        self.fail(str(self.c.snapshot({})["devices"]))

    def test_arm_failure_and_retry(self):
        c = self.c = Console("sim")
        c.start()
        self.addCleanup(c.close)
        key = ("left","arm")
        other = c.arm_processes["right"]
        hands = c.processes.copy()
        ready = lambda: all(link.state()["ready"] for link in c.links.values())
        self.wait(ready)
        a,b = {},{}
        for browser in [a,b]:
            c.dispatch(dict(op="activate", on=True), browser)
        retry = dict(op="reconnect", kind="arm", side="left")
        with self.assertRaises(ValueError):
            c.dispatch(retry, a)
        old = c.links[key]
        old.pipe.send(None)  # Simulate the end of the original FCI session.
        can_retry = lambda: c.snapshot(a)["devices"]["left"]["arm"]["canReconnect"]
        self.wait(can_retry)
        self.assertFalse(c.snapshot(a)["active"])
        self.assertFalse(c.snapshot(b)["active"])
        self.assertFalse(old.state()["online"])
        # A failed attempt while FCI is still unavailable must be retryable.
        with patch.object(arm, "worker", fail_connect):
            c.dispatch(dict(retry,generation=c.generation), a)
        self.wait(can_retry)
        self.assertEqual(c.links[key].error, "Net Exception")
        self.assertEqual(c.snapshot({})["devices"]["left"]["arm"]["issue"], "fault")
        stale = c.generation
        c.dispatch(dict(retry,generation=stale), b)
        with self.assertRaises(ValueError):
            c.dispatch(dict(retry,generation=stale), a)
        self.wait(ready)
        d = c.links[key].state()
        self.assertNotIn("left", c.recovering)
        self.assertEqual(d["actual"], d["target"])
        self.assertEqual(c.links[key].seq, 0)
        self.assertIsNot(c.links[key], old)
        self.assertIs(c.arm_processes["right"], other)
        self.assertEqual(c.processes, hands)
        self.assertTrue(other.is_alive() and all(p.is_alive() for p in hands))
        with self.assertRaises(ValueError):
            c.dispatch(dict(op="activate", on=True, generation=stale), a)
        move = dict(op="move",kind="arm",side="left",index=0,value=2,generation=c.generation)
        with self.assertRaises(ValueError):
            c.dispatch(move, b)
        c.dispatch(dict(op="activate", on=True, generation=c.generation), a)
        c.dispatch(move, a)
        self.wait(ready)
        self.assertAlmostEqual(c.links[key].state()["actual"][0], 2)
        self.assertFalse(c.snapshot(b)["active"])

    def test_live_reflex_rebases(self):
        cfg = arm.configuration()
        dev = Mock()
        session = arm.Session(cfg, dev)
        q = tuple(cfg["reset_deg"])
        after = (q[0]+3, *q[1:])
        dev.read.side_effect = [(q,"Idle",False),(q,"Reflex",False),
                                (after,"UserStopped",False),(after,"Idle",False)]
        self.assertTrue(session.tick()["ready"])
        self.assertFalse(session.tick()["ready"])
        self.assertFalse(session.tick()["ready"])
        self.assertEqual(session.tick()["goal"],after)
        dev.move.assert_not_called()


class WebRecovery(unittest.IsolatedAsyncioTestCase):
    async def test_reconnect_over_websocket(self):
        import asyncio
        import json
        from websockets.asyncio.client import connect
        from websockets.asyncio.server import serve
        from server import control, page

        console = Console("sim")
        console.start()
        self.addCleanup(console.close)
        async def tick():
            while True:
                console.poll()
                await asyncio.sleep(.01)
        poll = asyncio.create_task(tick())
        async def until(ws, check):
            for _ in range(150):
                msg = json.loads(await asyncio.wait_for(ws.recv(), 2))
                self.assertNotIn("error", msg)
                if "state" in msg and check(msg["state"]["devices"]["left"]["arm"]):
                    return msg["state"]
            self.fail("Expected arm state not observed")

        try:
            async with serve(lambda ws: control(ws, console), "127.0.0.1", 0, process_request=page) as server:
                host = "127.0.0.1:"+str(server.sockets[0].getsockname()[1])
                def browser():
                    return connect("ws://"+host+"/control", origin="http://"+host, proxy=None)
                async with browser() as first:
                    await until(first, lambda d: d["ready"])
                    console.links["left","arm"].pipe.send(None)
                    await until(first, lambda d: d["canReconnect"])
                # A page refresh still sees the fault. Only an explicit request reconnects.
                async with browser() as second:
                    fault = await until(second, lambda d: d["canReconnect"])
                    await second.send(json.dumps(dict(op="reconnect", side="left", kind="arm",
                                                      generation=fault["generation"])))
                    state = await until(second, lambda d: d["ready"])
                    self.assertFalse(state["active"])
                    self.assertTrue(state["devices"]["right"]["arm"]["online"])
                    self.assertFalse(state["devices"]["left"]["arm"]["issue"])
                    self.assertGreater(state["generation"],fault["generation"])
                    self.assertEqual(console.links["left","arm"].seq,0)
        finally:
            poll.cancel()
            await asyncio.gather(poll, return_exceptions=True)
