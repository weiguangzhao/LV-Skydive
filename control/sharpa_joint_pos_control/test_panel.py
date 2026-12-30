"""Offscreen tests. Never instantiate a real SDK manager."""
from types import SimpleNamespace as NS
import math
import time
import unittest
from unittest.mock import Mock, patch

from PySide6.QtCore import Qt, QPoint
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication

from control import Session, configuration, pose
from devices import SIDES, Sim, Wave, devices, sdk_module
from panel import Panel


class Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cfg = configuration()
        cls.sdk = sdk_module(cls.cfg)

    def hand(self, side):
        sdk = self.sdk
        info = NS(device_type=sdk.DeviceType.HAND, hand_side=getattr(sdk.HandSide, side.upper()),
                  sn=side, ip="sim-"+side, status=NS(error_code=0))
        hw = Mock(spec=sdk.SharpaWave)
        ok = NS(code=0)
        hw.get_device_info.return_value = info
        hw.is_hand_ready.return_value = True
        hw.get_states.side_effect = lambda: NS(host_recv_time_us=time.time_ns()//1000)
        hw.get_fault_code.return_value = {}
        hw.get_joint_position_degree.return_value = ok, [0.]*22
        hw.get_control_mode.return_value = ok, sdk.ControlMode.POSITION
        hw.get_control_source.return_value = ok, sdk.ControlSource.SDK
        hw.get_enable_state.return_value = ok, False
        hw.set_control_source.return_value = ok
        hw.set_control_mode.return_value = ok
        hw.set_joint_position.return_value = ok
        hw.get_speed_coeff.return_value = ok, .3
        hw.get_current_coeff.return_value = ok, .4

        def setter(getter):
            def put(v):
                getter.return_value = ok, v
                return ok
            return put

        def enable(value):
            if not value:
                hw.get_enable_state.return_value = ok, False
            return ok
        hw.set_enable_state.side_effect = enable
        hw.set_speed_coeff.side_effect = setter(hw.get_speed_coeff)
        hw.set_current_coeff.side_effect = setter(hw.get_current_coeff)
        return hw, Wave(sdk, hw, info, self.cfg)

    def test_discovery(self):
        hands = {s: self.hand(s)[0] for s in SIDES}
        manager = Mock()
        manager.get_all_devices.return_value = [hands[s].get_device_info() for s in reversed(SIDES)]
        manager.connect.side_effect = lambda serial, skip_tactile: hands[serial]
        sdk = NS(DeviceType=self.sdk.DeviceType, HandSide=self.sdk.HandSide,
                 SharpaWaveManager=NS(get_instance=lambda: manager))
        with patch("devices.sdk_module", return_value=sdk):
            with devices(self.cfg, False) as pair:
                for side in SIDES:
                    self.assertIs(pair[side].device, hands[side])
                    hands[side].set_control_mode.assert_not_called()
                    hands[side].set_joint_position.assert_not_called()
            self.assertEqual(manager.disconnect.call_count, 2)
            manager.get_all_devices.return_value.append(hands["left"].get_device_info())
            with self.assertRaisesRegex(RuntimeError, "多只手"):
                with devices(self.cfg, False):
                    self.fail()

    def test_coefficients_and_delayed_enable(self):
        for side in SIDES:
            hw, dev = self.hand(side)
            session = Session(self.cfg, dev)
            # A measured posture outside the displayed range must not be clamped.
            hw.get_joint_position_degree.return_value[1][8] = 75.1
            base = session.tick()["q"]
            self.assertEqual(base[8], 75.1)
            hw.set_speed_coeff.assert_not_called()
            session.tick((1, "joint", time.monotonic(), (0, 25, base)))
            for _ in range(4):
                session.tick()
            hw.set_speed_coeff.assert_called_once_with(.5)
            hw.set_current_coeff.assert_called_once_with(.3)
            hw.set_control_source.assert_not_called()
            hw.set_control_mode.assert_not_called()
            hw.set_enable_state.assert_called_once_with(True)
            for _ in range(4):
                self.assertEqual(session.tick()["action"], "enable")
            hw.set_joint_position.assert_not_called()
            hw.get_enable_state.return_value = NS(code=0), True
            self.assertEqual(session.tick()["action"], "joint")
            session.tick()
            goal = [0.]*22
            goal[8] = math.radians(75.1)
            goal[0] = math.radians(25)
            hw.set_joint_position.assert_called_once_with(goal, True)
            session.tick((2, "stop", time.monotonic(), None))
            hw.set_enable_state.assert_called_with(False)

    def test_enable_timeout(self):
        hw, dev = self.hand("left")
        s = Session(self.cfg, dev)
        s.tick((1, "reset", time.monotonic(), None))
        for _ in range(5):
            s.tick()
        s.deadline = time.monotonic()-1
        with self.assertRaises(TimeoutError):
            s.tick()
        hw.set_joint_position.assert_not_called()

    def test_cancel_before_send(self):
        hw, dev = self.hand("right")
        s = Session(self.cfg, dev)
        s.tick((1, "reset", time.monotonic(), None))
        for _ in range(4):
            s.tick()
        hw.get_enable_state.return_value = NS(code=0), True
        dev.can_send = lambda: False
        time.sleep(.002)
        with self.assertRaisesRegex(RuntimeError, "取消"):
            s.tick()
        hw.set_joint_position.assert_not_called()

    def test_settings_failure(self):
        hw, dev = self.hand("right")
        hw.set_speed_coeff.side_effect = None
        hw.set_speed_coeff.return_value = NS(code=0)
        hw.get_enable_state.return_value = NS(code=0), True
        s = Session(self.cfg, dev)
        s.tick((1, "reset", time.monotonic(), None))
        for _ in range(3):
            s.tick()
        time.sleep(.002)
        with self.assertRaisesRegex(RuntimeError, "speed_coeff"):
            s.tick()
        hw.set_joint_position.assert_not_called()

    def test_stop_before_target(self):
        hw, dev = self.hand("left")
        s = Session(self.cfg, dev)
        s.tick((1, "reset", time.monotonic(), None))
        s.tick()
        s.tick((2, "stop", time.monotonic(), None))
        time.sleep(.085)
        self.assertTrue(s.tick()["ready"])
        hw.set_joint_position.assert_not_called()

    def test_stale_feedback_and_faults(self):
        hw, dev = self.hand("left")
        hw.get_states.side_effect = lambda: NS(host_recv_time_us=1)
        with self.assertRaises(TimeoutError):
            dev.read()
        hw.get_fault_code.return_value = {"fault": [0]}
        with self.assertRaises(RuntimeError):
            dev.read()
        with self.assertRaises(ValueError):
            pose([float("nan")]*22)

    def test_static_limits(self):
        lower = [-5,-18,-25,-18,0,-10,-18,0,0,-10,-18,0,0,-10,-18,0,0,0,-10,-18,0,0]
        upper = [105,18,75,18,95,84,18,95,75,84,18,95,75,84,18,95,75,15,84,18,95,75]
        self.assertEqual(self.cfg["limits"], tuple(zip(lower, upper)))
        for side in SIDES:
            dev = Sim(self.cfg, side)
            for i, (lo, hi) in enumerate(self.cfg["limits"]):
                for bound in (lo, hi):
                    session = Session(self.cfg, dev)
                    sample = session.tick((1, "joint", time.monotonic(), (i, bound, dev.q)))
                    self.assertEqual(sample["goal"][i], bound)
                for outside in (lo-.1, hi+.1):
                    with self.assertRaises(ValueError):
                        Session(self.cfg, dev).tick((1, "joint", time.monotonic(), (i, outside, dev.q)))

    def test_invalid_click(self):
        dev = Sim(self.cfg, "left")
        s = Session(self.cfg, dev)
        for value in (105.1, -5.1, float("nan")):
            with self.assertRaises(ValueError):
                s.tick((1, "joint", time.monotonic(), (0, value, dev.q)))
        with self.assertRaises(RuntimeError):
            s.tick((1, "reset", time.monotonic()-5, None))
        self.assertFalse(dev.active)

    def test_single_target_waits_for_arrival_or_total_timeout(self):
        for kind in ("joint", "reset"):
            hw, dev = self.hand("left")
            hw.get_joint_position_degree.return_value[1][0] = 10
            session = Session(self.cfg, dev)
            base = session.tick()["q"]
            session.tick((1, kind, time.monotonic(), (0, 35, base)))
            for _ in range(4):
                session.tick()
            hw.get_enable_state.return_value = NS(code=0), True
            time.sleep(.002)
            self.assertEqual(session.tick()["action"], kind)
            target = [math.radians(35) if kind == "joint" else 0.] + [0.]*21
            expected = 2 if kind == "joint" else 5
            self.assertAlmostEqual(session.deadline-time.monotonic(), expected, delta=.1)
            for remaining in (expected/2, .01):
                session.advance(base, session.deadline-remaining)
                self.assertEqual(session.action, kind)
            hw.set_joint_position.assert_called_once_with(target, True)
            session.advance(base, session.deadline)
            self.assertEqual(session.action, "stop")
            self.assertFalse(session.tick()["ready"])
            hw.set_enable_state.assert_called_with(False)
            time.sleep(.085)
            hw.get_joint_position_degree.return_value[1][0] = 12
            state = session.tick()
            self.assertTrue(state["ready"])
            self.assertEqual(state["missed"], 1)
            self.assertEqual(state["reset_timeout_seq"], 1 if kind == "reset" else None)
            self.assertEqual(state["goal"], state["q"])
            hw.set_joint_position.assert_called_once_with(target, True)
            # A different joint must not resend the old 35 degree target.
            hw.get_joint_position_degree.return_value[1][0] = 14
            new = session.tick((2, "joint", time.monotonic(), (7, 5, state["q"])))
            self.assertIsNone(new["missed"])
            self.assertIsNone(new["reset_timeout_seq"])
            self.assertEqual(new["goal"][0], 14)
            self.assertEqual(new["goal"][7], 5)
            session.tick()
            hw.get_enable_state.return_value = NS(code=0), True
            time.sleep(.002)
            self.assertEqual(session.tick()["action"], "joint")
            hw.set_joint_position.assert_called_with(list(map(math.radians, new["goal"])), True)

    def test_reset(self):
        hw, dev = self.hand("left")
        s = Session(self.cfg, dev)
        s.tick((1, "reset", time.monotonic(), None))
        for _ in range(4):
            s.tick()
        hw.get_enable_state.return_value = NS(code=0), True
        time.sleep(.002)
        self.assertEqual(s.tick()["action"], "reset")
        hw.set_joint_position.assert_called_once_with([0.]*22, True)
        for _ in range(3):
            state = s.tick()
        self.assertEqual(state["action"], "stop")
        time.sleep(.085)
        self.assertTrue(s.tick()["ready"])
        hw.set_enable_state.assert_called_with(False)

    def wait(self, predicate):
        end = time.monotonic()+5
        while not predicate() and time.monotonic() < end:
            self.app.processEvents()
            time.sleep(.004)
        self.assertTrue(predicate(), [(l.status(), l.error) for l in self.panel.links.values()])

    def test_right_hand_can_retarget_after_timeout(self):
        self.app = QApplication.instance() or QApplication([])
        # The test hand cannot cover 15 degrees in the configured 2 seconds.
        cfg = dict(self.cfg, sim_speed_deg_s=5)
        self.panel = p = Panel(cfg, True)
        p.show()
        try:
            self.wait(p.idle)
            p.toggle.click()
            left, right = p.links.values()
            p.joint("right", 6, 15)
            self.wait(lambda: right.ready() and right.data["missed"] == 7)
            self.assertTrue(p.active)
            self.assertIn("可直接点击", p.hint.text())
            self.assertTrue(p.process.is_alive())
            self.assertEqual(left.seq, 0)
            measured = right.data["q"]
            self.assertEqual(p.base["right"], measured)
            self.assertNotEqual(measured[6], 15)
            p.joint("right", 7, measured[7]+2)
            self.wait(p.idle)
            self.assertEqual(right.data["goal"][6], measured[6])
            self.assertEqual(right.data["goal"][7], measured[7]+2)
            self.assertTrue(right.data["holding"])
            self.assertIsNone(right.data["missed"])
            self.assertTrue(p.active)
            self.assertEqual(right.seq, 2)
        finally:
            p.close()
            self.wait(lambda: not p.isVisible())

    def test_gui(self):
        self.app = QApplication.instance() or QApplication([])
        self.panel = p = Panel(self.cfg, True)
        p.show()
        try:
            self.wait(p.idle)
            left, right = p.links.values()
            self.assertEqual(sum(map(len, p.bars.values())), 44)
            bar = p.bars["left"][0]
            a,b,y = bar.track()
            def click():
                QTest.mouseClick(bar, Qt.LeftButton, pos=QPoint(int(a+.8*(b-a)), int(y)))
            click()
            self.assertEqual(left.seq, 0)
            original = right.data["q"]
            p.toggle.click()
            self.assertTrue(p.active)
            self.assertEqual(p.base["right"], original)
            click()
            click()
            self.assertEqual(left.seq, 1)
            self.wait(lambda: left.data["action"] == "joint")
            self.assertNotEqual(left.data["q"], left.data["goal"])
            self.wait(p.idle)
            self.assertTrue(left.data["holding"])
            self.assertEqual(right.data["q"], original)
            for side in SIDES:
                peer = right if side == "left" else left
                before = peer.seq
                p.reset[side].click()
                self.assertFalse(p.toggle.isEnabled())
                p.switch()
                self.assertFalse(p.active)
                self.wait(p.idle)
                self.assertEqual(p.links[side].data["q"], (0,)*22)
                self.assertFalse(p.active)
                self.assertEqual(peer.seq, before)
                p.toggle.click()
            p.joint("left", 0, 35)
            p.joint("right", 4, 25)
            self.wait(lambda: all(l.data["action"] == "joint" for l in p.links.values()))
            QTest.keyClick(p, Qt.Key_Escape)
            self.wait(p.idle)
            self.assertFalse(p.active)
            self.assertFalse(any(l.data["holding"] for l in p.links.values()))
        finally:
            p.close()
            self.wait(lambda: not p.isVisible())
