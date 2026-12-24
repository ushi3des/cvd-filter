#!/usr/bin/env python3
"""
run_all.py -- すべてのテストと静的な検査を実行する。

  python3 tests/run_all.py

必要なもの: Python 3、Node.js(18以上)。あれば使うもの: glslangValidator(シェーダーの文法検査)、Pillow(lcms2での行列の突き合わせ)、PySide6 か PyQt6(KDE の GUI のテスト)。

SPDX-License-Identifier: GPL-2.0-or-later
"""
import ast
import importlib.util
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
results = []   # (名前, 'ok' | 'FAIL' | 'skip', 詳細)


def run(name, cmd, **kw):
    r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, **kw)
    ok = r.returncode == 0
    results.append((name, "ok" if ok else "FAIL", "" if ok else (r.stdout + r.stderr).strip()[-1500:]))
    print(f"  {'ok  ' if ok else 'FAIL'} {name}")


def skip(name, why):
    results.append((name, "skip", why))
    print(f"  skip {name}  ({why})")


def main():
    node = shutil.which("node")
    print("== コアの複製(GNOME用・Cinnamon用)が原本と一致しているか")
    run("sync_core --check", [sys.executable, "tools/sync_core.py", "--check"])

    print("== 構文の検査")
    if node:
        tmp = Path(tempfile.mkdtemp())
        for pattern, suffix in [("core/*.js", ".mjs"), ("gnome-shell/*.js", ".mjs"), ("cinnamon/*.js", ".cjs"), ("cinnamon-new/*/*.js", ".cjs"), ("gnome-shell-new/*/*.js", ".mjs")]:
            for f in sorted(ROOT.glob(pattern)):
                copy = tmp / (f.parent.name + "_" + f.stem + suffix)   # ESM は .mjs、Cinnamon の旧式は .cjs として検査する
                shutil.copyfile(f, copy)
                run(f"構文 {f.relative_to(ROOT)}", [node, "--check", str(copy)])
        for f in sorted(ROOT.glob("tests/*.mjs")) + sorted(ROOT.glob("tools/*.mjs")):
            run(f"構文 {f.relative_to(ROOT)}", [node, "--check", str(f)])
        shutil.rmtree(tmp, ignore_errors=True)
    else:
        skip("JavaScript の構文", "node が見つかりません")
    for f in sorted(ROOT.glob("**/*.py")):
        try:
            ast.parse(f.read_text(encoding="utf-8"))
            results.append((f"構文 {f.relative_to(ROOT)}", "ok", ""))
            print(f"  ok   構文 {f.relative_to(ROOT)}")
        except SyntaxError as e:
            results.append((f"構文 {f.relative_to(ROOT)}", "FAIL", str(e)))
            print(f"  FAIL 構文 {f.relative_to(ROOT)}: {e}")

    print("== テスト")
    js_tests = ["test_core", "test_gnome_shaders", "test_gnome_events", "test_gnome_persist", "test_cinnamon", "test_cinnamon_applet", "test_cinnamon_new",
                "test_gnome_new_effect", "test_gnome_new_controller", "test_gnome_new_ui", "test_gnome_new_schema"]
    for t in js_tests:
        if node:
            run(t, [node, f"tests/{t}.mjs"])
        else:
            skip(t, "node が見つかりません")
    for t in ["test_kde", "test_install"]:
        run(t, [sys.executable, "-B", f"tests/{t}.py"])
    if importlib.util.find_spec("PySide6") or importlib.util.find_spec("PyQt6"):
        run("test_kde_gui", [sys.executable, "-B", "tests/test_kde_gui.py"])
    else:
        skip("test_kde_gui", "PySide6 / PyQt6 が見つかりません")

    failed = [r for r in results if r[1] == "FAIL"]
    skipped = [r for r in results if r[1] == "skip"]
    print(f"\n合計 {len(results)} 件: 成功 {len(results) - len(failed) - len(skipped)} / 失敗 {len(failed)} / 省略 {len(skipped)}")
    for name, _, detail in failed:
        print(f"\n--- 失敗: {name}\n{detail}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
