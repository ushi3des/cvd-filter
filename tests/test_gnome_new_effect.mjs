// SPDX-License-Identifier: GPL-2.0-or-later
// node tests/test_gnome_new_effect.mjs
// 新規 GNOME 拡張のシェーダーエフェクトが、GNOME 45-50(set_shader_source)と 51(Cogl.Snippet)の両方で動くか。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as core from '../core/cvd-core.js';
import { loadExtension, makeStubs } from './gnome_new_harness.mjs';

let fails = 0;
const check = (ok, msg) => { console.log(`  ${ok ? 'PASS' : 'FAIL'}: ${msg}`); if (!ok) fails++; };
const hasGlslang = !spawnSync('glslangValidator', ['--version']).error;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cvd-gn-effect-'));
const prelude = '#version 120\nvarying vec4 cogl_tex_coord_in[1];\nvec4 cogl_color_out;\n';
const validate = (name, src) => { const f = path.join(tmp, name + '.frag'); fs.writeFileSync(f, prelude + src); const r = spawnSync('glslangValidator', ['-S', 'frag', f], { encoding: 'utf8' }); check(r.status === 0, `GLSL 1.20 の文法: ${name}`); if (r.status !== 0) console.log(r.stdout); };

for (const api of ['legacy', 'snippet']) {
  console.log(`\n=== ${api === 'legacy' ? 'GNOME 45-50(set_shader_source)' : 'GNOME 51(Cogl.Snippet)'} ===`);
  const { stubs } = makeStubs({ api });
  const h = await loadExtension(stubs);
  let mod; try { mod = await h.load('effect.js'); check(true, '親に無い vfunc を定義せずに、クラスを登録できる'); } catch (e) { check(false, 'クラス登録: ' + e.message); continue; }
  check(mod.shaderApi.startsWith(api === 'legacy' ? 'set_shader_source' : 'Cogl.Snippet'), `使うAPIの判定: ${mod.shaderApi}`);

  const e = new mod.CvdShaderEffect();
  check(['M00', 'M11', 'M22'].every((k) => Math.abs(e._uniforms[k] - 1) < 1e-5) && ['M01', 'M02', 'M10', 'M12', 'M20', 'M21'].every((k) => Math.abs(e._uniforms[k]) < 1e-5), '生成直後は単位行列(最初のフレームが黒にならない)');

  let source;
  if (api === 'legacy') {
    check(typeof e.src === 'string' && e.src.includes('void main()') && e.vfunc_get_static_shader_source() === e.src, 'set_shader_source に、main() 付きの完全なシェーダーを渡す');
    check(typeof e.vfunc_get_static_snippet === 'undefined', 'snippet 側の vfunc は持たない');
    source = e.src;
  } else {
    const sn = e.vfunc_get_static_snippet();
    check(sn.hook === 1 && sn.declarations.includes('uniform float M22') && sn.body.includes('cvd_m') && !sn.body.includes('void main'), 'Cogl.Snippet(FRAGMENT)に、宣言と、main() なしの置換本体を渡す');
    check(typeof e.vfunc_get_static_shader_source === 'undefined' && e.src === undefined, '旧APIには触れない');
    source = `${sn.declarations}\nvoid main() {\n${sn.body}\n}\n`;
  }
  if (hasGlslang) validate(api, source); else console.log('  SKIP: glslangValidator が無いため、文法検査は行いません');

  const before = e.repaints;
  e.setMatrix(core.buildMatrix({ preset: 'swap-rg' }));
  check(e.repaints === before + 1, '行列を入れると再描画を依頼する');
  e.vfunc_paint_target();
  check(e.calls.tex === 0 && Math.abs(e.calls.M01 - 1) < 1e-5 && Math.abs(e.calls.M10 - 1) < 1e-5 && Math.abs(e.calls.M00) < 1e-5 && Math.abs(e.calls.M22 - 1) < 1e-5, '描画のとき tex=0 と、9個の行列の値(R/Gの入れ替え)を設定する');
  let ints = 0;
  for (const preset of ['identity', 'swap-rg', 'protan', 'deutan', 'tritan']) for (const mode of ['correct', 'simulate']) {
    const e2 = new mod.CvdShaderEffect(); e2.setMatrix(core.buildMatrixAuto({ preset, mode, strength: 1, sat: 1 })); e2.vfunc_paint_target();
    ints += Object.entries(e2.calls).filter(([k, v]) => k !== 'tex' && Number.isInteger(v)).length; }
  check(ints === 0, '整数値の uniform を渡さない(GJS で float に反映されない問題の回避)');
  h.cleanup();
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `\n失敗 ${fails}` : '\n全て合格'); process.exit(fails ? 1 : 0);
