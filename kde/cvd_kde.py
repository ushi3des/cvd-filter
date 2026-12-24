#!/usr/bin/env python3
"""
cvd_kde.py -- KDE Plasma 6 (Wayland) 用: 色覚補正のICCプロファイルを作り、画面全体に適用する。

SPDX-License-Identifier: GPL-2.0-or-later

KWinはICCプロファイルを全コンテンツに適用するので、補正行列を入れたプロファイルを画面に設定すれば、
GNOME/Cinnamon版と同じ補正が効く。生成には cvd_icc.py(同じフォルダに置く)を使う。

  python3 cvd_kde.py on --type deutan --strength 0.6     # 補正を有効にする(初回は --type が必要)
  python3 cvd_kde.py on --strength 0.55 --sat 1.1        # 強度・彩度を変えて再適用(型は前回のまま)
  python3 cvd_kde.py adjust --strength-delta 0.05        # 今の強度を+0.05(ショートカットキーに割り当てる用)
  python3 cvd_kde.py off                                 # 元の設定(適用前のカラープロファイル)に戻す
  python3 cvd_kde.py status                              # 今の状態
  python3 cvd_kde.py on --dry-run ...                    # 実行せず、kscreen-doctor のコマンドだけ表示

仕組みの注意(実機で確認した挙動):
  kscreen-doctor の output.<名前>.iccprofile.<パス> だけではプロファイルは有効にならず、
  output.<名前>.colorProfileSource.ICC も必要。このツールは両方を指定し、適用後に読み戻して確認する。
"""
import argparse
import hashlib
import json
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cvd_icc as icc  # noqa: E402

# cvd_icc.py が古い版(軸移し替え・彩度の自動補償より前)だと必要な関数が無い。
# 追跡しにくいエラーにならないよう、先に確認して案内する。
_REQUIRED = ["AUTO_CHROMA_BIAS", "build_matrix_auto", "axis_matrix", "build_icc", "curv_srgb", "parse_icc",
             "colorants", "det3", "inv3", "mm", "A_SRGB"]
_missing = [n for n in _REQUIRED if not hasattr(icc, n)]
if _missing:
    sys.exit("エラー: 同じフォルダの cvd_icc.py が古い版です(不足: " + ", ".join(_missing) + ")。\n"
             "最新の cvd_icc.py に置き換えてください(cvd_kde.py と一緒に配布されたもの)。\n"
             f"今使われているファイル: {getattr(icc, '__file__', '?')}")

KSCREEN = shlex.split(os.environ.get("CVD_KSCREEN_DOCTOR", "kscreen-doctor"))  # テストでは模擬コマンドに差し替える
STATE_FILE = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "cvd-filter" / "state.json"
PROFILE_DIR = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / "color" / "icc" / "cvd-filter"
ANSI = re.compile(r"\x1b\[[0-9;]*m")
TYPES = ["protan", "deutan", "tritan"]


# ------------------------------------------------------------------ kscreen-doctor
def parse_outputs(text):
    """kscreen-doctor -o の出力から、画面ごとの有効状態・ICCパス・カラープロファイルの種類を取り出す。"""
    outs, cur = {}, None
    for line in ANSI.sub("", text).splitlines():
        m = re.match(r"^Output:\s+\d+\s+(\S+)\s+(\S+)", line)
        if m:
            cur = {"name": m.group(1), "uuid": m.group(2), "enabled": False, "icc": None, "source": None}
            outs[cur["name"]] = cur
            continue
        if cur is None:
            continue
        s = line.strip()
        if s == "enabled":
            cur["enabled"] = True
        elif s.startswith("ICC profile:"):
            v = s.split(":", 1)[1].strip()
            cur["icc"] = None if v.lower() == "none" else v
        elif s.startswith("Color profile source:"):
            cur["source"] = s.split(":", 1)[1].strip()
    return outs


def run_kscreen(args, dry=False):
    cmd = [*KSCREEN, *args]
    if dry:
        print("  [dry-run] " + " ".join(repr(a) if " " in a else a for a in cmd))
        return ""
    r = subprocess.run(cmd, capture_output=True, text=True)
    return (r.stdout or "") + (r.stderr or "")


def get_outputs():
    try:
        r = subprocess.run([*KSCREEN, "-o"], capture_output=True, text=True)
    except FileNotFoundError:
        sys.exit("エラー: kscreen-doctor が見つかりません。KDE Plasma 6 のセッション内で実行してください。")
    outs = parse_outputs(r.stdout)
    if not outs:
        sys.exit("エラー: kscreen-doctor -o から画面を取得できませんでした。\n" + (r.stderr or r.stdout))
    return outs


