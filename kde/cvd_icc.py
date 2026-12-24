#!/usr/bin/env python3
"""
cvd_icc.py -- 色覚補正の ICC 出力プロファイルを生成するツール(KDE Plasma 用)。

SPDX-License-Identifier: GPL-2.0-or-later

線形sRGBに3x3の補正行列 M を掛けた結果を画面に出すため、コンポジタが「sRGB → XYZ → 出力プロファイル」と
変換する経路に M を入れる。出力プロファイルの原色行列を  P = A · M⁻¹ · A⁻¹ · P_real  にすれば M が入る。
  A      : sRGB(D50順応)の原色行列
  P_real : 元のディスプレイの原色行列(既定はsRGB。--base で行列/TRC型の既存ICCを指定可能)

KDE Plasma 6 (Wayland) の KWin は ICC プロファイルを全コンテンツに適用するので、色管理しないアプリにも効く。
GNOME と Cinnamon は適用しないため、そちらは別の方式(拡張・アプレット)を使う。

通常は cvd_kde.py から使う(プロファイルの生成と適用をまとめて行う)。単独でも使える:

  python3 cvd_icc.py gen --preset deutan --strength 0.6 -o deutan-60.icc   # 補正プロファイルを作る
  python3 cvd_icc.py gen --preset swap-rg -o swap-rg.icc                   # 動作確認用(R/G入れ替え)
  python3 cvd_icc.py pattern --preset deutan --strength 0.6                # pattern.png と expected.png
  python3 cvd_icc.py verify deutan-60.icc                                  # 行列を lcms2 と突き合わせる
  python3 cvd_icc.py howto                                                 # 適用手順

preset: identity / swap-rg / gray / sat / protan / deutan / tritan
  protan/deutan/tritan は --mode correct(補正) または simulate(シミュレーション)
  --strength 0..1(強度)、--sat k(彩度。自動補償ありの補正では 1 が既定の彩度)
  --method axis(明度を保つ軸移し替え。既定) / fidaner(従来方式)
注意: ICC は範囲外の色を「クリップ」する(GNOME/Cinnamon のシェーダー版は輝度を保って「圧縮」する)。
      シミュレーション 100% の行列は特異で、ICC の行列プロファイルでは表現できない。
"""
import argparse
import colorsys
import datetime
import hashlib
import math
import struct
import sys
import zlib

# ---------------------------------------------------------------- 3x3 行列
I3 = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]


def mm(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def mv(a, v):
    return [sum(a[i][k] * v[k] for k in range(3)) for i in range(3)]


def det3(m):
    return (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
            - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
            + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]))


def inv3(m):
    d = det3(m)
    if abs(d) < 1e-12:
        raise ValueError("行列が特異です(逆行列なし)")
    c = [[0.0] * 3 for _ in range(3)]
    for i in range(3):
        for j in range(3):
            r = [x for x in range(3) if x != i]
            s = [x for x in range(3) if x != j]
            minor = m[r[0]][s[0]] * m[r[1]][s[1]] - m[r[0]][s[1]] * m[r[1]][s[0]]
            c[j][i] = ((-1) ** (i + j)) * minor / d
    return c


def lerp_m(m, s):
    """単位行列と m の線形補間(強度 s)"""
    return [[(1 - s) * I3[i][j] + s * m[i][j] for j in range(3)] for i in range(3)]


def fmt_m(m):
    return "\n".join("  [" + ", ".join(f"{x:+.6f}" for x in row) + "]" for row in m)


# ---------------------------------------------------------------- sRGB
def dec(v):  # 0..1 -> 線形
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def enc(v):  # 線形 -> 0..1
    v = min(1.0, max(0.0, v))
    return v * 12.92 if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055


# sRGB(D50順応)の原色行列(列が R,G,B の XYZ)
A_SRGB = [[0.4360747, 0.3850649, 0.1430804],
          [0.2225045, 0.7168786, 0.0606169],
          [0.0139322, 0.0971045, 0.7141733]]
D50 = (0.9642, 1.0, 0.8249)
LUMA = (0.2126, 0.7152, 0.0722)

