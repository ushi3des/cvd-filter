# SPDX-License-Identifier: GPL-2.0-or-later
# python3 tests/test_install.py -- install.py の動作確認(一時フォルダのHOMEで、実際のファイルは触らない)
import json, os, shutil, subprocess, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GNOME_UUID = 'colorblind-filters@G-dH.github.com'
CIN_UUID = 'color-blind-filters@rcalixte'


class Env:
    def __init__(self):
        self.home = Path(tempfile.mkdtemp())
        self.env = dict(os.environ, HOME=str(self.home), PATH=os.environ.get('PATH', ''))

    def run(self, *args, root=ROOT):
        return subprocess.run([sys.executable, str(root / 'install.py'), *args], capture_output=True, text=True, env=self.env)

    def gnome_dir(self, name=GNOME_UUID, meta_name='Colorblind Filters', versions=('45', '46', '47', '48', '49', '50')):
        d = self.home / '.local/share/gnome-shell/extensions' / name
        d.mkdir(parents=True)
        (d / 'metadata.json').write_text(json.dumps({'name': meta_name, 'uuid': name, 'shell-version': list(versions)}, indent=2) + '\n')
        (d / 'extension.js').write_text('ORIGINAL-EXTENSION')
        (d / 'shaders.js').write_text('ORIGINAL-SHADERS')
        return d

    def cinnamon_dir(self):
        d = self.home / '.local/share/cinnamon/applets' / CIN_UUID
        d.mkdir(parents=True)
        for n in ['applet.js', 'Shaders.js', 'settings-schema.json', 'metadata.json']:
            (d / n).write_text('ORIGINAL-' + n)
        return d


def same(a, b):
    return Path(a).read_bytes() == Path(b).read_bytes()