def apply_icc(name, path, dry=False):
    """プロファイルのパスと colorProfileSource=ICC を設定し、読み戻して確認する。"""
    path = str(path)
    run_kscreen([f"output.{name}.iccprofile.{path}", f"output.{name}.colorProfileSource.ICC"], dry)
    if dry:
        return True
    o = get_outputs().get(name)
    if o and o["source"] == "ICC" and o["icc"] == path:
        return True
    # 1回の呼び出しで反映されなかった場合は、1つずつ設定し直す
    run_kscreen([f"output.{name}.iccprofile.{path}"])
    run_kscreen([f"output.{name}.colorProfileSource.ICC"])
    o = get_outputs().get(name)
    return bool(o and o["source"] == "ICC" and o["icc"] == path)


def restore_output(name, prev, dry=False):
    src = (prev or {}).get("source") or "sRGB"
    if src == "ICC" and prev.get("icc"):
        return apply_icc(name, prev["icc"], dry)
    run_kscreen([f"output.{name}.colorProfileSource.{src}"], dry)
    if dry:
        return True
    o = get_outputs().get(name)
    return bool(o and o["source"] == src)


# ------------------------------------------------------------------ 状態
def load_state():
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_state(state):
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")


# ------------------------------------------------------------------ プロファイル生成
def make_profile(kind, strength, sat, auto_chroma, bias, base=None, write=True):
    """補正のICCプロファイルを PROFILE_DIR に作り、そのパスを返す(内容が同じなら再利用)。"""
    if auto_chroma:
        m = icc.build_matrix_auto(kind, strength, sat, "correct", "axis", bias, "clip")
    else:
        m = icc.build_matrix(kind, strength, sat, "correct", "axis")
    if abs(icc.det3(m)) < 1e-3:
        sys.exit("エラー: 補正行列がほぼ特異で、プロファイルにできません。強度を下げてください。")
    a_inv = icc.inv3(icc.A_SRGB)
    if base:
        btags = icc.parse_icc(Path(base).read_bytes())
        p_real = icc.colorants(btags)
        trcs = [btags["rTRC"], btags["gTRC"], btags["bTRC"]]
        extra = {"vcgt": btags["vcgt"]} if "vcgt" in btags else None
    else:
        p_real, extra = icc.A_SRGB, None
        trc = icc.curv_srgb()
        trcs = [trc, trc, trc]
    p = icc.mm(icc.mm(icc.mm(icc.A_SRGB, icc.inv3(m)), a_inv), p_real)
    name = f"CVD {kind} s={strength:.2f} sat={sat:.2f}"
    data = icc.build_icc(p, trcs, 2, name, extra)
    digest = hashlib.md5(data).hexdigest()[:8]
    path = PROFILE_DIR / f"cvd-{kind}-s{round(strength * 100):03d}-v{round(sat * 100):03d}-{digest}.icc"
    if write:
        PROFILE_DIR.mkdir(parents=True, exist_ok=True)
        if not path.exists():
            path.write_bytes(data)
    return path, m


def prune_profiles(keep_paths):
    """使われていない生成済みプロファイルを消す(PROFILE_DIR 内の cvd-*.icc のみ)。"""
    keep = {str(p) for p in keep_paths}
    for f in PROFILE_DIR.glob("cvd-*.icc"):
        if str(f) not in keep:
            try:
                f.unlink()
            except OSError:
                pass


# ------------------------------------------------------------------ サブコマンド
def target_names(args, outs):
    if args.output:
        missing = [n for n in args.output if n not in outs]
        if missing:
            sys.exit(f"エラー: 画面 {', '.join(missing)} が見つかりません。候補: {', '.join(outs)}")
        return args.output
    names = [n for n, o in outs.items() if o["enabled"]]
    if not names:
        sys.exit("エラー: 有効な画面がありません。")
    return names