# ---------------------------------------------------------------- 色覚モデル
# Machado et al. 2009 の重症度1.0の行列(線形RGB)。中間強度は単位行列との線形補間で近似。
SIM = {
    "protan": [[0.152286, 1.052583, -0.204868],
               [0.114503, 0.786281, 0.099216],
               [-0.003882, -0.048116, 1.051998]],
    "deutan": [[0.367322, 0.860646, -0.227968],
               [0.280085, 0.672501, 0.047413],
               [-0.011820, 0.042940, 0.968881]],
    "tritan": [[1.255528, -0.076749, -0.178779],
               [-0.078411, 0.930809, 0.147602],
               [0.004733, 0.691367, 0.303900]],
}
# Daltonize(Fidaner方式)の誤差再配分行列。従来方式(--method fidaner)用。既定の axis 方式ではこれを使わない。
SHIFT = {
    "protan": [[0.0, 0.0, 0.0], [0.7, 1.0, 0.0], [0.7, 0.0, 1.0]],
    "deutan": [[0.0, 0.0, 0.0], [0.7, 1.0, 0.0], [0.7, 0.0, 1.0]],
    "tritan": [[1.0, 0.0, 0.7], [0.0, 1.0, 0.7], [0.0, 0.0, 0.0]],
}


def sat_matrix(k):
    """線形空間で輝度を保つ彩度変更: out = L + k (s - L)"""
    return [[(1 - k) * LUMA[j] + (k if i == j else 0.0) for j in range(3)] for i in range(3)]


# --- 補正方式 "axis"(既定): 輝度を変えずに、見えない差を見える色軸へ移し替える -----------
# cvd-core.js と同じ計算(JS版と数値が一致することを test-core.mjs で確認している)。
def dominant_left(E):
    et = [[E[i][j] for i in range(3)] for j in range(3)]
    eet = mm(E, et)
    v = [1.0, -0.4, 0.1]
    for _ in range(200):
        v = mv(eet, v)
        n = math.sqrt(sum(x * x for x in v))
        v = [x / n for x in v]
    big = max(range(3), key=lambda k: abs(v[k]))
    return v if v[big] >= 0 else [-x for x in v]


_A = LUMA[2] / (LUMA[0] + LUMA[1])
_N = math.hypot(LUMA[1], LUMA[0])
ZERO_LUMA_BY = [_A, _A, -1.0]
ZERO_LUMA_RG = [LUMA[1] / _N, -LUMA[0] / _N, 0.0]
# (移し替えの方向 u, 符号, 強度1.0のときの量 gMax)
AXIS = {
    "protan": (ZERO_LUMA_BY, +1.0, 1.2),
    "deutan": (ZERO_LUMA_BY, +1.0, 1.0),
    "tritan": (ZERO_LUMA_RG, -1.0, 1.2),
}


def strength_curve(s):
    """強度スライダー(0..1)から移し替え量へ。0.6までは線形、以降は傾き半分(100%で0.8)。"""
    return s if s <= 0.6 else 0.6 + (s - 0.6) * 0.5


def axis_matrix(kind, amount, gain=1.0):
    sim = SIM[kind]
    E = [[I3[i][j] - sim[i][j] for j in range(3)] for i in range(3)]
    e0 = dominant_left(E)
    row_e = [sum(e0[i] * E[i][j] for i in range(3)) for j in range(3)]
    u, sign, gmax = AXIS[kind]
    g = sign * gmax * amount * gain
    return [[I3[i][j] + g * u[i] * row_e[j] for j in range(3)] for i in range(3)]


def build_matrix(preset, strength, sat, mode, method="fidaner", gain=1.0):
    if preset == "identity":
        m = [r[:] for r in I3]
    elif preset == "swap-rg":
        m = [[0.0, 1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]]
    elif preset == "sat":
        m = [r[:] for r in I3]
    elif preset in SIM:
        sim = lerp_m(SIM[preset], strength)
        if mode == "simulate":
            m = sim
        elif method == "axis":
            m = axis_matrix(preset, strength_curve(strength), gain)
        else:  # correct (fidaner): M = I + C (I - Sim)
            err = [[I3[i][j] - sim[i][j] for j in range(3)] for i in range(3)]
            ce = mm(SHIFT[preset], err)
            m = [[I3[i][j] + ce[i][j] for j in range(3)] for i in range(3)]
    else:
        raise ValueError(f"未知のpreset: {preset}")
    if sat != 1.0:
        m = mm(sat_matrix(sat), m)
    return m


