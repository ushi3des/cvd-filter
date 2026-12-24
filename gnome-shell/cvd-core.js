// cvd-core.js -- 色覚補正の共通コア(依存なし、ESM)
// SPDX-License-Identifier: GPL-2.0-or-later
//
// GNOME Shell拡張とCinnamonアプレットの両方から使うための、行列とGLSLの生成だけを担当する。
// 描画フック(Clutter.ShaderEffectの取り付け)は各バックエンド側の責務。
//
// 設計方針:
//  - 補正は「線形sRGBに3x3行列 M を掛ける」1本に統一する(DEごとの彩度の違いをなくす)
//  - 彩度は輝度を保つ3x3行列 Sat(k) として M に合成する
//  - シェーダーは sRGB の線形化 → M → sRGBへ戻す、の順に処理する
//  - Cinnamon(従来のimports方式)用の複製 CvdCore.js は tools/sync_core.py で生成する(export を外すだけ)

export const I3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
export const LUMA = [0.2126, 0.7152, 0.0722];

export function mm(a, b) {
    const r = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++)
            for (let k = 0; k < 3; k++)
                r[i][j] += a[i][k] * b[k][j];
    return r;
}

export function mv(a, v) {
    return [0, 1, 2].map(i => a[i][0] * v[0] + a[i][1] * v[1] + a[i][2] * v[2]);
}

export function det3(m) {
    return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
        - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
        + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
}

export function lerpM(m, s) {
    return m.map((row, i) => row.map((x, j) => (1 - s) * I3[i][j] + s * x));
}

// Machado et al. 2009 の重症度1.0(線形RGB)。中間強度は単位行列との線形補間で近似。
export const SIM = {
    protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
    tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
};

// Daltonize(Fidaner方式)の誤差再配分。従来方式(method: 'fidaner')用。既定の 'axis' 方式では使わない。
export const SHIFT = {
    protan: [[0, 0, 0], [0.7, 1, 0], [0.7, 0, 1]],
    deutan: [[0, 0, 0], [0.7, 1, 0], [0.7, 0, 1]],
    tritan: [[1, 0, 0.7], [0, 1, 0.7], [0, 0, 0]],
};

// --- 補正方式 "axis"(既定): 輝度を変えずに、見えない差を見える色軸へ移し替える -----------
// 誤差行列 E = I - Sim の主方向 e0 を求め、t = e0ᵀ·E·s(見えていない赤-緑などの差)を
// 輝度ゼロの方向 u(1型/2型は青-黄、3型は赤-緑)へ足す:  M = I + g · sign · u · (e0ᵀ·E)
// u の輝度が0なので明度は変わらず、色が暗く潰れにくい。方式の選定は、色覚モデル上で混同される色の組の解消率による数値評価(docs/DESIGN.md)。
function dominantLeft(E) {
    const t = E[0].map((_, j) => E.map(r => r[j]));
    const eet = mm(E, t);
    let v = [1, -0.4, 0.1];
    for (let k = 0; k < 200; k++) {
        v = mv(eet, v);
        const n = Math.hypot(...v);
        v = v.map(x => x / n);
    }
    const big = v.reduce((b, x, k) => (Math.abs(x) > Math.abs(v[b]) ? k : b), 0);
    return v[big] < 0 ? v.map(x => -x) : v;
}
const zeroLumaBY = (() => {
    const a = LUMA[2] / (LUMA[0] + LUMA[1]);
    return [a, a, -1];
})();
const zeroLumaRG = (() => {
    const n = Math.hypot(LUMA[1], LUMA[0]);
    return [LUMA[1] / n, -LUMA[0] / n, 0];
})();
// gMax: 強度スライダー 1.0 のときの移し替え量。0.5 付近が標準的な強さ。
export const AXIS = {
    protan: {u: zeroLumaBY, sign: +1, gMax: 1.2},
    deutan: {u: zeroLumaBY, sign: +1, gMax: 1.0},
    tritan: {u: zeroLumaRG, sign: -1, gMax: 1.2},
};

// 強度スライダー(0..1)から移し替え量への変換。実機評価:
//  - 60% 付近までは従来の線形でちょうど良い
//  - 従来の線形だと 80% を超えたあたりから階調が潰れ始める
// そこで 0.6 までは線形、それ以降は傾きを半分にして、スライダー100%を移し替え量0.8(潰れ始め)で止める。
export function strengthCurve(s) {
    return s <= 0.6 ? s : 0.6 + (s - 0.6) * 0.5;
}

