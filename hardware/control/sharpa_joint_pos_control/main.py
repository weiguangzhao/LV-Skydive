import argparse
import os
import signal

from control import configuration


def main():
    parser = argparse.ArgumentParser(description="Sharpa Wave 双手关节位置")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--sim", action="store_true", help="离线模拟")
    mode.add_argument("--real", action="store_true", help="连接两只 Wave")
    mode.add_argument("--test", action="store_true", help="离线测试")
    args = parser.parse_args()
    cfg = configuration()
    if args.test:
        import unittest
        os.environ["QT_QPA_PLATFORM"] = "offscreen"
        unittest.main(module="test_panel", argv=["unittest", "-v"])
    from PySide6.QtWidgets import QApplication
    from panel import Panel
    app = QApplication([])
    panel = Panel(cfg, args.sim)
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, lambda *_: panel.close())
    panel.show()
    return app.exec()


if __name__ == "__main__":
    raise SystemExit(main())
