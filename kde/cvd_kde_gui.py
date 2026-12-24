#!/usr/bin/env python3
"""
cvd_kde_gui.py -- KDE Plasma 6 (Wayland) 用: 色覚補正の GUI(Qt)。

SPDX-License-Identifier: GPL-2.0-or-later

cvd_kde.py(同じフォルダに置く)を、ウィンドウから操作するだけの薄い画面です。計算・適用・元に戻す処理は
すべて cvd_kde.py のものをそのまま使うので、コマンド版と同じ状態ファイル(~/.config/cvd-filter/state.json)を
共有します。コマンドで有効にした補正を、この画面から調整・解除することもできます。

  python3 cvd_kde_gui.py

必要なもの: PySide6 または PyQt6(どちらか一方)。
  Fedora / KDE neon : sudo dnf install python3-pyside6   /  pip install --user PySide6-Essentials
  Arch              : sudo pacman -S pyside6   (または python-pyqt6)
  Debian / Ubuntu   : sudo apt install python3-pyqt6    (または pip install --user PySide6-Essentials)

操作:
  - 型・強度・彩度を選び、「補正を有効にする」をオンにすると、画面全体に補正が出ます。
  - 補正が有効なあいだは、スライダーを動かすと(止めて約0.3秒後に)自動で再適用します。
  - オフにすると、適用前のカラープロファイル設定に戻ります。
  - ウィンドウを閉じても、補正は有効のままです(オフにするまで残ります)。
"""
import contextlib
import io
import sys
import threading
from argparse import Namespace
from pathlib import Path

try:
    from PySide6.QtCore import QObject, Qt, QTimer, Signal
    from PySide6.QtGui import QIcon
    from PySide6.QtWidgets import (QApplication, QCheckBox, QComboBox, QFormLayout, QHBoxLayout, QLabel,
                                   QPlainTextEdit, QPushButton, QSlider, QVBoxLayout, QWidget)
    BINDING = "PySide6"
except ImportError:
    try:
        from PyQt6.QtCore import QObject, Qt, QTimer, pyqtSignal as Signal
        from PyQt6.QtGui import QIcon
        from PyQt6.QtWidgets import (QApplication, QCheckBox, QComboBox, QFormLayout, QHBoxLayout, QLabel,
                                     QPlainTextEdit, QPushButton, QSlider, QVBoxLayout, QWidget)
        BINDING = "PyQt6"
    except ImportError:
        sys.exit("エラー: PySide6 か PyQt6 が必要です。\n"
                 "  pip install --user PySide6-Essentials\n"
                 "  (ディストリビューションのパッケージ: python3-pyside6 / pyside6 / python3-pyqt6)")

sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    import cvd_kde as core  # noqa: E402  (読み込み時に cvd_icc.py の版を確認して、古ければ案内して終了する)
except SystemExit as e:
    sys.exit(e.code)

TYPE_LABELS = [("protan", "P型(1型・赤が弱い)"), ("deutan", "D型(2型・緑が弱い)"), ("tritan", "T型(3型・青が弱い)")]
APPLY_DELAY_MS = 300          # スライダーを止めてから再適用するまでの待ち時間
DEFAULT_STRENGTH = 0.6        # README の目安(60% 付近から)


# ------------------------------------------------------------------ cvd_kde.py の呼び出し
def run_core(fn, **kw):
    """cvd_kde.py のサブコマンド(cmd_on / cmd_off)を呼び、(終了コード, 出力の文字列)を返す。
    cvd_kde.py は失敗時に sys.exit(メッセージ) するので、ここで受け止めて文字列にする。"""
    out, err = io.StringIO(), io.StringIO()
    rc = 1
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            rc = fn(Namespace(**kw)) or 0
    except SystemExit as e:
        if isinstance(e.code, int):
            rc = e.code
        else:
            rc = 1
            if e.code:
                err.write(str(e.code))
    except Exception as e:  # noqa: BLE001  画面が落ちないよう、原因を文字列にして返す
        rc = 1
        err.write(f"{type(e).__name__}: {e}")
    return rc, (out.getvalue() + err.getvalue()).strip()


