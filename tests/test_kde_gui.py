# SPDX-License-Identifier: GPL-2.0-or-later
"""kde/cvd_kde_gui.py のテスト。画面を出さずに(offscreen)、模擬の kscreen-doctor に対して操作する。
PySide6 か PyQt6 が無ければ、全部省略する。"""
import json, os, shutil, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
KDE = HERE.parent / 'kde'

try:
    import PySide6  # noqa: F401
except ImportError:
    try:
        import PyQt6  # noqa: F401
    except ImportError:
        print('PySide6 / PyQt6 が無いので、test_kde_gui を省略します')
        sys.exit(0)

# cvd_kde.py は、読み込み時に環境変数から場所を決める。import の前に、すべて試験用の場所へ向ける。
TMP = Path(tempfile.mkdtemp())
MOCK = TMP / 'mock.json'
os.environ.update(QT_QPA_PLATFORM='offscreen', HOME=str(TMP), XDG_CONFIG_HOME=str(TMP / 'cfg'), XDG_DATA_HOME=str(TMP / 'data'),
                  MOCK_STATE=str(MOCK), CVD_KSCREEN_DOCTOR=f'{sys.executable} {HERE / "mock_kscreen_doctor.py"}')
os.environ.pop('MOCK_QUIRK', None)
sys.path.insert(0, str(KDE))
import cvd_kde_gui as gui  # noqa: E402
import cvd_kde as core  # noqa: E402

if gui.BINDING == 'PySide6':
    from PySide6.QtTest import QTest
else:
    from PyQt6.QtTest import QTest
app = gui.QApplication.instance() or gui.QApplication([])

BASE = lambda: {'HDMI-A-1': {'enabled': True, 'icc': None, 'source': 'sRGB'}}
TWO = lambda: {'HDMI-A-1': {'enabled': True, 'icc': None, 'source': 'sRGB'},
               'DP-2': {'enabled': True, 'icc': '/home/u/mon.icc', 'source': 'ICC'},
               'DP-3': {'enabled': False, 'icc': None, 'source': 'EDID'}}


def mock(): return json.loads(MOCK.read_text())
def cvd_state():
    p = Path(os.environ['XDG_CONFIG_HOME']) / 'cvd-filter' / 'state.json'
    return json.loads(p.read_text()) if p.exists() else {}
def profiles():
    d = Path(os.environ['XDG_DATA_HOME']) / 'color' / 'icc' / 'cvd-filter'
    return sorted(d.glob('*.icc')) if d.exists() else []


def settle(win, timeout=8000):
    """再適用の待ち時間と、作業スレッドが終わるまで、イベントを回す。"""
    waited = 0
    while waited < timeout:
        QTest.qWait(20)
        waited += 20
        if win.idle:
            QTest.qWait(20)    # 完了後の表示更新を取りこぼさない
            if win.idle:
                return
    raise AssertionError('画面の処理が終わりません')


