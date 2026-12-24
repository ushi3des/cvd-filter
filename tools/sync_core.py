#!/usr/bin/env python3
"""
sync_core.py -- core/cvd-core.js(唯一の原本)から、各環境用のコピーを作る / 一致を確かめる。

  python3 tools/sync_core.py          # 各環境用の複製(gnome-shell*/cvd-core.js、cinnamon*/CvdCore.js)を生成する
  python3 tools/sync_core.py --check  # 生成せず、今あるコピーが原本と一致しているか確かめる(テスト用)

GNOME Shell(45以降)は ES モジュールなので、原本をそのままコピーする(gnome-shell/ と gnome-shell-new/ の両方)。
Cinnamon の従来の imports 方式では、トップレベルの var と function だけが外から見える(const/let は見えない)ので、
  export const X  ->  var X
  export function ->  function
に置き換える。

SPDX-License-Identifier: GPL-2.0-or-later
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "core" / "cvd-core.js"


def legacy(text):
    out = re.sub(r"^export const ", "var ", text, flags=re.M)
    out = re.sub(r"^export function ", "function ", out, flags=re.M)
    if re.search(r"^export\b", out, flags=re.M):
        sys.exit("エラー: 変換できない export が残っています。")
    return out


def main():
    check = "--check" in sys.argv
    text = SRC.read_text(encoding="utf-8")
    old_style = legacy(text)
    targets = {ROOT / "gnome-shell" / "cvd-core.js": text,
               ROOT / "gnome-shell-new" / "cvd-filter@local" / "cvd-core.js": text,
               ROOT / "cinnamon" / "CvdCore.js": old_style,
               ROOT / "cinnamon-new" / "cvd-filter@local" / "CvdCore.js": old_style}
    bad = []
    for path, want in targets.items():
        have = path.read_text(encoding="utf-8") if path.exists() else None
        if have == want:
            print(f"  一致: {path.relative_to(ROOT)}")
        elif check:
            bad.append(path)
            print(f"  不一致: {path.relative_to(ROOT)}")
        else:
            path.write_text(want, encoding="utf-8")
            print(f"  生成: {path.relative_to(ROOT)}")
    if bad:
        sys.exit("原本(core/cvd-core.js)と一致しないコピーがあります。python3 tools/sync_core.py を実行してください。")


if __name__ == "__main__":
    main()