# --- 彩度の自動補償: 補正後の平均彩度(Lab C*)が元と同じになる、輝度を保つ彩度係数 k を求める -------
_XYZ_D65 = [[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750],
            [0.0193339, 0.1191920, 0.9503041]]
_WHITE_D65 = [0.95047, 1.0, 1.08883]
AUTO_CHROMA_BIAS = 1.1   # 実機評価: 「彩度を保つ」より1.1倍が最適


def _lab_f(t):
    return t ** (1.0 / 3.0) if t > 216 / 24389 else (24389 / 27 * t + 16) / 116


def chroma_of_linear(rgb):
    fx, fy, fz = [_lab_f(v / w) for v, w in zip(mv(_XYZ_D65, rgb), _WHITE_D65)]
    return math.hypot(500 * (fx - fy), 200 * (fy - fz))


def compress_gamut(rgb):
    """範囲外の色を、輝度を保ったまま無彩色側へ寄せる(GNOME/Cinnamonのシェーダーと同じ)。"""
    y = min(1.0, max(0.0, LUMA[0] * rgb[0] + LUMA[1] * rgb[1] + LUMA[2] * rgb[2]))
    t = 1.0
    for v in rgb:
        d = v - y
        if v > 1 and d > 1e-9:
            t = min(t, (1 - y) / d)
        elif v < 0 and d < -1e-9:
            t = min(t, (0 - y) / d)
    return [y + t * (v - y) for v in rgb]


_chroma_cache = {}


def _chroma_samples():
    if "s" not in _chroma_cache:
        M = 0xFFFFFFFF
        seed = 7

        def rnd():
            nonlocal seed
            seed = (seed + 0x6D2B79F5) & M
            t = ((seed ^ (seed >> 15)) * (1 | seed)) & M
            t = (((t + (((t ^ (t >> 7)) * (61 | t)) & M)) & M) ^ t)
            return ((t ^ (t >> 14)) & M) / 4294967296.0

        cols = [[dec(rnd()), dec(rnd()), dec(rnd())] for _ in range(400)]
        _chroma_cache["s"] = (cols, sum(chroma_of_linear(c) for c in cols) / len(cols))
    return _chroma_cache["s"]


def chroma_compensation(m, gamut="clip"):
    """gamut: 'clip'(ICCプロファイルで実際に起きる動作) か 'compress'(GNOME/Cinnamonのシェーダー)"""
    cols, mean = _chroma_samples()

    def mean_out(k):
        mk = mm(sat_matrix(k), m)
        a = 0.0
        for c in cols:
            o = mv(mk, c)
            if gamut == "compress":
                o = compress_gamut(o)
            a += chroma_of_linear([min(1.0, max(0.0, v)) for v in o])
        return a / len(cols)

    if mean_out(1.0) >= mean:
        return 1.0
    lo, hi = 1.0, 3.0
    for _ in range(14):
        mid = (lo + hi) / 2
        if mean_out(mid) < mean:
            lo = mid
        else:
            hi = mid
    return hi


def build_matrix_auto(preset, strength, sat, mode, method="axis", bias=AUTO_CHROMA_BIAS,
                      gamut="clip", gain=1.0):
    base = build_matrix(preset, strength, 1.0, mode, method, gain)
    if mode == "simulate":
        return mm(sat_matrix(sat), base) if sat != 1.0 else base
    k = chroma_compensation(base, gamut) * bias * sat
    return mm(sat_matrix(k), base) if abs(k - 1.0) > 1e-9 else base


def clip_stats(m, n=9):
    """sRGBキューブをサンプルして、Mを掛けた結果が[0,1]を外れる割合と最大はみ出しを返す"""
    lv = [dec(i / (n - 1)) for i in range(n)]
    out = total = 0
    worst = 0.0
    for r in lv:
        for g in lv:
            for b in lv:
                total += 1
                o = mv(m, [r, g, b])
                ex = max(max(0.0, -x, x - 1.0) for x in o)
                if ex > 1e-4:
                    out += 1
                    worst = max(worst, ex)
    return 100.0 * out / total, worst