def apply_on(kind, strength, sat, output):
    return run_core(core.cmd_on, type=kind, strength=strength, sat=sat, output=[output] if output else None,
                    dry_run=False, no_auto_chroma=False, chroma_bias=core.icc.AUTO_CHROMA_BIAS, base=None)


def apply_off():
    return run_core(core.cmd_off, output=None, dry_run=False)


def list_outputs():
    """有効な画面の名前の一覧。kscreen-doctor が使えなければ (None, エラー文) を返す。"""
    try:
        with contextlib.redirect_stderr(io.StringIO()) as err:
            outs = core.get_outputs()
    except SystemExit as e:
        return None, str(e.code or err.getvalue() or "画面を取得できませんでした。")
    return [n for n, o in outs.items() if o["enabled"]], ""


def is_active_now():
    """このツールのプロファイルが、実際にどれかの画面に入っているか。"""
    try:
        with contextlib.redirect_stderr(io.StringIO()):
            outs = core.get_outputs()
    except SystemExit:
        return False
    d = str(core.PROFILE_DIR)
    return any(o["icc"] and d in o["icc"] for o in outs.values())


class Bus(QObject):
    """作業用スレッドから、画面側へ結果を渡す。"""
    done = Signal(str, int, str)


# ------------------------------------------------------------------ 画面
class Window(QWidget):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("CVD Filter(色覚補正)")
        self.setWindowIcon(QIcon.fromTheme("preferences-desktop-color"))
        self.setMinimumWidth(420)
        self._busy = False
        self._queued = None            # 'on' / 'off'(実行待ちの要求。後から来たものが前のものに勝つ)
        self.bus = Bus()
        self.bus.done.connect(self._on_done)

        self.timer = QTimer(self)
        self.timer.setSingleShot(True)
        self.timer.setInterval(APPLY_DELAY_MS)
        self.timer.timeout.connect(self._apply_if_active)

        self.enable = QCheckBox("補正を有効にする")
        self.type_box = QComboBox()
        for key, label in TYPE_LABELS:
            self.type_box.addItem(label, key)
        self.strength = QSlider(Qt.Orientation.Horizontal)
        self.strength.setRange(0, 100)
        self.sat = QSlider(Qt.Orientation.Horizontal)
        self.sat.setRange(50, 150)
        self.strength_label = QLabel()
        self.sat_label = QLabel()
        self.strength_label.setMinimumWidth(48)
        self.sat_label.setMinimumWidth(48)
        self.output_box = QComboBox()
        self.log = QPlainTextEdit()
        self.log.setReadOnly(True)
        self.log.setMaximumHeight(110)
        self.log.setPlaceholderText("結果がここに出ます")
        self.refresh_btn = QPushButton("状態を読み直す")

        form = QFormLayout()
        form.addRow("型", self.type_box)
        row = QHBoxLayout()
        row.addWidget(self.strength, 1)
        row.addWidget(self.strength_label)
        form.addRow("強度", row)
        row = QHBoxLayout()
        row.addWidget(self.sat, 1)
        row.addWidget(self.sat_label)
        form.addRow("彩度", row)
        form.addRow("対象の画面", self.output_box)
        lay = QVBoxLayout(self)
        lay.addWidget(self.enable)
        lay.addLayout(form)
        lay.addWidget(self.log)
        lay.addWidget(self.refresh_btn, 0, Qt.AlignmentFlag.AlignRight)

        self._load()
        self.enable.toggled.connect(self._toggled)
        self.type_box.currentIndexChanged.connect(self._changed)
        self.output_box.currentIndexChanged.connect(self._changed)
        self.strength.valueChanged.connect(self._slider)
        self.sat.valueChanged.connect(self._slider)
        self.refresh_btn.clicked.connect(self._reload)

    # ---- 状態の読み込み
    def _load(self):
        """状態ファイルと、実際の画面の状態から、操作部を初期化する(信号は出さない)。"""
        state = core.load_state()
        widgets = [self.enable, self.type_box, self.strength, self.sat, self.output_box]
        for w in widgets:
            w.blockSignals(True)
        kind = state.get("type")
        self.type_box.setCurrentIndex(max(0, self.type_box.findData(kind)) if kind else self.type_box.findData("deutan"))
        self.strength.setValue(round(min(1.0, max(0.0, state.get("strength", DEFAULT_STRENGTH))) * 100))
        self.sat.setValue(round(min(1.5, max(0.5, state.get("sat", 1.0))) * 100))
        names, problem = list_outputs()
        self.output_box.clear()
        self.output_box.addItem("有効な全画面", None)
        for n in names or []:
            self.output_box.addItem(n, n)
        target = (state.get("outputs") or [None])[0] if len(state.get("outputs") or []) == 1 else None
        if target and self.output_box.findData(target) >= 0:
            self.output_box.setCurrentIndex(self.output_box.findData(target))
        self.enable.setChecked(bool(state.get("active")) and is_active_now())
        for w in widgets:
            w.blockSignals(False)
        self._update_labels()
        if names is None:
            for w in (self.enable, self.type_box, self.strength, self.sat, self.output_box):
                w.setEnabled(False)
            self._show(f"kscreen-doctor が使えません。KDE Plasma 6 のセッション内で実行してください。\n{problem}")
        else:
            self._show("補正は有効です。" if self.enable.isChecked() else "補正は無効です。")

    def _reload(self):
        if self._busy:
            return
        self.timer.stop()
        self._load()

    # ---- 操作
    def _update_labels(self):
        self.strength_label.setText(f"{self.strength.value()}%")
        self.sat_label.setText(f"{self.sat.value() / 100:.2f}")

    def _slider(self, _=None):
        self._update_labels()
        self._changed()

    def _changed(self, _=None):
        """型・強度・彩度・画面が変わった。補正が有効なら、少し待って再適用する。"""
        if self.enable.isChecked():
            self.timer.start()

    def _toggled(self, on):
        self.timer.stop()
        self._submit("on" if on else "off")

    def _apply_if_active(self):
        if self.enable.isChecked():
            self._submit("on")

    # ---- 実行(同時に1つだけ。実行中に来た要求は、最後の1つだけを覚えて、終わってから実行する)
    def _submit(self, action):
        self._queued = action
        if not self._busy:
            self._start_next()

    def _start_next(self):
        if self._queued is None:
            return
        action, self._queued = self._queued, None
        if action == "off" and not core.load_state().get("previous"):
            self._set_checked(False)
            self._show("適用されていません。何も変更しませんでした。")
            return self._start_next()
        params = dict(kind=self.type_box.currentData(), strength=round(self.strength.value() / 100, 2),
                      sat=round(self.sat.value() / 100, 2), output=self.output_box.currentData())
        self._busy = True
        self.refresh_btn.setEnabled(False)
        threading.Thread(target=self._work, args=(action, params), daemon=True).start()

    def _work(self, action, p):
        rc, text = apply_on(p["kind"], p["strength"], p["sat"], p["output"]) if action == "on" else apply_off()
        self.bus.done.emit(action, rc, text)

    def _on_done(self, action, rc, text):
        self._busy = False
        self.refresh_btn.setEnabled(True)
        if rc == 0:
            self._set_checked(action == "on")
            self._show(text or ("適用しました。" if action == "on" else "元に戻しました。"))
        else:
            # 失敗したときは、実際の状態に合わせて表示を戻す(画面と食い違わないように)
            self._set_checked(is_active_now())
            self._show("うまくいきませんでした。\n" + text)
        self._start_next()

    def _set_checked(self, on):
        self.enable.blockSignals(True)
        self.enable.setChecked(on)
        self.enable.blockSignals(False)

    def _show(self, text):
        self.log.setPlainText(text)

    @property
    def idle(self):
        """テスト用: 実行中でも、実行待ちでも、再適用の待ち時間中でもない。"""
        return not self._busy and self._queued is None and not self.timer.isActive()


def main():
    app = QApplication(sys.argv)
    app.setApplicationName("cvd-filter")
    app.setDesktopFileName("cvd-filter")
    w = Window()
    w.show()
    sys.exit(app.exec())


if __name__ == "__main__":
    main()