class Gnome(unittest.TestCase):
    def test_install_backup_versions_and_restore(self):
        e = Env(); d = e.gnome_dir(); r = e.run('gnome'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        for rel, name in [('gnome-shell/extension.js', 'extension.js'), ('gnome-shell/shaders.js', 'shaders.js'), ('gnome-shell/cvd-core.js', 'cvd-core.js')]:
            self.assertTrue(same(ROOT / rel, d / name), name)
        self.assertEqual((d / 'extension.js.orig').read_text(), 'ORIGINAL-EXTENSION')
        self.assertEqual((d / 'shaders.js.orig').read_text(), 'ORIGINAL-SHADERS')
        self.assertFalse((d / 'cvd-core.js.orig').exists())
        meta = json.loads((d / 'metadata.json').read_text()); self.assertEqual(meta['shell-version'], ['45', '46', '47', '48', '49', '50', '51'])
        self.assertEqual(meta['uuid'], GNOME_UUID)   # 他の項目は変えない
        # もう一度入れても、最初の元ファイルのバックアップを上書きしない
        e.run('gnome'); self.assertEqual((d / 'extension.js.orig').read_text(), 'ORIGINAL-EXTENSION')
        # 元に戻す
        r = e.run('gnome', '--restore'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual((d / 'extension.js').read_text(), 'ORIGINAL-EXTENSION'); self.assertEqual((d / 'shaders.js').read_text(), 'ORIGINAL-SHADERS')
        self.assertFalse((d / 'cvd-core.js').exists()); self.assertFalse((d / 'extension.js.orig').exists())
        self.assertEqual(json.loads((d / 'metadata.json').read_text())['shell-version'], ['45', '46', '47', '48', '49', '50'])

    def test_upstream_update_refreshes_backup(self):
        e = Env(); d = e.gnome_dir(); e.run('gnome')
        (d / 'extension.js').write_text('NEWER-ORIGINAL')     # 元の拡張が更新されて、上書きされた
        e.run('gnome')
        self.assertEqual((d / 'extension.js.orig').read_text(), 'NEWER-ORIGINAL')
        e.run('gnome', '--restore'); self.assertEqual((d / 'extension.js').read_text(), 'NEWER-ORIGINAL')
        self.assertFalse((d / 'cvd-core.js').exists())

    def test_own_files_are_never_mistaken_for_originals(self):
        e = Env(); d = e.gnome_dir(); e.run('gnome'); e.run('gnome'); e.run('gnome')
        self.assertFalse((d / 'cvd-core.js.orig').exists())

    def test_dry_run_changes_nothing(self):
        e = Env(); d = e.gnome_dir(); before = sorted(p.name for p in d.iterdir())
        r = e.run('gnome', '--dry-run'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(sorted(p.name for p in d.iterdir()), before); self.assertEqual((d / 'extension.js').read_text(), 'ORIGINAL-EXTENSION')
        self.assertIn('dry-run', r.stdout)

    def test_original_extension_missing(self):
        e = Env(); r = e.run('gnome'); self.assertNotEqual(r.returncode, 0)
        self.assertIn('先に', r.stdout + r.stderr); self.assertFalse((e.home / '.local/share/gnome-shell/extensions' / GNOME_UUID).exists())

    def test_finds_extension_with_other_uuid(self):
        e = Env(); d = e.gnome_dir(name='colorblind-filters@someone-else', meta_name='Colorblind Filters')
        r = e.run('gnome'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr); self.assertTrue((d / 'cvd-core.js').exists())

    def test_explicit_dir(self):
        e = Env(); d = e.gnome_dir(name='custom'); r = e.run('gnome', '--dir', str(d)); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertTrue((d / 'shaders.js').read_text() != 'ORIGINAL-SHADERS')

    def test_newer_versions_are_kept(self):
        e = Env(); d = e.gnome_dir(versions=('45', '46', '52')); e.run('gnome')
        self.assertEqual(json.loads((d / 'metadata.json').read_text())['shell-version'], ['45', '46', '47', '48', '49', '50', '51', '52'])


class Cinnamon(unittest.TestCase):
    def test_install_and_restore(self):
        e = Env(); d = e.cinnamon_dir(); r = e.run('cinnamon'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        for n in ['applet.js', 'Shaders.js', 'CvdCore.js', 'settings-schema.json']:
            self.assertTrue(same(ROOT / 'cinnamon' / n, d / n), n)
        self.assertEqual((d / 'applet.js.orig').read_text(), 'ORIGINAL-applet.js'); self.assertEqual((d / 'metadata.json').read_text(), 'ORIGINAL-metadata.json')
        r = e.run('cinnamon', '--restore'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual((d / 'applet.js').read_text(), 'ORIGINAL-applet.js'); self.assertEqual((d / 'settings-schema.json').read_text(), 'ORIGINAL-settings-schema.json')
        self.assertFalse((d / 'CvdCore.js').exists())

    def test_original_applet_missing(self):
        e = Env(); r = e.run('cinnamon'); self.assertNotEqual(r.returncode, 0); self.assertIn('先に', r.stdout + r.stderr)


class GnomeNew(unittest.TestCase):
    SRC = ROOT / 'gnome-shell-new' / 'cvd-filter@local'

    def test_install_whole_extension_compile_schemas_and_remove(self):
        e = Env(); r = e.run('gnome-new'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)   # 元の拡張は不要
        d = e.home / '.local/share/gnome-shell/extensions/cvd-filter@local'
        for f in self.SRC.rglob('*'):
            if f.is_file():
                self.assertTrue(same(f, d / f.relative_to(self.SRC)), str(f.relative_to(self.SRC)))
        if shutil.which('glib-compile-schemas'):
            self.assertTrue((d / 'schemas/gschemas.compiled').exists())
        r = e.run('gnome-new', '--restore'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr); self.assertFalse(d.exists())

    def test_dry_run_changes_nothing(self):
        e = Env(); r = e.run('gnome-new', '--dry-run'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertFalse((e.home / '.local/share/gnome-shell/extensions/cvd-filter@local').exists()); self.assertIn('dry-run', r.stdout)

    def test_restore_refuses_a_foreign_directory(self):
        e = Env(); d = e.home / '.local/share/gnome-shell/extensions/cvd-filter@local'; d.mkdir(parents=True)
        (d / 'metadata.json').write_text(json.dumps({'uuid': 'other@x'})); (d / 'precious.txt').write_text('keep')
        r = e.run('gnome-new', '--restore'); self.assertNotEqual(r.returncode, 0); self.assertTrue((d / 'precious.txt').exists())

    def test_does_not_touch_the_original_extension(self):
        e = Env(); orig = e.gnome_dir(); e.run('gnome-new')           # 元の拡張(別の UUID)が入っていても、そのまま
        self.assertEqual((orig / 'extension.js').read_text(), 'ORIGINAL-EXTENSION'); self.assertFalse((orig / 'extension.js.orig').exists())

    def test_metadata_and_schema_belong_together(self):
        meta = json.loads((self.SRC / 'metadata.json').read_text()); self.assertEqual(meta['uuid'], self.SRC.name)
        self.assertTrue((self.SRC / 'schemas' / (meta['settings-schema'] + '.gschema.xml')).exists())


class CinnamonNew(unittest.TestCase):
    SRC = ROOT / 'cinnamon-new' / 'cvd-filter@local'

    def test_install_whole_applet_and_remove(self):
        e = Env(); r = e.run('cinnamon-new'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)   # 元のアプレットは不要
        d = e.home / '.local/share/cinnamon/applets/cvd-filter@local'
        for f in self.SRC.rglob('*'):
            if f.is_file():
                self.assertTrue(same(f, d / f.relative_to(self.SRC)), str(f.relative_to(self.SRC)))
        self.assertTrue((d / 'icons/cvd-filter-symbolic.svg').exists())
        r = e.run('cinnamon-new', '--restore'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr); self.assertFalse(d.exists())

    def test_reinstall_updates_files(self):
        e = Env(); e.run('cinnamon-new'); d = e.home / '.local/share/cinnamon/applets/cvd-filter@local'
        (d / 'applet.js').write_text('OLD'); e.run('cinnamon-new'); self.assertTrue(same(self.SRC / 'applet.js', d / 'applet.js'))

    def test_dry_run_changes_nothing(self):
        e = Env(); r = e.run('cinnamon-new', '--dry-run'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertFalse((e.home / '.local/share/cinnamon/applets/cvd-filter@local').exists()); self.assertIn('dry-run', r.stdout)

    def test_restore_refuses_a_foreign_directory(self):
        e = Env(); d = e.home / '.local/share/cinnamon/applets/cvd-filter@local'; d.mkdir(parents=True)
        (d / 'metadata.json').write_text(json.dumps({'uuid': 'something-else@x'})); (d / 'precious.txt').write_text('keep')
        r = e.run('cinnamon-new', '--restore'); self.assertNotEqual(r.returncode, 0); self.assertTrue((d / 'precious.txt').exists())

    def test_restore_when_not_installed(self):
        e = Env(); r = e.run('cinnamon-new', '--restore'); self.assertEqual(r.returncode, 0); self.assertIn('入っていません', r.stdout)

    def test_metadata_uuid_matches_folder_name(self):
        self.assertEqual(json.loads((self.SRC / 'metadata.json').read_text())['uuid'], self.SRC.name)


class Kde(unittest.TestCase):
    def test_install_and_remove(self):
        e = Env(); target = e.home / 'bin'; (target).mkdir(); (target / 'cvd_icc_m0.py').write_text('old')
        r = e.run('kde', '--dir', str(target)); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertTrue(same(ROOT / 'kde/cvd_kde.py', target / 'cvd_kde.py')); self.assertTrue(same(ROOT / 'kde/cvd_icc.py', target / 'cvd_icc.py'))
        self.assertTrue(os.access(target / 'cvd_kde.py', os.X_OK)); self.assertIn('cvd_icc_m0.py', r.stdout)
        # 入れたツールが実際に動く(古い版の検知を通り、ヘルプが出る)
        h = subprocess.run([sys.executable, str(target / 'cvd_kde.py'), '--help'], capture_output=True, text=True); self.assertEqual(h.returncode, 0, h.stderr)
        r = e.run('kde', '--dir', str(target), '--restore'); self.assertEqual(r.returncode, 0)
        self.assertFalse((target / 'cvd_kde.py').exists()); self.assertFalse((target / 'cvd_icc.py').exists())
        self.assertFalse((target / 'cvd_kde_gui.py').exists())

    def test_gui_and_launcher_entry(self):
        e = Env(); target = e.home / 'bin'; desktop = e.home / '.local/share/applications/cvd-filter.desktop'
        r = e.run('kde', '--dir', str(target), '--dry-run'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertFalse(target.exists()); self.assertFalse(desktop.exists())              # --dry-run は何も書かない
        r = e.run('kde', '--dir', str(target)); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertTrue(same(ROOT / 'kde/cvd_kde_gui.py', target / 'cvd_kde_gui.py')); self.assertTrue(os.access(target / 'cvd_kde_gui.py', os.X_OK))
        text = desktop.read_text(encoding='utf-8')
        self.assertIn('[Desktop Entry]', text); self.assertIn('Exec=python3 "' + str(target.resolve() / 'cvd_kde_gui.py') + '"', text)
        self.assertIn('StartupWMClass=cvd-filter', text)
        r = e.run('kde', '--dir', str(target), '--restore'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertFalse(desktop.exists()); self.assertFalse((target / 'cvd_kde_gui.py').exists())

    def test_launcher_path_with_space_is_quoted(self):
        e = Env(); target = e.home / 'my bin'; desktop = e.home / '.local/share/applications/cvd-filter.desktop'
        r = e.run('kde', '--dir', str(target)); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn('Exec=python3 "' + str(target.resolve() / 'cvd_kde_gui.py') + '"', desktop.read_text(encoding='utf-8'))

    def test_default_dir_is_local_bin(self):
        e = Env(); r = e.run('kde'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertTrue((e.home / '.local/bin/cvd_kde.py').exists())


class Packaging(unittest.TestCase):
    def test_missing_source_file_is_reported(self):
        e = Env(); e.gnome_dir(); tmp = Path(tempfile.mkdtemp()) / 'pkg'
        shutil.copytree(ROOT, tmp, ignore=shutil.ignore_patterns('tests', '__pycache__'))
        (tmp / 'gnome-shell/shaders.js').unlink()
        r = e.run('gnome', root=tmp); self.assertNotEqual(r.returncode, 0); self.assertIn('shaders.js', r.stdout + r.stderr)


if __name__ == '__main__':
    unittest.main(verbosity=2)