def apply_m8(rgb8, m):
    lin = [dec(c / 255.0) for c in rgb8]
    o = mv(m, lin)
    return tuple(int(round(enc(x) * 255.0)) for x in o)


# ---------------------------------------------------------------- ICC 書き出し
def s15(x):
    return struct.pack(">i", int(round(x * 65536.0)))


def pad4(b):
    return b + b"\0" * ((-len(b)) % 4)


def xyz_tag(x, y, z):
    return b"XYZ \0\0\0\0" + s15(x) + s15(y) + s15(z)


def para_srgb():
    return (b"para\0\0\0\0" + struct.pack(">HH", 3, 0)
            + s15(2.4) + s15(1 / 1.055) + s15(0.055 / 1.055) + s15(1 / 12.92) + s15(0.04045))


def curv_srgb(n=1024):
    vals = [int(round(65535 * dec(i / (n - 1)))) for i in range(n)]
    return b"curv\0\0\0\0" + struct.pack(">I", n) + struct.pack(f">{n}H", *vals)


def mluc(text):
    s = text.encode("utf-16-be")
    return (b"mluc\0\0\0\0" + struct.pack(">II", 1, 12) + b"enUS"
            + struct.pack(">II", len(s), 28) + s)


def desc_v2(text):
    a = text.encode("ascii", "replace") + b"\0"
    return (b"desc\0\0\0\0" + struct.pack(">I", len(a)) + a
            + struct.pack(">II", 0, 0) + struct.pack(">HB", 0, 0) + b"\0" * 67)


def text_v2(text):
    return b"text\0\0\0\0" + text.encode("ascii", "replace") + b"\0"


# Bradford 順応行列(D65 -> D50)。多くの実装が行列プロファイルに chad タグを期待する。
CHAD = [1.0478112, 0.0228866, -0.0501270,
        0.0295424, 0.9904844, -0.0170491,
        -0.0092345, 0.0150436, 0.7521316]


def sf32_tag(values):
    return b"sf32\0\0\0\0" + b"".join(s15(v) for v in values)


def build_icc(p, trcs, version, desc, extra=None):
    """p: 3x3 原色行列(列がR,G,BのXYZ)  trcs: [r,g,b] のTRCタグ生バイト列"""
    if version == 4:
        tags = {"desc": mluc(desc), "cprt": mluc("Public domain (test profile)")}
    else:
        tags = {"desc": desc_v2(desc), "cprt": text_v2("Public domain (test profile)")}
    tags["wtpt"] = xyz_tag(*D50)
    tags["chad"] = sf32_tag(CHAD)
    tags["rXYZ"] = xyz_tag(p[0][0], p[1][0], p[2][0])
    tags["gXYZ"] = xyz_tag(p[0][1], p[1][1], p[2][1])
    tags["bXYZ"] = xyz_tag(p[0][2], p[1][2], p[2][2])
    tags["rTRC"], tags["gTRC"], tags["bTRC"] = trcs
    if extra:
        tags.update(extra)

    n = len(tags)
    table_end = 128 + 4 + 12 * n
    blobs = {}  # 同一内容は共有
    body = b""
    entries = []
    for sig, data in tags.items():
        if data not in blobs:
            off = table_end + len(body)
            blobs[data] = (off, len(data))
            body += pad4(data)
        off, size = blobs[data]
        entries.append((sig, off, size))
    table = struct.pack(">I", n) + b"".join(struct.pack(">4sII", s.encode(), o, z) for s, o, z in entries)

    hdr = bytearray(128)
    struct.pack_into(">I", hdr, 0, table_end + len(body))
    hdr[8] = 4 if version == 4 else 2
    hdr[9] = 0x30 if version == 4 else 0x40
    hdr[12:16] = b"mntr"
    hdr[16:20] = b"RGB "
    hdr[20:24] = b"XYZ "
    now = datetime.datetime.now(datetime.timezone.utc)
    struct.pack_into(">6H", hdr, 24, now.year, now.month, now.day, now.hour, now.minute, now.second)
    hdr[36:40] = b"acsp"
    struct.pack_into(">iii", hdr, 68, *[int(round(v * 65536)) for v in D50])
    data = bytes(hdr) + table + body
    if version == 4:  # プロファイルID(MD5。ID欄は0のまま計算)
        md5 = hashlib.md5(data).digest()
        data = data[:84] + md5 + data[100:]
    return data