export function axisMatrix(type, amount, gain = 1) {
    const sim = SIM[type];
    const E = I3.map((row, i) => row.map((x, j) => x - sim[i][j]));
    const e0 = dominantLeft(E);
    const rowE = [0, 1, 2].map(j => e0[0] * E[0][j] + e0[1] * E[1][j] + e0[2] * E[2][j]);
    const {u, sign, gMax} = AXIS[type];
    const g = sign * gMax * amount * gain;
    return I3.map((row, i) => row.map((x, j) => x + g * u[i] * rowE[j]));
}

// 線形空間で輝度を保つ彩度変更: out = L + k (s - L)
export function satMatrix(k) {
    return [0, 1, 2].map(i => [0, 1, 2].map(j => (1 - k) * LUMA[j] + (i === j ? k : 0)));
}

// preset: identity | swap-rg | gray | sat | protan | deutan | tritan
// mode:   correct | simulate (protan/deutan/tritan のみ)
// method: 'axis'(既定、輝度保存) | 'fidaner'(従来の誤差再配分)
export function buildMatrix({preset = 'identity', mode = 'correct', strength = 1, sat = 1, gain = 1, method = 'axis'} = {}) {
    let m;
    if (preset === 'identity' || preset === 'sat') {
        m = I3.map(r => r.slice());
    } else if (preset === 'swap-rg') {
        m = [[0, 1, 0], [1, 0, 0], [0, 0, 1]];
    } else if (preset === 'gray') {
        // 診断用: 線形光での輝度グレースケール。sRGB入力なら 赤→127 緑→220 青→76 になる
        m = satMatrix(0);
    } else if (SIM[preset]) {
        const sim = lerpM(SIM[preset], strength);
        if (mode === 'simulate') {
            m = sim;
        } else if (method === 'axis') {
            m = axisMatrix(preset, strengthCurve(strength), gain);
        } else {
            const err = I3.map((row, i) => row.map((x, j) => x - sim[i][j]));
            const ce = mm(SHIFT[preset], err).map(r => r.map(x => x * gain));
            m = I3.map((row, i) => row.map((x, j) => x + ce[i][j]));
        }
    } else {
        throw new Error(`unknown preset: ${preset}`);
    }
    return sat !== 1 ? mm(satMatrix(sat), m) : m;
}

// --- sRGB(8bit/0..1) と評価用ユーティリティ -------------------------------
export const decode = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const encode = v => {
    v = Math.min(1, Math.max(0, v));
    return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
};

export function applyM8(rgb8, m, {compress = true} = {}) {
    let o = mv(m, rgb8.map(c => decode(c / 255)));
    if (compress)
        o = compressGamut(o);
    return o.map(x => Math.round(encode(x) * 255));
}

// 範囲外になった色を、輝度を保ったまま無彩色側へ寄せて [0,1] に収める(クリップの代わり)。
// 線形RGBを受け取り、GLSL側(glslSnippet の compress)と同じ計算をする。
export function compressGamut(rgb) {
    const y = Math.min(1, Math.max(0, LUMA[0] * rgb[0] + LUMA[1] * rgb[1] + LUMA[2] * rgb[2]));
    let t = 1;
    for (const v of rgb) {
        const d = v - y;
        if (v > 1 && d > 1e-9) t = Math.min(t, (1 - y) / d);
        else if (v < 0 && d < -1e-9) t = Math.min(t, (0 - y) / d);
    }
    return rgb.map(v => y + t * (v - y));
}

// --- 彩度の自動補償 -----------------------------------------------------------------
// 補正(特に範囲外の圧縮)で色全体が淡くなるので、補正後の平均彩度(Lab C*)が元と同じになるよう
// 輝度を保つ彩度係数 k を二分探索で求める。必要な k は補正の強さで変わる
// (deutan: 強度0.3→約1.18、0.5→約1.39、0.7→約1.72)ため、スライダーを動かすたびに再計算する。
const XYZ_D65 = [[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]];
const WHITE_D65 = [0.95047, 1, 1.08883];
const labF = t => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);

export function chromaOfLinear(rgb) {
    const [fx, fy, fz] = mv(XYZ_D65, rgb).map((v, i) => labF(v / WHITE_D65[i]));
    return Math.hypot(500 * (fx - fy), 200 * (fy - fz));
}

