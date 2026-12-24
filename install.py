#!/usr/bin/env python3
"""
install.py -- 色覚補正フィルター(共通コア版)を、お使いのデスクトップに入れる。

  python3 install.py gnome                  # GNOME Shell 拡張に上書き(元の拡張を先に入れておく)
  python3 install.py cinnamon               # Cinnamon アプレットに上書き(元のアプレットを先に入れておく)
  python3 install.py gnome-new              # 新規の GNOME Shell 拡張「CVD Filter」を入れる(元の拡張は不要)
  python3 install.py cinnamon-new           # 新規の Cinnamon アプレット「CVD Filter」を入れる(元のアプレットは不要)
  python3 install.py kde                    # KDE 用ツール(コマンド版と GUI)を ~/.local/bin に入れる

  共通のオプション:
    --dry-run     何も書かず、やることだけ表示する
    --restore     (gnome / cinnamon)バックアップ(*.orig)から元に戻す
    --dir PATH    入れ先を指定する(省略すると標準の場所を探す)

GNOME と Cinnamon は、元の拡張・アプレットの一部のファイルを置き換える形です。置き換える前に、元のファイルを
*.orig という名前で一度だけ残します。--restore で元に戻せます。

SPDX-License-Identifier: GPL-2.0-or-later
"""
import argparse
import json
import shutil
import stat
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HOME = Path.home()

GNOME_UUID = "colorblind-filters@G-dH.github.com"
GNOME_FILES = [("gnome-shell/extension.js", "extension.js"),
               ("gnome-shell/shaders.js", "shaders.js"),
               ("gnome-shell/cvd-core.js", "cvd-core.js")]
GNOME_VERSIONS = ["45", "46", "47", "48", "49", "50", "51"]
GNOME_NEW = {"cvd-core.js"}          # 元の拡張には無いファイル(バックアップしない。復元では削除する)

CINNAMON_UUID = "color-blind-filters@rcalixte"
CINNAMON_FILES = [("cinnamon/applet.js", "applet.js"),
                  ("cinnamon/Shaders.js", "Shaders.js"),
                  ("cinnamon/CvdCore.js", "CvdCore.js"),
                  ("cinnamon/settings-schema.json", "settings-schema.json")]

CINNAMON_NEW = {"CvdCore.js"}

CINNAMON_NEW_SRC = ROOT / "cinnamon-new" / "cvd-filter@local"   # このフォルダ全体が1つのアプレット
GNOME_NEW_SRC = ROOT / "gnome-shell-new" / "cvd-filter@local"   # このフォルダ全体が1つの拡張

KDE_FILES = [("kde/cvd_kde.py", "cvd_kde.py"), ("kde/cvd_icc.py", "cvd_icc.py"), ("kde/cvd_kde_gui.py", "cvd_kde_gui.py")]
KDE_EXECUTABLE = {"cvd_kde.py", "cvd_kde_gui.py"}
KDE_DESKTOP = HOME / ".local" / "share" / "applications" / "cvd-filter.desktop"   # アプリケーションランチャーに出す