def parse_icc(data):
    n = struct.unpack(">I", data[128:132])[0]
    tags = {}
    for i in range(n):
        sig, off, size = struct.unpack(">4sII", data[132 + 12 * i:144 + 12 * i])
        tags[sig.decode("latin1")] = data[off:off + size]
    return tags


def read_xyz(blob):
    return [v / 65536.0 for v in struct.unpack(">iii", blob[8:20])]


def colorants(tags):
    r, g, b = read_xyz(tags["rXYZ"]), read_xyz(tags["gXYZ"]), read_xyz(tags["bXYZ"])
    return [[r[i], g[i], b[i]] for i in range(3)]


# ---------------------------------------------------------------- テストチャート
def chart_patches():
    """(行名, [rgb8,...]) のリスト。各行は等幅スウォッチ。"""
    rows = []
    rows.append(("primaries", [(255, 0, 0), (0, 255, 0), (0, 0, 255), (0, 255, 255),
                               (255, 0, 255), (255, 255, 0), (255, 255, 255), (255, 128, 0)]))
    rows.append(("grays", [(v, v, v) for v in list(range(0, 256, 16)) + [255]]))
    hue = []
    for i in range(24):
        r, g, b = colorsys.hsv_to_rgb(i / 24.0, 0.8, 0.8)
        hue.append((int(r * 255), int(g * 255), int(b * 255)))
    rows.append(("hue sweep", hue))
    rows.append(("red saturation", [tuple(int(round(255 * (1 - s) + c * s)) for c in (220, 40, 40))
                                    for s in [i / 11 for i in range(12)]]))
    rows.append(("green saturation", [tuple(int(round(255 * (1 - s) + c * s)) for c in (40, 180, 60))
                                      for s in [i / 11 for i in range(12)]]))
    # 赤緑混同線上の代表色(オリーブ/茶/オレンジ/緑/赤)
    rows.append(("confusion", [(128, 128, 0), (150, 90, 30), (200, 120, 0), (110, 150, 40),
                               (190, 60, 50), (90, 140, 90), (160, 110, 80), (120, 120, 60)]))
    return rows


def write_png(path, rows_rgb, width_per_patch=60, height_per_row=110):
    h = height_per_row * len(rows_rgb)
    w = max(len(r) for r in rows_rgb) * width_per_patch
    raw = bytearray()
    for row in rows_rgb:
        line = bytearray()
        pw = w // len(row)
        for px in row:
            line += bytes(px) * pw
        line += bytes(px) * (w - pw * len(row))  # 余白は最後の色
        for _ in range(height_per_row):
            raw += b"\0" + line

    def chunk(t, d):
        c = struct.pack(">I", len(d)) + t + d
        return c + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

    png = (b"\x89PNG\r\n\x1a\n"
           + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
           + chunk(b"sRGB", b"\0")
           + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
           + chunk(b"IEND", b""))
    with open(path, "wb") as f:
        f.write(png)


# ---------------------------------------------------------------- サブコマンド
def matrix_from_args(a):
    """gen / pattern 共通。補正(axis)では彩度の自動補償を、ICCで実際に起きるクリップ前提で掛ける。"""
    if a.preset in SIM and a.mode == "correct" and a.method == "axis" and not a.no_auto_chroma:
        return build_matrix_auto(a.preset, a.strength, a.sat, a.mode, a.method, a.chroma_bias, "clip")
    return build_matrix(a.preset, a.strength, a.sat, a.mode, a.method)