class T(unittest.TestCase):
    def setUp(self):
        shutil.rmtree(TMP / 'cfg', ignore_errors=True)
        shutil.rmtree(TMP / 'data', ignore_errors=True)
        MOCK.write_text(json.dumps(BASE()))
        self.wins = []

    def tearDown(self):
        for w in self.wins:
            w.close()
            w.deleteLater()

    def win(self):
        w = gui.Window()
        self.wins.append(w)
        return w

    def test_initial_defaults(self):
        w = self.win()
        self.assertFalse(w.enable.isChecked())
        self.assertEqual((w.type_box.currentData(), w.strength.value(), w.sat.value()), ('deutan', 60, 100))
        self.assertEqual([w.output_box.itemText(i) for i in range(w.output_box.count())], ['有効な全画面', 'HDMI-A-1'])
        self.assertEqual(mock()['HDMI-A-1']['source'], 'sRGB')     # 開いただけでは何も変えない
        self.assertEqual(cvd_state(), {})

    def test_enable_applies_and_disable_restores(self):
        w = self.win()
        w.type_box.setCurrentIndex(w.type_box.findData('protan'))   # 無効のあいだは、何も適用しない
        settle(w)
        self.assertEqual(mock()['HDMI-A-1']['source'], 'sRGB')
        w.enable.setChecked(True)
        settle(w)
        o = mock()['HDMI-A-1']
        self.assertEqual(o['source'], 'ICC'); self.assertTrue(Path(o['icc']).exists())
        s = cvd_state(); self.assertTrue(s['active']); self.assertEqual((s['type'], s['strength'], s['sat']), ('protan', 0.6, 1.0))
        self.assertTrue(w.enable.isChecked())
        w.enable.setChecked(False)
        settle(w)
        self.assertEqual(mock()['HDMI-A-1']['source'], 'sRGB'); self.assertFalse(cvd_state().get('active'))
        self.assertFalse(w.enable.isChecked())

    def test_slider_reapplies_after_delay_and_coalesces(self):
        w = self.win(); w.enable.setChecked(True); settle(w)
        first = mock()['HDMI-A-1']['icc']
        for v in (62, 64, 66, 55):          # 動かしている間は、まだ再適用しない
            w.strength.setValue(v)
        self.assertEqual(mock()['HDMI-A-1']['icc'], first)
        settle(w)
        self.assertNotEqual(mock()['HDMI-A-1']['icc'], first)
        s = cvd_state(); self.assertAlmostEqual(s['strength'], 0.55); self.assertEqual(s['previous']['HDMI-A-1'], {'source': 'sRGB', 'icc': None})
        self.assertEqual(len(profiles()), 1)
        w.sat.setValue(120); settle(w)
        self.assertAlmostEqual(cvd_state()['sat'], 1.2)

    def test_type_change_reapplies_only_when_active(self):
        w = self.win()
        w.type_box.setCurrentIndex(w.type_box.findData('tritan')); settle(w)
        self.assertEqual(cvd_state(), {})
        w.enable.setChecked(True); settle(w)
        w.type_box.setCurrentIndex(w.type_box.findData('deutan')); settle(w)
        self.assertEqual(cvd_state()['type'], 'deutan')

    def test_picks_up_state_from_command_line(self):
        r = core.run_kscreen  # noqa: F841  (模擬コマンドの経路が有効なことの確認)
        rc, _ = gui.apply_on('tritan', 0.45, 1.1, None)
        self.assertEqual(rc, 0)
        w = self.win()
        self.assertTrue(w.enable.isChecked())
        self.assertEqual((w.type_box.currentData(), w.strength.value(), w.sat.value()), ('tritan', 45, 110))
        w.enable.setChecked(False); settle(w)    # コマンドで入れた補正を、画面から解除できる
        self.assertEqual(mock()['HDMI-A-1']['source'], 'sRGB')

    def test_stale_active_flag_is_not_shown_as_active(self):
        gui.apply_on('deutan', 0.6, 1.0, None)
        o = mock(); o['HDMI-A-1'].update(icc=None, source='sRGB'); MOCK.write_text(json.dumps(o))   # GUI の外で戻された
        w = self.win()
        self.assertFalse(w.enable.isChecked())

    def test_specific_output_only(self):
        MOCK.write_text(json.dumps(TWO()))
        w = self.win()
        self.assertEqual([w.output_box.itemText(i) for i in range(w.output_box.count())], ['有効な全画面', 'HDMI-A-1', 'DP-2'])
        w.output_box.setCurrentIndex(w.output_box.findData('DP-2'))
        w.enable.setChecked(True); settle(w)
        m = mock(); self.assertEqual(m['HDMI-A-1']['source'], 'sRGB'); self.assertEqual(m['DP-2']['source'], 'ICC')
        self.assertNotEqual(m['DP-2']['icc'], '/home/u/mon.icc')
        w.enable.setChecked(False); settle(w)
        m = mock(); self.assertEqual((m['DP-2']['source'], m['DP-2']['icc']), ('ICC', '/home/u/mon.icc'))

    def test_off_without_record_changes_nothing(self):
        w = self.win()
        w.enable.setChecked(True); settle(w)
        shutil.rmtree(TMP / 'cfg')                       # 記録だけ消えた状態
        w.enable.setChecked(False); settle(w)
        self.assertFalse(w.enable.isChecked())
        self.assertIn('何も変更しませんでした', w.log.toPlainText())

    def test_failure_is_shown_and_checkbox_follows_reality(self):
        w = self.win()
        saved = core.KSCREEN
        try:
            w.enable.setChecked(True)
            core.KSCREEN = [sys.executable, '-c', 'import sys; sys.exit(3)']    # kscreen-doctor が使えない
            settle(w)
        finally:
            core.KSCREEN = saved
        self.assertFalse(w.enable.isChecked())
        self.assertIn('うまくいきませんでした', w.log.toPlainText())
        self.assertEqual(mock()['HDMI-A-1']['source'], 'sRGB')

    def test_no_kscreen_doctor_disables_controls(self):
        saved = core.KSCREEN
        try:
            core.KSCREEN = ['/nonexistent/kscreen-doctor']
            w = self.win()
        finally:
            core.KSCREEN = saved
        self.assertFalse(w.enable.isEnabled())
        self.assertIn('kscreen-doctor', w.log.toPlainText())

    def test_run_core_never_raises(self):
        rc, text = gui.run_core(lambda a: (_ for _ in ()).throw(ValueError('boom')))
        self.assertEqual(rc, 1); self.assertIn('boom', text)
        rc, text = gui.run_core(lambda a: sys.exit('メッセージ'))
        self.assertEqual((rc, text), (1, 'メッセージ'))


if __name__ == '__main__':
    unittest.main(verbosity=2)
