# SPDX-License-Identifier: GPL-2.0-or-later
import json, os, subprocess, sys, tempfile, unittest, shutil
from pathlib import Path
HERE = Path(__file__).resolve().parent            # tests/
KDE = HERE.parent / 'kde'                         # kde/ (cvd_kde.py, cvd_icc.py)
sys.path.insert(0, str(KDE))
import cvd_kde as kde
import cvd_icc as icc

# 実機で貼られた kscreen-doctor -o の出力(抜粋)
REAL_NONE = """Output: 1 HDMI-A-1 0055fd7a-ac5a-405d-a3d3-8fd7df10067c
\tenabled
\tconnected
\tpriority 0
\tHDMI
\tICC profile: none
\tColor profile source: sRGB
\tColor power preference: prefer efficiency and performance
"""
REAL_PATH_SRGB = REAL_NONE.replace("ICC profile: none", "ICC profile: /home/ushi3/bin/swap-rg.icc")
REAL_ICC = REAL_PATH_SRGB.replace("Color profile source: sRGB", "Color profile source: ICC").replace(
    "/home/ushi3/bin/swap-rg.icc", "/home/ushi3/ダウンロード/files(46)/tritan-50.icc")

class Env:
    def __init__(self, outputs, quirk=None):
        self.tmp = Path(tempfile.mkdtemp())
        self.state = self.tmp / 'mock.json'
        self.state.write_text(json.dumps(outputs))
        self.env = dict(os.environ, HOME=str(self.tmp), XDG_CONFIG_HOME=str(self.tmp / 'cfg'), XDG_DATA_HOME=str(self.tmp / 'data'),
                        MOCK_STATE=str(self.state), CVD_KSCREEN_DOCTOR=f'{sys.executable} {HERE / "mock_kscreen_doctor.py"}')
        if quirk: self.env['MOCK_QUIRK'] = quirk
    def run(self, *a):
        r = subprocess.run([sys.executable, str(KDE / 'cvd_kde.py'), *a], capture_output=True, text=True, env=self.env)
        return r
    def mock(self): return json.loads(self.state.read_text())
    def cvd_state(self):
        p = self.tmp / 'cfg' / 'cvd-filter' / 'state.json'
        return json.loads(p.read_text()) if p.exists() else {}
    def profiles(self):
        d = self.tmp / 'data' / 'color' / 'icc' / 'cvd-filter'
        return sorted(d.glob('*.icc')) if d.exists() else []

BASE = lambda: {'HDMI-A-1': {'enabled': True, 'icc': None, 'source': 'sRGB'}}