def cmd_gen(a):
    m = matrix_from_args(a)
    d = det3(m)
    pct, worst = clip_stats(m)
    sums = [sum(r) for r in m]
    print("補正行列 M(線形sRGB):")
    print(fmt_m(m))
    print(f"det(M) = {d:+.6f}   行和 = {', '.join(f'{s:.6f}' for s in sums)}")
    if abs(d) < 1e-3 and not a.force:
        print("エラー: 行列がほぼ特異です。行列プロファイルでは表現できません。"
              " --strength を下げるか、--force で続行してください。", file=sys.stderr)
        return 2
    if max(abs(s - 1.0) for s in sums) > 1e-3:
        print("警告: 白が保存されません(行和が1でない)。グレーに色が付きます。")
    print(f"クリップ: sRGBキューブの {pct:.1f}% の色が範囲外になります(最大はみ出し {worst:.3f})")

    a_inv = inv3(A_SRGB)
    if a.base:
        with open(a.base, "rb") as f:
            btags = parse_icc(f.read())
        need = ["rXYZ", "gXYZ", "bXYZ", "rTRC", "gTRC", "bTRC"]
        miss = [t for t in need if t not in btags]
        if miss:
            print(f"エラー: --base は行列/TRC型のプロファイルが必要です(不足: {miss})", file=sys.stderr)
            return 2
        p_real = colorants(btags)
        trcs = [btags["rTRC"], btags["gTRC"], btags["bTRC"]]
        extra = {"vcgt": btags["vcgt"]} if "vcgt" in btags else None
        print("ベース: " + a.base + (" (vcgtを引き継ぎ)" if extra else ""))
    else:
        p_real = A_SRGB
        trc = para_srgb() if a.icc_version == 4 else curv_srgb()
        trcs = [trc, trc, trc]
        extra = None

    p = mm(mm(mm(A_SRGB, inv3(m)), a_inv), p_real)
    name = f"CVD {a.preset} {a.mode} {a.method} s={a.strength} sat={a.sat}"
    data = build_icc(p, trcs, a.icc_version, name, extra)
    with open(a.output, "wb") as f:
        f.write(data)
    print(f"書き出し: {a.output} ({len(data)} bytes, ICC v{a.icc_version})")
    print("主要色の期待表示(元 -> 補正後):")
    for rgb in [(255, 0, 0), (0, 255, 0), (0, 0, 255), (255, 255, 0), (128, 128, 128)]:
        print(f"  {rgb} -> {apply_m8(rgb, m)}")
    return 0


def cmd_pattern(a):
    m = matrix_from_args(a)
    rows = chart_patches()
    write_png("pattern.png", [r[1] for r in rows])
    write_png("expected.png", [[apply_m8(c, m) for c in r[1]] for r in rows])
    print("pattern.png  : 元のテストチャート(プロファイル適用中の画面で開く)")
    print("expected.png : 期待される見た目(プロファイルを外した画面で開く)")
    print("行の構成(上から): " + " / ".join(r[0] for r in rows))
    print("判定: 適用中にpattern.pngを見た色 ≒ 解除中にexpected.pngを見た色 なら、行列が全体に効いています。")
    return 0


def cmd_verify(a):
    with open(a.profile, "rb") as f:
        data = f.read()
    tags = parse_icc(data)
    p = colorants(tags)
    m_eff = mm(inv3(p), A_SRGB)
    print("プロファイルから逆算した実効行列(sRGBベース前提):")
    print(fmt_m(m_eff))
    print(f"det = {det3(m_eff):+.6f}   行和 = {', '.join(f'{sum(r):.6f}' for r in m_eff)}")
    try:
        from PIL import Image, ImageCms
    except ImportError:
        print("Pillow が無いので lcms2 との突き合わせはスキップします(pip install pillow)。")
        return 0
    rows = chart_patches()
    patches = [c for r in rows for c in r[1]]
    img = Image.new("RGB", (len(patches), 1))
    for i, c in enumerate(patches):
        img.putpixel((i, 0), c)
    srgb = ImageCms.createProfile("sRGB")
    prof = ImageCms.ImageCmsProfile(a.profile)
    intent = getattr(getattr(ImageCms, "Intent", ImageCms), "RELATIVE_COLORIMETRIC",
                     getattr(ImageCms, "INTENT_RELATIVE_COLORIMETRIC", 1))
    tr = ImageCms.buildTransform(srgb, prof, "RGB", "RGB", renderingIntent=intent)
    res = ImageCms.applyTransform(img, tr)
    out = [res.getpixel((i, 0)) for i in range(len(patches))]
    worst = 0
    for src, got in zip(patches, out):
        exp = apply_m8(src, m_eff)
        worst = max(worst, max(abs(g - e) for g, e in zip(got, exp)))
    ok = worst <= 2
    print(f"lcms2 と実効行列の最大差: {worst} (8bit)  -> {'PASS' if ok else 'FAIL'}")
    return 0 if ok else 1


