import multiprocessing as mp
import time
from queue import Empty

from PySide6.QtCore import Qt, QTimer, QRectF, QPointF
from PySide6.QtGui import QPainter, QColor, QPen, QFont
from PySide6.QtWidgets import (QWidget, QLabel, QPushButton, QHBoxLayout, QVBoxLayout,
                               QFrame, QMessageBox, QScrollArea)

from control import SIDES, worker, distance

INK, BLUE, MUTED = "#16263d", "#1464ee", "#526983"
NAMES = {"left": "左手", "right": "右手"}


class Link:
    def __init__(self, ctx, cfg):
        self.pipe, self.child = ctx.Pipe()
        self.samples = ctx.Queue(3)
        self.data = self.error = self.pending = None
        self.seq = 0
        self.stale = cfg["stale_ms"]/1000

    def refresh(self):
        if self.error:
            return
        try:
            while True:
                self.data = self.samples.get_nowait()
                if self.data["seq"] == self.seq:
                    self.pending = None
        except Empty:
            pass
        try:
            if self.pipe.poll():
                self.error = self.pipe.recv()
            elif not self.process.is_alive():
                self.error = "连接已断开"
        except (EOFError, OSError):
            self.error = "连接已断开"

    def fresh(self):
        return bool(self.data and not self.error and time.monotonic()-self.data["stamp"] < self.stale)

    def busy(self):
        return self.pending or (self.data and self.data["action"])

    def ready(self):
        return self.fresh() and not self.busy() and self.data["ready"]

    def send(self, kind, data=None):
        self.seq += 1
        self.pending = kind
        try:
            self.pipe.send((self.seq, kind, time.monotonic(), data))
        except OSError:
            self.error = "指令通道已断开"

    def status(self):
        if self.error:
            return "故障"
        if not self.data:
            return "连接中"
        if not self.fresh():
            return "反馈超时"
        if self.busy():
            return {"enable": "使能中", "joint": "运动中", "reset": "复位中", "stop": "停止中"}[self.busy()]
        if self.data["missed"] is not None:
            return f"J{self.data['missed']} 未到位"
        return "保持中" if self.data["holding"] else "就绪"


class Bar(QWidget):
    def __init__(self, panel, side, i, limits):
        super().__init__()
        self.panel, self.side, self.i = panel, side, i
        self.lo, self.hi = limits
        self.setMinimumSize(440, 34)
        finger, axis = panel.cfg["names"][i].split("_", 1)
        self.finger = dict(thumb="拇指", index="食指", middle="中指", ring="无名指", pinky="小指")[finger]
        self.axis = axis.replace("_", " ")
        self.setToolTip(f"{self.finger}  J{i+1}  {self.axis}   ·   FE 屈伸，AA 外展 / 内收")
        self.values = None

    def show_values(self, q, goal, enabled):
        values = q, goal, enabled and self.lo < self.hi
        if values != self.values:
            self.values = values
            self.setCursor(Qt.PointingHandCursor if enabled else Qt.ArrowCursor)
            self.update()

    def track(self):
        return 191, self.width()-182, self.height()*.5

    def mousePressEvent(self, e):
        a, b, y = self.track()
        x = e.position().x()
        if self.values and self.values[2] and e.button() == Qt.LeftButton and a-4 <= x <= b+4 and abs(e.position().y()-y) <= 14:
            fraction = max(0, min(1, (x-a)/(b-a)))
            self.panel.joint(self.side, self.i, round(self.lo+fraction*(self.hi-self.lo), 1))

    def paintEvent(self, _):
        if not self.values:
            return
        q, goal, enabled = self.values
        a, b, y = self.track()
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)

        def text(x, cy, w, value, color, size=14, bold=False):
            font = QFont("DejaVu Sans Mono")
            font.setPixelSize(size)
            font.setBold(bold)
            p.setFont(font)
            p.setPen(QColor(color))
            p.drawText(QRectF(x, cy-11, w, 22), Qt.AlignCenter, value)

        def pos(v):
            return a+(b-a)*max(0, min(1, (v-self.lo)/(self.hi-self.lo) if self.hi > self.lo else .5))

        if self.i in (0, 5, 9, 13, 17):
            p.fillRect(self.rect(), QColor("#f1f6fc"))
            p.setFont(QFont("Noto Sans CJK SC", 10, QFont.Bold))
            p.setPen(QColor("#36567c"))
            p.drawText(QRectF(1, y-11, 51, 22), Qt.AlignCenter, self.finger)
        text(50, y, 34, f"J{self.i+1}", INK, 13, True)
        text(83, y, 56, self.axis, MUTED, 12)
        text(a-52, y, 42, f"{self.lo:g}°", MUTED, 10)
        text(b+10, y, 42, f"{self.hi:g}°", MUTED, 10)
        p.setPen(QPen(QColor("#d7e1ee"), 5, Qt.SolidLine, Qt.RoundCap))
        p.drawLine(QPointF(a, y), QPointF(b, y))
        accent = BLUE if enabled or goal != q else "#7394bf"
        if goal is not None:
            p.setPen(QPen(QColor("#a7c7ff"), 5, Qt.SolidLine, Qt.RoundCap))
            p.drawLine(QPointF(a, y), QPointF(pos(goal), y))
        for k, (v, c, r) in enumerate(((q, INK, 10), (goal, accent, 7))):
            if v is not None:
                p.setPen(QPen(QColor("white"), 1.5))
                p.setBrush(QColor(c))
                p.drawEllipse(QPointF(pos(v), y), r, r)
            text(b+50+k*65, y, 65, "—" if v is None else f"{v:.1f}°", c, 14, bool(k))
        p.setPen(QColor("#e9eef5"))
        p.drawLine(14, self.height()-1, self.width()-14, self.height()-1)
        p.end()