let _chromaSamples = null;
function chromaSamples() {
    if (!_chromaSamples) {
        let seed = 7;  // 決定論的な乱数(同じ結果になる)
        const rnd = () => {
            seed = (seed + 0x6D2B79F5) | 0;
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const cols = Array.from({length: 400}, () => [rnd(), rnd(), rnd()].map(decode));
        _chromaSamples = {cols, mean: cols.reduce((a, c) => a + chromaOfLinear(c), 0) / cols.length};
    }
    return _chromaSamples;
}

// 実機評価: 「平均彩度を保つ」位置より 1.1 倍(スライダー60%相当)が最適だったので既定値に取り込む。
export const AUTO_CHROMA_BIAS = 1.1;

const _kCache = new Map();
export function chromaCompensation(m, {key = null} = {}) {
    if (key && _kCache.has(key))
        return _kCache.get(key);
    const {cols, mean} = chromaSamples();
    const meanOut = k => {
        const mk = mm(satMatrix(k), m);
        let a = 0;
        for (const c of cols) {
            const o = compressGamut(mv(mk, c)).map(v => Math.min(1, Math.max(0, v)));
            a += chromaOfLinear(o);
        }
        return a / cols.length;
    };
    let k;
    if (meanOut(1) >= mean) {
        k = 1;
    } else {
        let lo = 1, hi = 3;
        for (let i = 0; i < 14; i++) {
            const mid = (lo + hi) / 2;
            if (meanOut(mid) < mean) lo = mid; else hi = mid;
        }
        k = hi;
    }
    if (key) _kCache.set(key, k);
    return k;
}

// 補正行列に自動の彩度補償を掛ける。opts.sat は補償後の相対値(1で既定の彩度 = 保つ × AUTO_CHROMA_BIAS)。
// シミュレーションでは補償しない。
// ?? を使わない既定値(古い JavaScript エンジンでも構文エラーにならないように)
const dflt = (v, d) => (v === undefined || v === null ? d : v);

export function buildMatrixAuto(opts = {}) {
    const {sat = 1, chromaBias = AUTO_CHROMA_BIAS, ...rest} = opts;
    const base = buildMatrix({...rest, sat: 1});
    if (dflt(opts.mode, 'correct') === 'simulate')
        return sat !== 1 ? mm(satMatrix(sat), base) : base;
    const strength = dflt(opts.strength, 1);
    const key = `${opts.preset}|${dflt(opts.method, 'axis')}|${dflt(opts.gain, 1).toFixed(2)}|${strength.toFixed(2)}`;
    const k = chromaCompensation(base, {key}) * chromaBias * sat;
    return Math.abs(k - 1) > 1e-9 ? mm(satMatrix(k), base) : base;
}

// sRGBキューブの何%が範囲外に出るか(クリップ量の目安)
export function clipStats(m, n = 9) {
    const lv = Array.from({length: n}, (_, i) => decode(i / (n - 1)));
    let out = 0, total = 0, worst = 0;
    for (const r of lv) for (const g of lv) for (const b of lv) {
        total++;
        const o = mv(m, [r, g, b]);
        const ex = Math.max(...o.map(x => Math.max(0, -x, x - 1)));
        if (ex > 1e-4) { out++; worst = Math.max(worst, ex); }
    }
    return {percent: 100 * out / total, worst};
}

// --- GLSL 生成 --------------------------------------------------------------
// 返すのは fragment shader の全文。`tex` はバックエンドが 0 を設定する前提(Clutter.ShaderEffect)。
// GLSL ES 1.00 / GLSL 1.20 で通る書き方(bvec3のmixを使わない)にしている。
// linear=false にすると、ガンマ空間のまま行列を掛ける(既存拡張との比較用)。
// 範囲外の色を、輝度を保ったまま無彩色側へ寄せて [0,1] に収める(compressGamut と同じ計算)
const GLSL_COMPRESS = `
    float cvd_y = clamp(dot(rgb, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    vec3 cvd_d = rgb - vec3(cvd_y);
    float cvd_t = 1.0;
    if (rgb.r > 1.0 && cvd_d.r > 1e-6) cvd_t = min(cvd_t, (1.0 - cvd_y) / cvd_d.r);
    if (rgb.g > 1.0 && cvd_d.g > 1e-6) cvd_t = min(cvd_t, (1.0 - cvd_y) / cvd_d.g);
    if (rgb.b > 1.0 && cvd_d.b > 1e-6) cvd_t = min(cvd_t, (1.0 - cvd_y) / cvd_d.b);
    if (rgb.r < 0.0 && cvd_d.r < -1e-6) cvd_t = min(cvd_t, -cvd_y / cvd_d.r);
    if (rgb.g < 0.0 && cvd_d.g < -1e-6) cvd_t = min(cvd_t, -cvd_y / cvd_d.g);
    if (rgb.b < 0.0 && cvd_d.b < -1e-6) cvd_t = min(cvd_t, -cvd_y / cvd_d.b);
    rgb = vec3(cvd_y) + cvd_t * cvd_d;`;

export function glslSource(m, {linear = true, compress = true} = {}) {
    const f = x => {
        const s = x.toFixed(7);
        return s.includes('.') ? s : `${s}.0`;
    };
    // GLSLのmat3は列優先: 行列Mの列を順に並べる
    const cols = [0, 1, 2].flatMap(j => [0, 1, 2].map(i => f(m[i][j]))).join(', ');
    const conv = linear
        ? `
vec3 cvd_to_linear(vec3 c) {
    c = clamp(c, 0.0, 1.0);
    vec3 lo = vec3(lessThanEqual(c, vec3(0.04045)));
    return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lo);
}
vec3 cvd_to_srgb(vec3 c) {
    c = clamp(c, 0.0, 1.0);
    vec3 lo = vec3(lessThanEqual(c, vec3(0.0031308)));
    return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, lo);
}`
        : `
vec3 cvd_to_linear(vec3 c) { return c; }
vec3 cvd_to_srgb(vec3 c) { return clamp(c, 0.0, 1.0); }`;
    return `uniform sampler2D tex;
const mat3 CVD_M = mat3(${cols});
${conv}
void main() {
    vec4 c = texture2D(tex, cogl_tex_coord_in[0].xy);
    float a = c.a;
    vec3 rgb = a > 0.0 ? c.rgb / a : c.rgb;
    rgb = CVD_M * cvd_to_linear(rgb);${compress ? GLSL_COMPRESS : ''}
    rgb = cvd_to_srgb(rgb);
    cogl_color_out = vec4(rgb * a, a);
}
`;
}

// --- GNOME 51 以降向け: Cogl.Snippet 用の宣言と本体 -------------------------------
// GNOME 51 では Clutter.ShaderEffect の set_shader_source() が無くなり、
// vfunc_get_static_snippet() で Cogl.Snippet(FRAGMENT, declarations, null) + set_replace(body) を返す。
// 本体には main() を付けない。行列は 9 個の float uniform(M00..M22、行,列)で渡すので、
// 強度・彩度を変えてもシェーダーを作り直さずに済む。
export const MATRIX_UNIFORMS = ['M00', 'M01', 'M02', 'M10', 'M11', 'M12', 'M20', 'M21', 'M22'];

export function glslSnippet({linear = true, compress = true} = {}) {
    const conv = linear
        ? `
            vec3 cvd_to_linear(vec3 c) {
                c = clamp(c, 0.0, 1.0);
                vec3 lo = vec3(lessThanEqual(c, vec3(0.04045)));
                return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lo);
            }
            vec3 cvd_to_srgb(vec3 c) {
                c = clamp(c, 0.0, 1.0);
                vec3 lo = vec3(lessThanEqual(c, vec3(0.0031308)));
                return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, lo);
            }`
        : `
            vec3 cvd_to_linear(vec3 c) { return c; }
            vec3 cvd_to_srgb(vec3 c) { return clamp(c, 0.0, 1.0); }`;
    const declarations = `
            uniform sampler2D tex;
            ${MATRIX_UNIFORMS.map(n => `uniform float ${n};`).join('\n            ')}
${conv}
        `;
    const body = `
            vec4 c = texture2D(tex, cogl_tex_coord_in[0].st);
            // mat3 is column-major: columns of M, written as M<row><col>
            mat3 cvd_m = mat3(M00, M10, M20, M01, M11, M21, M02, M12, M22);
            float a = c.a;
            vec3 rgb = a > 0.0 ? c.rgb / a : c.rgb;
            rgb = cvd_m * cvd_to_linear(rgb);${compress ? GLSL_COMPRESS : ''}
            rgb = cvd_to_srgb(rgb);
            cogl_color_out = vec4(rgb * a, a);
        `;
    return {declarations, body};
}

// uniform 名 -> 値。GJS は整数値のJS数を GValue(int) にしてしまい、float uniform に反映されない
// (既存拡張が強度の 0 と 1 を避けている理由と同じ)。そのため整数値はごくわずかにずらす。
export function matrixUniforms(m) {
    const out = {};
    for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
            const x = m[i][j];
            out[`M${i}${j}`] = Number.isInteger(x) ? x + 1e-6 : x;
        }
    }
    return out;
}

// Cinnamon(Clutter.ShaderEffect.set_shader_source)向け: main() 付きの完全なフラグメントシェーダー。
// 行列は glslSnippet と同じ 9 個の float uniform(M00..M22)で渡す。
export function glslFullSource({linear = true, compress = true} = {}) {
    const {declarations, body} = glslSnippet({linear, compress});
    return `${declarations}\nvoid main() {\n${body}\n}\n`;
}
