// SPDX-License-Identifier: GPL-2.0-or-later
// node tests/test_gnome_shaders.mjs
// GNOME拡張の shaders.js が、GNOME 45-50(set_shader_source)と 51(Cogl.Snippet)の両方のAPIで動くかを、
// gi:// をスタブに差し替えて確かめる。GJS は「親に無い vfunc を定義したクラスの登録」に失敗するので、それも模擬する。
// glslangValidator があれば、組み立てたシェーダーの文法も検査する。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const core = path.join(ROOT, 'gnome-shell', 'cvd-core.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cvd-shaders-'));

const STUB = `
const MODE = process.env.API_MODE;   // 'legacy'(GNOME 45-50) | 'snippet'(GNOME 51+)
const ALLOWED = new Set(['vfunc_paint_target', MODE === 'legacy' ? 'vfunc_get_static_shader_source' : 'vfunc_get_static_snippet']);
const GObject = { registerClass: (cls) => {
  for (const k of Object.getOwnPropertyNames(cls.prototype))
    if (k.startsWith('vfunc_') && !ALLOWED.has(k)) throw new Error('Could not find definition of virtual function ' + k + ' (' + cls.name + ')');
  return cls; } };
class ShaderEffectStub { constructor(...a){ this.calls = {}; this._init(...a); } _init(){} set_uniform_value(n,v){ this.calls[n]=v; } queue_repaint(){} vfunc_paint_target(){} }
if (MODE === 'legacy') ShaderEffectStub.prototype.set_shader_source = function (src) { this.src = src; };
const Clutter = { ShaderEffect: ShaderEffectStub, DesaturateEffect: class { constructor(){ this._init?.(); } } };
const Cogl = MODE === 'legacy' ? {} : { SnippetHook: { FRAGMENT: 1 }, Snippet: { new: (h, d, x) => ({ d, set_replace(b) { this.b = b; } }) } };
`;

const SUFFIX = `
import fs from 'node:fs';
const OUT = process.env.OUT_DIR;
const cases = [[InversionEffect, 'Inversion', {mode: 0}], [ColorMixerEffect, 'ColorMixer', {mode: 1, factor: 0.5}],
  [DaltonismEffect, 'Daltonism', {mode: 2, factor: 0.5}],
  [CvdMatrixEffect, 'CvdMatrix', {preset: 'deutan', cvdMode: 'correct', method: 'axis', autoChroma: true, factor: 0.5, sat: 1}]];
let bad = 0;
console.log('[' + MODE + '] shaderApi = ' + shaderApi);
for (const [Cls, name, props] of cases) {
  const e = new Cls(props); e.vfunc_paint_target();
  let ok, detail;
  if (MODE === 'legacy') {
    ok = e.src && e.src.includes('void main()') && e.vfunc_get_static_shader_source() === e.src && typeof e.vfunc_get_static_snippet === 'undefined';
    detail = 'set_shader_source に完全なシェーダーを渡し、snippet側の vfunc は持たない';
    fs.writeFileSync(OUT + '/' + name + '.frag', '#version 120\\nvarying vec4 cogl_tex_coord_in[1];\\nvec4 cogl_color_out;\\n' + e.src);
  } else {
    const sn = e.vfunc_get_static_snippet();
    ok = sn.d && sn.b && typeof e.vfunc_get_static_shader_source === 'undefined' && e.src === undefined;
    detail = 'Cogl.Snippet(宣言+置換本体)を返し、旧APIには触れない';
  }
  ok = ok && e.calls.tex === 0;
  if (!ok) bad++;
  console.log('  ' + (ok ? 'PASS' : 'FAIL') + ' ' + name + ': ' + detail);
}
process.exit(bad ? 1 : 0);
`;

let text = fs.readFileSync(path.join(ROOT, 'gnome-shell', 'shaders.js'), 'utf8');
for (const i of ["import GObject from 'gi://GObject';\n", "import Clutter from 'gi://Clutter';\n", "import Cogl from 'gi://Cogl';\n"]) {
  if (!text.includes(i)) { console.log('FAIL: 想定した import が見つからない: ' + i.trim()); process.exit(1); }
  text = text.replace(i, '');
}
text = text.replace("'use strict';", STUB).replace("from './cvd-core.js'", `from '${core}'`) + SUFFIX;
const file = path.join(tmp, 'shaders_under_test.mjs');
fs.writeFileSync(file, text);

let failed = 0;
for (const mode of ['legacy', 'snippet']) {
  const r = spawnSync(process.execPath, [file], { env: { ...process.env, API_MODE: mode, OUT_DIR: tmp }, encoding: 'utf8' });
  process.stdout.write(r.stdout + r.stderr);
  if (r.status !== 0) failed++;
}
const glsl = spawnSync('glslangValidator', ['--version'], { encoding: 'utf8' });
if (glsl.error) {
  console.log('SKIP: glslangValidator が無いため、シェーダーの文法検査は行いません');
} else {
  for (const name of ['Inversion', 'ColorMixer', 'Daltonism', 'CvdMatrix']) {
    const r = spawnSync('glslangValidator', ['-S', 'frag', path.join(tmp, name + '.frag')], { encoding: 'utf8' });
    console.log(`  ${r.status === 0 ? 'PASS' : 'FAIL'} GLSL 1.20 文法: ${name}`);
    if (r.status !== 0) { failed++; console.log(r.stdout); }
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `失敗 ${failed}` : '全て合格');
process.exit(failed ? 1 : 0);