HOWTO = """\
■ KDE Plasma 6 (Wayland セッション。echo $XDG_SESSION_TYPE が wayland であること)
  通常は cvd_kde.py を使います(下の手順を自動で行い、適用後に読み戻して確認します)。
    python3 cvd_kde.py on --type deutan --strength 0.6
    python3 cvd_kde.py off
  手で行う場合:
    kscreen-doctor -o                                         # 画面の名前(例: HDMI-A-1)を確認
    kscreen-doctor output.HDMI-A-1.iccprofile."$PWD/deutan-60.icc" output.HDMI-A-1.colorProfileSource.ICC
    kscreen-doctor output.HDMI-A-1.colorProfileSource.sRGB    # 解除(元が EDID なら EDID)
  ※ iccprofile.<パス> だけではプロファイルは有効になりません。colorProfileSource.ICC も必要です。
  GUI: システム設定 → ディスプレイとモニター → 対象の画面 → カラープロファイル → ICCプロファイル

■ 動作確認のしかた(最初の1回)
  python3 cvd_icc.py gen --preset swap-rg -o swap-rg.icc     # 画面全体の赤と緑が入れ替わる
  python3 cvd_icc.py gen --preset identity -o identity.icc   # 何も変わらない(対照)
  適用して、壁紙・パネル・色管理しないアプリの赤と緑が入れ替われば、この方式が効く環境です。
  効かない環境(GNOME・Cinnamon など)では、拡張・アプレット方式を使ってください。

■ GNOME / Cinnamon
  ICC プロファイルは色管理しないアプリには適用されません(GNOME 51 と Cinnamon Wayland で確認)。
  拡張機能(GNOME Shell)とアプレット(Cinnamon)を使ってください。
"""


def cmd_howto(a):
    print(HOWTO)
    return 0


def main():
    ap = argparse.ArgumentParser(description="色覚補正の ICC 出力プロファイルを生成するツール")
    sub = ap.add_subparsers(dest="cmd", required=True)

    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--preset", default="identity",
                        choices=["identity", "swap-rg", "sat", "protan", "deutan", "tritan"])
    common.add_argument("--mode", default="correct", choices=["correct", "simulate"])
    common.add_argument("--strength", type=float, default=1.0, help="0..1")
    common.add_argument("--sat", type=float, default=1.0,
                        help="彩度係数。自動補償あり(axis補正)では1が既定の彩度、なしでは1が変化なし")
    common.add_argument("--method", default="axis", choices=["axis", "fidaner"],
                        help="補正方式。axis=明度を保つ軸移し替え(既定)、fidaner=従来方式")
    common.add_argument("--no-auto-chroma", action="store_true", help="彩度の自動補償を切る")
    common.add_argument("--chroma-bias", type=float, default=AUTO_CHROMA_BIAS,
                        help="自動補償の倍率(既定1.1)")

    g = sub.add_parser("gen", parents=[common], help="ICCプロファイルを生成")
    g.add_argument("-o", "--output", default="cvd.icc")
    g.add_argument("--base", help="既存の行列/TRC型ICC(キャリブレーション済み)を土台にする")
    g.add_argument("--icc-version", type=int, choices=[2, 4], default=2,
                   help="既定は v2(KWinやcolordで最も広く通る)")
    g.add_argument("--force", action="store_true", help="特異に近い行列でも続行")
    g.set_defaults(fn=cmd_gen)

    p = sub.add_parser("pattern", parents=[common], help="テストチャートを生成")
    p.set_defaults(fn=cmd_pattern)

    v = sub.add_parser("verify", help="生成したプロファイルをlcms2で検証")
    v.add_argument("profile")
    v.set_defaults(fn=cmd_verify)

    h = sub.add_parser("howto", help="各環境での適用手順")
    h.set_defaults(fn=cmd_howto)

    a = ap.parse_args()
    sys.exit(a.fn(a))


if __name__ == "__main__":
    main()