def row(parent, color, margin):
    box = QFrame()
    box.setStyleSheet(f"QFrame {{ background: {color}; }}")
    parent.addWidget(box)
    layout = QHBoxLayout(box)
    layout.setContentsMargins(margin, 10, margin, 10)
    layout.setSpacing(12)
    return layout


def label(layout, title, color=INK, size=14):
    widget = QLabel(title)
    widget.setStyleSheet(f"color:{color};font-size:{size}px")
    layout.addWidget(widget)
    return widget


def button(layout, title, color, slot):
    widget = QPushButton(title)
    widget.setStyleSheet(f"QPushButton {{background:{color}; color:white; font-weight:bold;"
                         "padding:7px 14px; border-radius:5px;} QPushButton:disabled {background:#98a9be;}"
                         "QPushButton:pressed {background:#12385e;}")
    widget.clicked.connect(slot)
    layout.addWidget(widget)
    return widget


class Panel(QWidget):
    def __init__(self, cfg, sim):
        super().__init__()
        self.cfg, self.sim = cfg, sim
        self.active = self.closing = False
        self.resetting = None
        self.reset_note = ""
        self.links, self.bars, self.status, self.reset = {}, {}, {}, {}
        self.base, self.address = {}, {}
        self.setWindowTitle("Sharpa Wave  /  Joint Position" + ("  [SIM]" if sim else ""))
        self.resize(1260, 950)
        self.setMinimumSize(1040, 580)
        self.setStyleSheet('QWidget {font: 14px "Noto Sans CJK SC"; background:#eef2f7;}')
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        top = row(layout, INK, 20)
        label(top, "<b>关节位置</b>", "white", 22)
        label(top, "Sharpa Wave   /   双手", "#b7c7dd", 16)
        top.addStretch()
        label(top, "模拟模式" if sim else f"真机 · 速度 {cfg['sdk']['speed_coeff']:g} / 电流 {cfg['sdk']['current_coeff']:g}", "#80e6ce" if sim else "#ffcf90")
        self.toggle = button(top, "激活控制", BLUE, self.switch)
        self.stop_btn = button(top, "停止运动  Esc", "#b83d37", self.stop)
        body = QHBoxLayout()
        body.setContentsMargins(18, 10, 18, 0)
        body.setSpacing(16)
        layout.addLayout(body, 1)
        ctx = mp.get_context("spawn")
        self.heartbeat = ctx.RawValue("d", time.monotonic())
        for side in SIDES:
            card = QFrame()
            card.setStyleSheet("QWidget {background:white;}")
            body.addWidget(card, 1)
            col = QVBoxLayout(card)
            col.setContentsMargins(0, 0, 0, 0)
            col.setSpacing(0)
            header = row(col, "#f8fafd", 12)
            label(header, "<b>"+NAMES[side]+"</b>", INK, 17)
            self.address[side] = label(header, "—", MUTED, 12)
            self.status[side] = label(header, "连接中", MUTED, 13)
            header.addStretch()
            self.reset[side] = button(header, NAMES[side]+"复位", "#36567c",
                                      lambda _, s=side: self.request_reset(s))
            scroll = QScrollArea()
            scroll.setWidgetResizable(True)
            scroll.setFrameShape(QFrame.NoFrame)
            scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
            col.addWidget(scroll, 1)
            joints = QWidget()
            scroll.setWidget(joints)
            col = QVBoxLayout(joints)
            col.setContentsMargins(0, 0, 0, 0)
            col.setSpacing(0)
            self.bars[side] = []
            for i, limits in enumerate(cfg["limits"]):
                bar = Bar(self, side, i, limits)
                col.addWidget(bar, 1)
                self.bars[side].append(bar)
            self.links[side] = Link(ctx, cfg)
        pipes = {s: l.child for s, l in self.links.items()}
        queues = {s: l.samples for s, l in self.links.items()}
        self.process = ctx.Process(target=worker, args=(cfg, sim, pipes, queues, self.heartbeat))
        self.process.start()
        for link in self.links.values():
            link.process = self.process
            link.child.close()
        foot = row(layout, "#eef2f7", 20)
        self.hint = label(foot, "", MUTED, 13)
        foot.addStretch()
        label(foot, "● 实际", INK)
        label(foot, "● 目标", BLUE)
        self.timer = QTimer(self)
        self.timer.timeout.connect(self.refresh)
        self.timer.start(cfg["feedback_ms"])
        self.refresh()

    def idle(self):
        return not self.closing and not self.resetting and all(l.ready() for l in self.links.values())

    def switch(self):
        if self.active:
            self.stop()
        elif self.idle():
            for s, link in self.links.items():
                d = link.data
                self.base[s] = d["goal"] if distance(d["q"], d["goal"]) <= self.cfg["tolerance_deg"] else d["q"]
            self.reset_note = ""
            self.active = True
        self.refresh()

    def joint(self, side, index, value):
        link = self.links[side]
        if self.active and link.ready() and all(l.fresh() and (l.ready() or l.busy()) for l in self.links.values()):
            goal = list(self.base[side])
            goal[index] = value
            self.reset_note = ""
            link.send("joint", (index, value, self.base[side]))
            self.base[side] = tuple(goal)
            self.refresh()

    def request_reset(self, side):
        if not self.idle():
            return
        if not self.sim:
            msg = f"{NAMES[side]}将移动到配置的复位姿态。双手将暂停输入，另一只手保持原状态，请确认手中无物且运动空间充足。"
            if QMessageBox.question(self, "确认复位", msg, QMessageBox.Yes | QMessageBox.No,
                                    QMessageBox.No) != QMessageBox.Yes:
                return
        if self.idle():
            self.active = False
            self.reset_note = ""
            self.resetting = side
            self.links[side].send("reset")
            self.refresh()

    def stop(self, reason=False):
        if self.active or self.resetting:
            print("[Wave] 停止原因", reason or "用户停止或关闭", flush=True)
        self.active = False
        if self.resetting:
            self.reset_note = NAMES[self.resetting]+"复位已中断 · 请检查实际姿态"
            self.resetting = None
        for link in self.links.values():
            if (link.busy() or (link.data and link.data["holding"])) and link.busy() != "stop" and not link.error:
                link.send("stop")

    def keyPressEvent(self, event):
        if event.key() == Qt.Key_Escape:
            self.stop()
        else:
            super().keyPressEvent(event)

    def refresh(self):
        self.heartbeat.value = time.monotonic()
        for link in self.links.values():
            link.refresh()
        if self.closing:
            if not self.process.is_alive():
                self.close()
            return
        problems = []
        for key, link in self.links.items():
            if link.error:
                problems.append(link.error)
            elif not link.fresh() or not (link.ready() or link.busy()):
                age = f" {(time.monotonic()-link.data['stamp'])*1000:.0f}ms" if link.data else ""
                problems.append(f"{key} {link.status()}{age}")
        if problems:
            self.stop(" / ".join(dict.fromkeys(problems)))
        if self.resetting and self.links[self.resetting].ready():
            incomplete = self.links[self.resetting].data.get("reset_timeout_seq") is not None
            self.reset_note = NAMES[self.resetting]+("复位未完成" if incomplete else "复位完成")+" · 请重新激活控制"
            self.resetting = None
        self.toggle.setEnabled(self.active or self.idle())
        self.toggle.setText("暂停控制" if self.active else "激活控制")
        self.stop_btn.setEnabled(self.active or any(l.busy() or (l.data and l.data["holding"]) for l in self.links.values()))
        hint = "已暂停 · 双手就绪后可直接激活，或单独复位" if not self.active else "点击轨道指定绝对角度 · 同侧运动完成后可再次点击"
        if self.active:
            missed = []
            for side, link in self.links.items():
                if link.ready() and link.data["missed"] is not None:
                    self.base[side] = link.data["q"]
                    missed.append(f"{NAMES[side]} J{link.data['missed']}")
            if missed:
                hint = "、".join(missed)+" 未到位 · 已取消旧目标，可直接点击任一关节继续"
        if self.reset_note:
            hint = self.reset_note
        if self.resetting:
            hint = NAMES[self.resetting]+"复位中 · 完成后请重新激活控制"
        for side, link in self.links.items():
            self.status[side].setText(link.status())
            if link.data:
                self.address[side].setText(link.data["address"])
            self.reset[side].setEnabled(self.idle())
            if link.error:
                hint = "双手控制已停止 · "+link.error.splitlines()[0][:65]+"（详见终端）"
                self.status[side].setToolTip(link.error)
            for i, bar in enumerate(self.bars[side]):
                q = goal = None
                if link.fresh():
                    q = link.data["q"][i]
                    goal = (self.base[side] if self.active else link.data["goal"])[i]
                    if link.pending == "reset":
                        goal = self.cfg["reset_deg"][i]
                bar.show_values(q, goal, self.active and link.ready())
        self.hint.setText(hint)

    def closeEvent(self, event):
        if not self.closing:
            self.stop()
            self.closing = True
            self.setEnabled(False)
            self.hint.setText("正在停止运动并断开连接…")
            for link in self.links.values():
                try:
                    link.pipe.send(None)
                except OSError:
                    pass
        if self.process.is_alive():
            event.ignore()
        else:
            self.timer.stop()
            event.accept()