class T(unittest.TestCase):
    def test_parse_real_output(self):
        o = kde.parse_outputs(REAL_NONE)['HDMI-A-1']; self.assertEqual((o['enabled'], o['icc'], o['source']), (True, None, 'sRGB'))
        o = kde.parse_outputs(REAL_PATH_SRGB)['HDMI-A-1']; self.assertEqual((o['icc'], o['source']), ('/home/ushi3/bin/swap-rg.icc', 'sRGB'))
        o = kde.parse_outputs(REAL_ICC)['HDMI-A-1']; self.assertEqual((o['icc'], o['source']), ('/home/ushi3/ダウンロード/files(46)/tritan-50.icc', 'ICC'))
    def test_on_sets_path_and_source(self):
        e = Env(BASE()); r = e.run('on', '--type', 'deutan', '--strength', '0.6'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        o = e.mock()['HDMI-A-1']; self.assertEqual(o['source'], 'ICC'); self.assertTrue(o['icc'].endswith('.icc'))
        self.assertTrue(Path(o['icc']).exists()); self.assertTrue(e.cvd_state()['active'])
        # 生成されたプロファイルが lcms2 で期待どおりか(Pillow があれば)
        t = icc.parse_icc(Path(o['icc']).read_bytes()); self.assertIn('chad', t)
    def test_profile_matches_gnome_math(self):
        e = Env(BASE()); e.run('on', '--type', 'deutan', '--strength', '0.6')
        p = Path(e.mock()['HDMI-A-1']['icc']); t = icc.parse_icc(p.read_bytes())
        m_eff = icc.mm(icc.inv3(icc.colorants(t)), icc.A_SRGB)
        want = icc.build_matrix_auto('deutan', 0.6, 1.0, 'correct', 'axis', 1.1, 'clip')
        self.assertLess(max(abs(a - b) for ra, rb in zip(m_eff, want) for a, b in zip(ra, rb)), 2e-4)
    def test_reapply_keeps_original_previous_and_prunes(self):
        e = Env(BASE()); e.run('on', '--type', 'deutan', '--strength', '0.6'); first = e.mock()['HDMI-A-1']['icc']
        r = e.run('on', '--strength', '0.45'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertNotEqual(first, e.mock()['HDMI-A-1']['icc'])
        self.assertEqual(e.cvd_state()['previous']['HDMI-A-1'], {'source': 'sRGB', 'icc': None})
        self.assertEqual(len(e.profiles()), 1)   # 古い生成物は消える
        self.assertEqual(e.cvd_state()['type'], 'deutan')
    def test_off_restores(self):
        e = Env(BASE()); e.run('on', '--type', 'protan'); r = e.run('off'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(e.mock()['HDMI-A-1']['source'], 'sRGB'); self.assertFalse(e.cvd_state().get('active'))
    def test_multi_output_and_user_profile_restored(self):
        outs = {'HDMI-A-1': {'enabled': True, 'icc': None, 'source': 'sRGB'},
                'DP-2': {'enabled': True, 'icc': '/home/u/mon.icc', 'source': 'ICC'},
                'DP-3': {'enabled': False, 'icc': None, 'source': 'EDID'}}
        e = Env(outs); e.run('on', '--type', 'deutan'); m = e.mock()
        self.assertEqual((m['HDMI-A-1']['source'], m['DP-2']['source'], m['DP-3']['source']), ('ICC', 'ICC', 'EDID'))
        self.assertNotEqual(m['DP-2']['icc'], '/home/u/mon.icc')
        e.run('off'); m = e.mock()
        self.assertEqual(m['HDMI-A-1']['source'], 'sRGB'); self.assertEqual((m['DP-2']['source'], m['DP-2']['icc']), ('ICC', '/home/u/mon.icc'))
    def test_unknown_output(self):
        e = Env(BASE()); r = e.run('on', '--type', 'deutan', '--output', 'DP-1')
        self.assertNotEqual(r.returncode, 0); self.assertIn('HDMI-A-1', r.stdout + r.stderr); self.assertEqual(e.mock()['HDMI-A-1']['source'], 'sRGB')
    def test_adjust_and_clamp(self):
        e = Env(BASE()); e.run('on', '--type', 'deutan', '--strength', '0.6')
        e.run('adjust', '--strength-delta', '0.05'); self.assertAlmostEqual(e.cvd_state()['strength'], 0.65)
        e.run('adjust', '--strength-delta', '0.9'); self.assertAlmostEqual(e.cvd_state()['strength'], 1.0)
        e.run('adjust', '--sat-delta', '-0.9'); self.assertAlmostEqual(e.cvd_state()['sat'], 0.5)
    def test_dry_run_changes_nothing(self):
        e = Env(BASE()); r = e.run('on', '--type', 'deutan', '--dry-run'); self.assertEqual(r.returncode, 0)
        self.assertIn('colorProfileSource.ICC', r.stdout); self.assertEqual(e.mock()['HDMI-A-1']['source'], 'sRGB'); self.assertEqual(e.cvd_state(), {})
    def test_fallback_when_multi_arg_call_is_partial(self):
        e = Env(BASE(), quirk='first_only'); r = e.run('on', '--type', 'deutan'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(e.mock()['HDMI-A-1']['source'], 'ICC')
    def test_off_without_record_does_nothing(self):
        e = Env(BASE()); r = e.run('off'); self.assertNotEqual(r.returncode, 0); self.assertEqual(e.mock()['HDMI-A-1']['source'], 'sRGB')
    def test_first_run_needs_type(self):
        e = Env(BASE()); r = e.run('on'); self.assertNotEqual(r.returncode, 0)
    def test_status(self):
        e = Env(BASE()); e.run('on', '--type', 'tritan'); r = e.run('status'); self.assertIn('HDMI-A-1', r.stdout); self.assertIn('tritan', r.stdout)

class OldModule(unittest.TestCase):
    def test_old_cvd_icc_gives_clear_message(self):
        d = Path(tempfile.mkdtemp())
        shutil.copy(KDE / 'cvd_kde.py', d / 'cvd_kde.py')
        (d / 'cvd_icc.py').write_text('# 古い版を模したスタブ(軸移し替え・彩度の自動補償が無い)\nLUMA = (0.2126, 0.7152, 0.0722)\n')
        r = subprocess.run([sys.executable, str(d / 'cvd_kde.py'), 'on', '--type', 'deutan', '--dry-run'], capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('古い版', r.stderr + r.stdout)
        self.assertNotIn('Traceback', r.stderr + r.stdout)


if __name__ == '__main__':
    unittest.main(verbosity=2)
