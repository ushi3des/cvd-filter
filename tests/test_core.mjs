// SPDX-License-Identifier: GPL-2.0-or-later
// node tests/test_core.mjs  -- Python版(kde/cvd_icc.py)との一致、GLSL行列の並び、白の保存を確認
import {strengthCurve, AUTO_CHROMA_BIAS, buildMatrix, buildMatrixAuto, chromaCompensation, chromaOfLinear, compressGamut, decode, clipStats, glslSource, glslSnippet, applyM8, det3, mv, LUMA} from '../core/cvd-core.js';
import {execFileSync} from 'node:child_process';
const KDE_DIR = new URL('../kde', import.meta.url).pathname;   // Python版(cvd_icc.py)の場所

const cases = [
  {preset: 'identity'}, {preset: 'swap-rg'}, {preset: 'sat', sat: 0.8},
  {preset: 'deutan', strength: 0.8}, {preset: 'protan', strength: 1.0, sat: 0.9},
  {preset: 'tritan', mode: 'simulate', strength: 0.9},
];
let ok = true;
for (const c of cases) {
  const m = buildMatrix({...c, method: 'fidaner'});
  // Python側の同条件の行列を取得
  const py = `
import sys; sys.path.insert(0, ${JSON.stringify(KDE_DIR)})
import cvd_icc as p, json
print(json.dumps(p.build_matrix(${JSON.stringify(c.preset)}, ${c.strength ?? 1.0}, ${c.sat ?? 1.0}, ${JSON.stringify(c.mode ?? 'correct')})))`;
  const pm = JSON.parse(execFileSync('python3', ['-c', py]).toString());
  const diff = Math.max(...m.flat().map((x, i) => Math.abs(x - pm.flat()[i])));
  // GLSLのmat3(列優先)から行列を復元して一致を見る
  const src = glslSource(m);
  const nums = src.match(/mat3\(([^)]*)\)/)[1].split(',').map(Number);
  const g = [0,1,2].map(i => [0,1,2].map(j => nums[j*3+i]));
  const gdiff = Math.max(...m.flat().map((x, i) => Math.abs(x - g.flat()[i])));
  const white = applyM8([255,255,255], m).join(',');
  const gray = applyM8([128,128,128], m).join(',');
  const cs = clipStats(m);
  const pass = diff < 1e-9 && gdiff < 1e-6;
  ok = ok && pass;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${JSON.stringify(c)}  py差=${diff.toExponential(1)} glsl差=${gdiff.toExponential(1)} det=${det3(m).toFixed(4)} white=${white} gray128=${gray} clip=${cs.percent.toFixed(1)}%`);
}
// 新方式(axis)の性質: 白の保存・明度の保存・範囲外圧縮でグレーが動かない
for (const t of ['protan', 'deutan', 'tritan']) {
  const m = buildMatrix({preset: t, strength: 0.5});
  const rows = m.map(r => r.reduce((a, b) => a + b, 0));
  const y = s => LUMA.reduce((a, l, i) => a + l * mv(m, s)[i], 0) - LUMA.reduce((a, l, i) => a + l * s[i], 0);
  const lumaErr = Math.max(...[[1,0,0],[0,1,0],[0,0,1],[0.3,0.6,0.1]].map(s => Math.abs(y(s))));
  const grayOk = applyM8([128,128,128], m).join() === '128,128,128' && applyM8([255,255,255], m).join() === '255,255,255';
  const pass = rows.every(r => Math.abs(r - 1) < 1e-6) && lumaErr < 1e-9 && grayOk;
  ok = ok && pass;
  console.log(`${pass ? 'PASS' : 'FAIL'} axis ${t}: 行和=${rows.map(r => r.toFixed(6)).join(',')} 明度誤差=${lumaErr.toExponential(1)} グレー保存=${grayOk}`);
}
// 自動彩度補償: 平均彩度が保たれる・強度が上がるほど係数が増える・グレーと白は動かない・シミュレーションは補償しない
{
  let prevK = 0, monotone = true;
  for (const st of [0.2, 0.4, 0.6, 0.8]) {
    const base = buildMatrix({preset: 'deutan', strength: st});
    const k = chromaCompensation(base);
    if (k < prevK) monotone = false;
    prevK = k;
  }
  const m = buildMatrixAuto({preset: 'deutan', strength: 0.5, chromaBias: 1});
  const mBias = buildMatrixAuto({preset: 'deutan', strength: 0.5});
  const base = buildMatrix({preset: 'deutan', strength: 0.5});
  const k = chromaCompensation(base);
  // 独立な標本で平均彩度を比べる(許容±6%)
  let seed = 99; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const cols = Array.from({length: 600}, () => [rnd(), rnd(), rnd()].map(decode));
  const mean = f => cols.reduce((a, c) => a + chromaOfLinear(f(c)), 0) / cols.length;
  const before = mean(c => c);
  const after = mean(c => compressGamut(mv(m, c)).map(v => Math.min(1, Math.max(0, v))));
  const ratio = after / before;
  const sim = buildMatrixAuto({preset: 'deutan', mode: 'simulate', strength: 0.9});
  const simSame = sim.flat().every((x, i) => Math.abs(x - buildMatrix({preset: 'deutan', mode: 'simulate', strength: 0.9}).flat()[i]) < 1e-12);
  const grayOk = applyM8([128,128,128], m).join() === '128,128,128' && applyM8([255,255,255], m).join() === '255,255,255';
  const afterBias = mean(c => compressGamut(mv(mBias, c)).map(v => Math.min(1, Math.max(0, v))));
  const curveOk = strengthCurve(0.5) === 0.5 && Math.abs(strengthCurve(0.6) - 0.6) < 1e-12 && Math.abs(strengthCurve(1) - 0.8) < 1e-12
    && strengthCurve(0.8) > strengthCurve(0.7);
  const biasOk = afterBias > after && AUTO_CHROMA_BIAS === 1.1;
  ok = ok && curveOk && biasOk;
  console.log(`${curveOk ? 'PASS' : 'FAIL'} 強度カーブ: 0.5→${strengthCurve(0.5)} 0.6→${strengthCurve(0.6)} 0.8→${strengthCurve(0.8).toFixed(2)} 1.0→${strengthCurve(1).toFixed(2)}`);
  console.log(`${biasOk ? 'PASS' : 'FAIL'} 彩度バイアス ${AUTO_CHROMA_BIAS}: 平均彩度比 ${ratio.toFixed(3)} → ${(afterBias / before).toFixed(3)}`);
  const pass = monotone && k > 1.2 && k < 1.6 && Math.abs(ratio - 1) < 0.06 && simSame && grayOk;
  ok = ok && pass;
  console.log(`${pass ? 'PASS' : 'FAIL'} 彩度補償 deutan 0.5: k=${k.toFixed(2)} 平均彩度比=${ratio.toFixed(3)} 単調=${monotone} シミュレーション非補償=${simSame} グレー保存=${grayOk}`);
}
// Python版(ICC生成)と JS版の「軸移し替え + 彩度の自動補償」の一致(compress条件で比較)
{
  let worst = 0, n = 0;
  for (const t of ['protan', 'deutan', 'tritan']) for (const st of [0.2, 0.5, 0.6, 0.8, 0.999]) for (const sat of [1, 1.3]) {
    const py = `
import sys; sys.path.insert(0, ${JSON.stringify(KDE_DIR)})
import cvd_icc as p, json
print(json.dumps(p.build_matrix_auto(${JSON.stringify(t)}, ${st}, ${sat}, 'correct', 'axis', 1.1, 'compress')))`;
    const pm = JSON.parse(execFileSync('python3', ['-c', py]).toString());
    const jm = buildMatrixAuto({preset: t, strength: st, sat, method: 'axis'});
    worst = Math.max(worst, ...jm.flat().map((x, i) => Math.abs(x - pm.flat()[i])));
    n++;
  }
  const pass = worst < 1e-9;
  ok = ok && pass;
  console.log(`${pass ? 'PASS' : 'FAIL'} Python版==JS版 (軸移し替え+彩度の自動補償) ${n}件 最大差=${worst.toExponential(1)}`);
}
const sn = glslSnippet();
const snOk = sn.body.includes('cvd_t') && sn.declarations.includes('uniform float M22');
ok = ok && snOk;
console.log(`${snOk ? 'PASS' : 'FAIL'} glslSnippet に範囲外圧縮とuniformが含まれる`);
process.exit(ok ? 0 : 1);
