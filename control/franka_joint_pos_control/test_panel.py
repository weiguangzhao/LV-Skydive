import time
import unittest

from PySide6.QtCore import Qt, QPoint
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication

from control import Session, Sim, configuration, allowed, SIDES
from panel import Panel


class Tests(unittest.TestCase):
    def test_config(self):
        cfg = configuration()
        self.assertTrue(allowed(cfg, cfg["reset_deg"]))
        self.assertFalse(allowed(cfg, [0]*7))
        self.assertFalse(allowed(cfg, [float("nan")]*7))

    def test_sdk_offline(self):
        import franky
        import numpy as np
        franky.JointMotion(np.deg2rad(configuration()["reset_deg"]))
        franky.JointStopMotion()

    def test_reject(self):
        cfg = configuration()
        arm = Sim(cfg, "left")
        control = Session(cfg, arm)
        q = control.tick()["q"]
        for value, age in [(0, 2), (999, 0)]:
            with self.assertRaises((ValueError, RuntimeError)):
                control.tick((1, "joint", time.monotonic()-age, (0, value, q)))
            self.assertIsNone(arm.target)

    def wait(self, cond, timeout=5):
        end = time.monotonic()+timeout
        while not cond() and time.monotonic() < end:
            self.app.processEvents()
            time.sleep(.005)
        self.assertTrue(cond(), [(l.status(),l.error,l.data) for l in self.p.links.values()])

    def test_gui(self):
        self.app = QApplication.instance() or QApplication([])
        self.p = p = Panel(configuration(), True)
        p.show()
        try:
            self.wait(p.idle)
            self.assertFalse(p.active)
            left, right = p.links.values()
            start = right.data["q"]
            bar = p.bars["left"][0]
            a,b,y = bar.track()
            click = lambda: QTest.mouseClick(bar, Qt.LeftButton, pos=QPoint((a+b)//2, round(y)))
            click()
            self.assertEqual(left.seq, 0)
            p.toggle.click()
            self.assertTrue(p.active)
            self.assertEqual(p.base["right"], start)
            self.assertEqual(left.seq, 0)
            click()
            click()
            self.assertEqual(left.seq, 1)
            self.wait(lambda: left.data["action"] == "joint")
            self.assertNotEqual(left.data["q"], left.data["goal"])
            self.wait(p.idle)
            self.assertEqual(right.data["q"], start)
            for side in SIDES:
                p.reset[side].click()
                self.assertFalse(p.active)
                self.assertFalse(p.toggle.isEnabled())
                p.switch()
                self.assertFalse(p.active)
                self.wait(p.idle)
                self.assertFalse(p.active)
                self.assertEqual(list(p.links[side].data["q"]), p.cfg["reset_deg"])
                if side == "left":
                    self.assertEqual(right.data["q"], start)
                p.toggle.click()
                self.assertTrue(p.active)
            p.joint("left", 0, 90)
            self.wait(lambda: left.data["action"] == "joint")
            QTest.keyClick(p, Qt.Key_Escape)
            self.wait(p.idle)
            self.assertFalse(p.active)
            self.assertLess(left.data["q"][0], 30)
            p.reset["left"].click()
            p.stop()
            self.wait(p.idle)
            self.assertIn("中断", p.hint.text())
            self.assertFalse(p.active)
            p.switch()
            p.joint("right", 0, 90)
            self.wait(lambda: right.data["action"] == "joint")
            left.pipe.send(None)
            self.wait(lambda: left.error and not right.busy())
            self.assertFalse(p.active)
            self.assertFalse(p.toggle.isEnabled())
            self.assertLess(right.data["q"][0], 30)
        finally:
            p.close()
            self.wait(lambda: not p.isVisible())