def cmd_on(args):
    state = load_state()
    kind = args.type or state.get("type")
    if kind not in TYPES:
        sys.exit("エラー: 初回は --type {protan,deutan,tritan} を指定してください。")
    strength = args.strength if args.strength is not None else state.get("strength", 0.6)
    sat = args.sat if args.sat is not None else state.get("sat", 1.0)
    strength = min(1.0, max(0.0, strength))
    sat = min(1.5, max(0.5, sat))
    auto = not args.no_auto_chroma

    outs = get_outputs()
    names = target_names(args, outs)
    path, m = make_profile(kind, strength, sat, auto, args.chroma_bias, args.base, write=not args.dry_run)
    print(f"補正: {kind}  強度 {strength:.2f}  彩度 {sat:.2f}  → {path}")
    if args.dry_run:
        print("  (ICCは範囲外の色をクリップします。GNOME/Cinnamonのシェーダー版は輝度を保って圧縮します)")

    prev_all = state.get("previous", {}) if state.get("active") else {}
    previous = dict(prev_all)
    ok_all = True
    for n in names:
        o = outs[n]
        # 適用前の設定を覚える(すでにこのツールのプロファイルが入っている画面は、前回の記録を引き継ぐ)
        if not (o["icc"] and str(PROFILE_DIR) in o["icc"]) or n not in previous:
            previous[n] = {"source": o["source"], "icc": o["icc"]}
        ok = apply_icc(n, path, args.dry_run)
        print(f"  {n}: {'適用しました' if ok else '適用できませんでした(下の確認方法を参照)'}")
        ok_all = ok_all and ok
    if args.dry_run:
        return 0
    if ok_all:
        save_state({"active": True, "type": kind, "strength": strength, "sat": sat, "previous": previous,
                    "outputs": names})
        prune_profiles([path] + [o["icc"] for o in get_outputs().values() if o["icc"]])
        return 0
    print("kscreen-doctor -o で『ICC profile』と『Color profile source』を確認してください。"
          "GUI(ディスプレイ設定 → カラープロファイル)で適用する方法は引き続き使えます。", file=sys.stderr)
    return 1


def cmd_off(args):
    state = load_state()
    if not state.get("previous"):
        sys.exit("適用の記録がありません。何も変更しませんでした。"
                 "(強制的にsRGBへ戻すなら: kscreen-doctor output.<名前>.colorProfileSource.sRGB)")
    outs = get_outputs()
    ok_all = True
    for n, prev in state["previous"].items():
        if n not in outs:
            continue
        ok = restore_output(n, prev, args.dry_run)
        print(f"  {n}: {(prev or {}).get('source') or 'sRGB'} に戻しました" if ok else f"  {n}: 戻せませんでした")
        ok_all = ok_all and ok
    if not args.dry_run and ok_all:
        state["active"] = False
        state.pop("previous", None)
        save_state(state)
    return 0 if ok_all else 1


def cmd_status(args):
    state = load_state()
    if state:
        print(f"記録: 有効={state.get('active')}  型={state.get('type')}  強度={state.get('strength')}  彩度={state.get('sat')}")
    else:
        print("記録: なし")
    for n, o in get_outputs().items():
        print(f"  {n}: {'有効' if o['enabled'] else '無効'}  種類={o['source']}  ICC={o['icc']}")
    return 0


def cmd_adjust(args):
    state = load_state()
    if state.get("type") not in TYPES:
        sys.exit("エラー: 先に on --type ... で補正を有効にしてください。")
    args.type = state["type"]
    args.strength = state.get("strength", 0.6) + (args.strength_delta or 0.0)
    args.sat = state.get("sat", 1.0) + (args.sat_delta or 0.0)
    return cmd_on(args)


def main():
    ap = argparse.ArgumentParser(description="KDE Plasma 6 用 色覚補正ICCの生成・適用")
    sub = ap.add_subparsers(dest="cmd", required=True)

    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--output", action="append", help="対象の画面名(例: HDMI-A-1)。省略すると有効な全画面")
    common.add_argument("--dry-run", action="store_true", help="kscreen-doctor を実行せず、コマンドだけ表示")

    on = argparse.ArgumentParser(add_help=False, parents=[common])
    on.add_argument("--no-auto-chroma", action="store_true", help="彩度の自動補償を切る")
    on.add_argument("--chroma-bias", type=float, default=icc.AUTO_CHROMA_BIAS, help="自動補償の倍率(既定1.1)")
    on.add_argument("--base", help="使っている表示用ICC(行列/TRC型)を土台にする")

    p = sub.add_parser("on", parents=[on], help="補正を有効にする / 強度・彩度を変えて再適用")
    p.add_argument("--type", choices=TYPES)
    p.add_argument("--strength", type=float, help="0..1(既定 0.6)")
    p.add_argument("--sat", type=float, help="0.5..1.5(1が既定の彩度)")
    p.set_defaults(fn=cmd_on)

    p = sub.add_parser("adjust", parents=[on], help="強度・彩度を相対的に変えて再適用")
    p.add_argument("--strength-delta", type=float)
    p.add_argument("--sat-delta", type=float)
    p.set_defaults(fn=cmd_adjust)

    p = sub.add_parser("off", parents=[common], help="適用前のカラープロファイル設定に戻す")
    p.set_defaults(fn=cmd_off)

    p = sub.add_parser("status", help="今の状態を表示")
    p.set_defaults(fn=cmd_status)

    a = ap.parse_args()
    sys.exit(a.fn(a))


if __name__ == "__main__":
    main()