class Plan:
    """やることの記録。--dry-run では表示だけ、通常は実行もする。"""

    def __init__(self, dry):
        self.dry = dry

    def say(self, msg):
        print(("[dry-run] " if self.dry else "") + msg)

    def backup(self, target, ours=None):
        """上書きする前に、元のファイルを *.orig に残す。
        ours(これから入れるファイル)を渡した場合: すでに同じ内容が入っていれば何もしない。違う内容なら、それが
        元のファイル(元の拡張が更新された場合を含む)なので *.orig を作り直す。
        ours を渡さない場合(metadata.json など): 最初の1回だけ残す。"""
        orig = target.with_name(target.name + ".orig")
        if not target.exists():
            return
        if ours is not None:
            if target.read_bytes() == ours.read_bytes():
                return
        elif orig.exists():
            return
        self.say(f"バックアップ: {target.name} -> {orig.name}")
        if not self.dry:
            shutil.copy2(target, orig)

    def copy(self, src, dst, executable=False):
        self.say(f"コピー: {src.relative_to(ROOT)} -> {dst}")
        if not self.dry:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dst)
            if executable:
                dst.chmod(dst.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def check_sources(files):
    missing = [rel for rel, _ in files if not (ROOT / rel).exists()]
    if missing:
        sys.exit("エラー: 配布物のファイルが足りません: " + ", ".join(missing))


# ------------------------------------------------------------------ GNOME
def find_gnome_dir(given):
    if given:
        return Path(given).expanduser()
    base = HOME / ".local" / "share" / "gnome-shell" / "extensions"
    std = base / GNOME_UUID
    if std.exists():
        return std
    if base.exists():   # UUID が違うビルドを探す(metadata.json の名前で判定)
        for d in sorted(base.iterdir()):
            meta = d / "metadata.json"
            try:
                if meta.exists() and "colorblind" in json.loads(meta.read_text(encoding="utf-8")).get("name", "").lower().replace(" ", ""):
                    return d
            except (OSError, ValueError):
                pass
    return std


def update_shell_versions(meta_path, plan):
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    have = [str(v) for v in meta.get("shell-version", [])]
    want = sorted(set(have) | set(GNOME_VERSIONS), key=lambda v: (len(v), v))
    if want == have:
        plan.say("metadata.json の shell-version: 変更なし")
        return
    plan.backup(meta_path)
    plan.say(f"metadata.json の shell-version: {have} -> {want}")
    if not plan.dry:
        meta["shell-version"] = want
        meta_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def cmd_gnome(a):
    plan = Plan(a.dry_run)
    d = find_gnome_dir(a.dir)
    if not (d / "metadata.json").exists() or not (d / "extension.js").exists():
        sys.exit(f"エラー: {d} に元の拡張が見つかりません。\n"
                 "先に extensions.gnome.org などから「Colorblind Filters」を入れてください。\n"
                 "場所が違う場合は --dir で指定してください。")
    print(f"対象: {d}")
    if a.restore:
        return restore(plan, d, [n for _, n in GNOME_FILES] + ["metadata.json"], remove_if_no_orig=sorted(GNOME_NEW))
    check_sources(GNOME_FILES)
    for rel, name in GNOME_FILES:
        if name not in GNOME_NEW:
            plan.backup(d / name, ROOT / rel)
        plan.copy(ROOT / rel, d / name)
    update_shell_versions(d / "metadata.json", plan)
    print("\n完了。拡張を読み込み直してください:")
    print("  - Wayland: ログアウトして、入り直す")
    print("  - X11: Alt+F2 → r → Enter")
    print("  - 無効なら: gnome-extensions enable " + (d.name))
    print("元に戻す: python3 install.py gnome --restore")
    return 0


# ------------------------------------------------------------------ Cinnamon
def cmd_cinnamon(a):
    plan = Plan(a.dry_run)
    d = Path(a.dir).expanduser() if a.dir else HOME / ".local" / "share" / "cinnamon" / "applets" / CINNAMON_UUID
    if not (d / "applet.js").exists() or not (d / "metadata.json").exists():
        sys.exit(f"エラー: {d} に元のアプレットが見つかりません。\n"
                 "先に「システム設定 → アプレット」から「Color-blind Filters」を入れてください。\n"
                 "場所が違う場合は --dir で指定してください。")
    print(f"対象: {d}")
    if a.restore:
        return restore(plan, d, [n for _, n in CINNAMON_FILES], remove_if_no_orig=sorted(CINNAMON_NEW))
    check_sources(CINNAMON_FILES)
    for rel, name in CINNAMON_FILES:
        if name not in CINNAMON_NEW:
            plan.backup(d / name, ROOT / rel)
        plan.copy(ROOT / rel, d / name)
    print("\n完了。Cinnamon を読み込み直してください(X11 なら Alt+F2 → r、Wayland ならログアウト→ログイン)。")
    print("  強度スライダーの既定は 99% です。60% 付近から調整するとよいです。")
    print("元に戻す: python3 install.py cinnamon --restore")
    return 0


# ------------------------------------------------------------------ 新規の拡張・アプレット(フォルダ全体)
def install_tree(a, src, default_base, what, after_copy, steps):
    """src フォルダ全体を、<default_base>/<uuid> に入れる(元のものは不要)。--restore で、入れたものを削除する。"""
    plan = Plan(a.dry_run)
    if not (src / "metadata.json").exists():
        sys.exit(f"エラー: 配布物に {src.relative_to(ROOT)} が見つかりません。")
    uuid = json.loads((src / "metadata.json").read_text(encoding="utf-8"))["uuid"]
    d = Path(a.dir).expanduser() if a.dir else default_base / uuid
    print(f"入れ先: {d}")
    if a.restore:
        meta = d / "metadata.json"
        try:
            ours = d.exists() and json.loads(meta.read_text(encoding="utf-8")).get("uuid") == uuid
        except (OSError, ValueError):
            ours = False
        if not d.exists():
            print("入っていません。何も変更しませんでした。")
        elif not ours:
            sys.exit(f"エラー: {d} は、この{what}({uuid})ではないようです。何も削除しませんでした。")
        else:
            plan.say(f"削除: {d}")
            if not plan.dry:
                shutil.rmtree(d)
        return 0
    for f in sorted(src.rglob("*")):
        if f.is_file() and "__pycache__" not in f.parts:
            plan.copy(f, d / f.relative_to(src))
    after_copy(plan, d)
    print("\n完了。次の手順で使います:")
    for i, step in enumerate(steps, 1):
        print(f"  {i}. {step.format(uuid=uuid)}")
    return 0


def cmd_cinnamon_new(a):
    base = HOME / ".local" / "share" / "cinnamon" / "applets"
    return install_tree(a, CINNAMON_NEW_SRC, base, "アプレット", lambda plan, d: None, [
        "Cinnamon を読み込み直す(X11 なら Alt+F2 → r、Wayland ならログアウト → ログイン)",
        "システム設定 → アプレット →「CVD Filter」を探して、パネルに追加する",
        "パネルのアイコンをクリックして、フィルターをオンにする(強度は 60% 付近から)",
        "削除する: python3 install.py cinnamon-new --restore"])


def compile_schemas(plan, d):
    """GSettings のスキーマをコンパイルする(手でコピーした拡張では、GNOME Shell がまだ読めないため)。"""
    schemas = d / "schemas"
    exe = shutil.which("glib-compile-schemas")
    if exe is None:
        print("\n注意: glib-compile-schemas が見つかりません(libglib2.0-bin / glib2 パッケージ)。入れてから、次を実行してください:")
        print(f"  glib-compile-schemas {schemas}")
        return
    plan.say(f"スキーマをコンパイル: glib-compile-schemas {schemas}")
    if not plan.dry:
        r = subprocess.run([exe, str(schemas)], capture_output=True, text=True)
        if r.returncode != 0:
            sys.exit("エラー: スキーマのコンパイルに失敗しました:\n" + (r.stderr or r.stdout))


def cmd_gnome_new(a):
    base = HOME / ".local" / "share" / "gnome-shell" / "extensions"
    return install_tree(a, GNOME_NEW_SRC, base, "拡張", compile_schemas, [
        "GNOME Shell を読み込み直す(Wayland ならログアウト → ログイン、X11 なら Alt+F2 → r)",
        "拡張を有効にする: gnome-extensions enable {uuid}(「拡張機能」アプリからでも)",
        "パネルのアイコンをクリックして、フィルターをオンにする(強度は 60% 付近から)",
        "削除する: python3 install.py gnome-new --restore"])


# ------------------------------------------------------------------ KDE
def desktop_entry(gui_path):
    """アプリケーションランチャー用の .desktop ファイルの中身。"""
    exe = str(gui_path).replace("\\", "\\\\").replace('"', '\\"')
    return ("[Desktop Entry]\n"
            "Type=Application\n"
            "Name=CVD Filter\n"
            "Name[ja]=色覚補正(CVD Filter)\n"
            "Comment=Color vision deficiency correction for the whole screen\n"
            "Comment[ja]=画面全体の色覚補正を、強度・彩度つきで切り替える\n"
            f'Exec=python3 "{exe}"\n'
            "Icon=preferences-desktop-color\n"
            "Terminal=false\n"
            "Categories=Qt;KDE;Settings;Accessibility;\n"
            "StartupWMClass=cvd-filter\n")


def qt_binding_found():
    """GUI に必要な PySide6 / PyQt6 が、いまの python3 で読めるか(見つからなければ案内だけ出す)。"""
    r = subprocess.run([sys.executable, "-c",
                        "import importlib.util as u, sys; sys.exit(0 if u.find_spec('PySide6') or u.find_spec('PyQt6') else 1)"],
                       capture_output=True)
    return r.returncode == 0


def cmd_kde(a):
    plan = Plan(a.dry_run)
    d = Path(a.dir).expanduser() if a.dir else HOME / ".local" / "bin"
    check_sources(KDE_FILES)
    print(f"入れ先: {d}")
    if a.restore:
        for _, name in KDE_FILES:
            plan.say(f"削除: {d / name}")
            if not plan.dry and (d / name).exists():
                (d / name).unlink()
        plan.say(f"削除: {KDE_DESKTOP}")
        if not plan.dry and KDE_DESKTOP.exists():
            KDE_DESKTOP.unlink()
        return 0
    for rel, name in KDE_FILES:
        plan.copy(ROOT / rel, d / name, executable=name in KDE_EXECUTABLE)
    plan.say(f"作成: {KDE_DESKTOP}(アプリケーションランチャーに「CVD Filter」が出ます)")
    if not plan.dry:
        KDE_DESKTOP.parent.mkdir(parents=True, exist_ok=True)
        KDE_DESKTOP.write_text(desktop_entry((d / "cvd_kde_gui.py").resolve()), encoding="utf-8")
    old = d / "cvd_icc_m0.py"
    if old.exists():
        print(f"\n注意: 古い試験用の {old} が残っています。使われなくなったので、消して構いません。")
    if shutil.which("kscreen-doctor") is None:
        print("\n注意: kscreen-doctor が見つかりません。KDE Plasma 6 のセッション内で使ってください。")
    if not qt_binding_found():
        print("\n注意: GUI(cvd_kde_gui.py)には PySide6 か PyQt6 が必要です。入れてください:")
        print("  pip install --user PySide6-Essentials   (または python3-pyside6 / pyside6 / python3-pyqt6 のパッケージ)")
        print("  コマンド版(cvd_kde.py)は、これが無くても使えます。")
    import os
    if str(d) not in os.environ.get("PATH", "").split(os.pathsep):
        print(f"\n注意: {d} は PATH に入っていません。フルパスで呼ぶか、PATH に追加してください:")
        print(f"  python3 {d / 'cvd_kde.py'} on --type deutan --strength 0.6")
    else:
        print("\n完了。例: cvd_kde.py on --type deutan --strength 0.6")
    print("GUI: アプリケーションランチャーの「CVD Filter」、または python3 " + str(d / "cvd_kde_gui.py"))
    print("元に戻す(ツールの削除): python3 install.py kde --restore")
    return 0


# ------------------------------------------------------------------ 共通: 復元
def restore(plan, d, names, remove_if_no_orig=()):
    restored = 0
    for name in names:
        orig = d / (name + ".orig")
        if orig.exists():
            plan.say(f"復元: {orig.name} -> {name}")
            if not plan.dry:
                shutil.copyfile(orig, d / name)
                orig.unlink()
            restored += 1
        elif name in remove_if_no_orig and (d / name).exists():
            plan.say(f"削除(元は無かったファイル): {name}")
            if not plan.dry:
                (d / name).unlink()
    if restored == 0 and not any((d / n).exists() for n in remove_if_no_orig):
        print("バックアップ(*.orig)が見つかりません。何も変更しませんでした。")
    return 0


def main():
    ap = argparse.ArgumentParser(description="色覚補正フィルター(共通コア版)のインストーラー")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name, fn, help_ in [("gnome", cmd_gnome, "GNOME Shell 拡張に上書きする"),
                            ("cinnamon", cmd_cinnamon, "Cinnamon アプレット(元のもの)に上書きする"),
                            ("gnome-new", cmd_gnome_new, "新規の GNOME Shell 拡張「CVD Filter」を入れる"),
                            ("cinnamon-new", cmd_cinnamon_new, "新規の Cinnamon アプレット「CVD Filter」を入れる"),
                            ("kde", cmd_kde, "KDE 用ツールを入れる")]:
        p = sub.add_parser(name, help=help_)
        p.add_argument("--dir", help="入れ先(省略すると標準の場所)")
        p.add_argument("--dry-run", action="store_true", help="何も書かず、やることだけ表示する")
        p.add_argument("--restore", action="store_true",
                       help="元に戻す(gnome/cinnamon: バックアップから復元、gnome-new/cinnamon-new/kde: 入れたものを削除)")
        p.set_defaults(fn=fn)
    a = ap.parse_args()
    sys.exit(a.fn(a))


if __name__ == "__main__":
    main()
