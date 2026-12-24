// SPDX-License-Identifier: GPL-2.0-or-later
import vm from 'node:vm';
import fs from 'node:fs';
const dir = new URL('../cinnamon/', import.meta.url).pathname;
// node tests/test_cinnamon.mjs -- Cinnamon 用: 旧式コア(var方式)が原本と一致するか、CvdMatrixEffect、名前の整合
import * as esm from '../core/cvd-core.js';

// 1) 旧式コア(var方式)を、GJS旧式モジュールに近い形(スクリプトとして評価)で読み込み、ESM版と一致するか
const legacy = {}; vm.createContext(legacy);
vm.runInContext(fs.readFileSync(dir + 'CvdCore.js', 'utf8'), legacy);
const cases = [
  {preset:'identity'}, {preset:'swap-rg'}, {preset:'deutan', strength:0.5}, {preset:'protan', strength:0.8, sat:1.2},
  {preset:'tritan', strength:0.3}, {preset:'deutan', mode:'simulate', strength:0.9}, {preset:'deutan', strength:0.5, method:'fidaner'},
];
let bad = 0;
for (const c of cases) {
  const a = esm.buildMatrix(c).flat(), b = legacy.buildMatrix(c).flat();
  const d1 = Math.max(...a.map((x,i)=>Math.abs(x-b[i])));
  const aa = esm.buildMatrixAuto({...c, strength:c.strength??1}).flat(), ab = legacy.buildMatrixAuto({...c, strength:c.strength??1}).flat();
  const d2 = Math.max(...aa.map((x,i)=>Math.abs(x-ab[i])));
  const ok = d1<1e-12 && d2<1e-12; if(!ok) bad++;
  console.log(ok?'PASS':'FAIL','legacy==esm', JSON.stringify(c), d1.toExponential(1), d2.toExponential(1));
}
const exported = ['buildMatrix','buildMatrixAuto','matrixUniforms','glslFullSource','glslSnippet','strengthCurve','AUTO_CHROMA_BIAS'];
const missing = exported.filter(n => legacy[n] === undefined);
console.log(missing.length?'FAIL':'PASS', '旧式で外から見える名前', missing.length?('不足: '+missing):'');
if (missing.length) bad++;

// 2) Shaders.js の CvdMatrixEffect を、imports.gi をスタブにして検証
const sandbox = {
  imports: { gi: {
    GObject: { registerClass: (meta, cls) => cls || meta },
    Clutter: {
      ShaderEffect: class { constructor(){ this.calls = {}; this.src = null; } _init(){} set_shader_source(s){ this.src = s; }
        set_uniform_value(n,v){ this.calls[n]=v; } queue_repaint(){} vfunc_paint_target(){} },
      DesaturateEffect: class {},
    } } },
  Math,
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(dir + 'Shaders.js','utf8') + '\nthis.CvdMatrixEffect = CvdMatrixEffect;', sandbox);
const props = [
  {preset:'identity', cvdMode:'correct'}, {preset:'swap-rg', cvdMode:'correct'},
  {preset:'deutan', cvdMode:'correct', method:'axis', autoChroma:true, factor:0.5, sat:1},
  {preset:'protan', cvdMode:'simulate', factor:0.5},
];
for (const p of props) {
  const e = new sandbox.CvdMatrixEffect(); e._init(p, legacy); e.vfunc_paint_target();
  const names = Object.keys(e.calls), ints = names.filter(n=>n!=='tex' && Number.isInteger(e.calls[n]));
  const ok = names.length===10 && ints.length===0 && e.src.includes('void main()') && e.vfunc_get_static_shader_source()===e.src;
  if(!ok) bad++;
  console.log(ok?'PASS':'FAIL','Shaders.CvdMatrixEffect', JSON.stringify(p).slice(0,80), '整数値uniform='+ints.length);
}
// 組み立てた完全なシェーダーの文法検査(glslangValidator があれば)
import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const fragFile = path.join(os.tmpdir(), `cvd-cin-full-${process.pid}.frag`);
fs.writeFileSync(fragFile, '#version 120\nvarying vec4 cogl_tex_coord_in[1];\nvec4 cogl_color_out;\n' + legacy.glslFullSource());
if (spawnSync('glslangValidator', ['--version']).error) console.log('SKIP: glslangValidator が無いため、シェーダーの文法検査は行いません');
else { const r = spawnSync('glslangValidator', ['-S', 'frag', fragFile], { encoding: 'utf8' }); const ok = r.status === 0; if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', 'Cinnamon: 旧方式の完全なシェーダーの文法(GLSL 1.20)'); if (!ok) console.log(r.stdout); }
fs.rmSync(fragFile, { force: true });

// 3) applet.js / スキーマ / Effects の名前の整合
const applet = fs.readFileSync(dir + 'applet.js','utf8'), schema = JSON.parse(fs.readFileSync(dir + 'settings-schema.json','utf8'));
const optionVals = new Set(['color_corrections','color_simulations','other'].flatMap(k => Object.values(schema[k].options)));
const unified = [...applet.matchAll(/'(Unified[A-Za-z]+)'/g)].map(m=>m[1]);
const names = [...new Set(unified)];
const notInSchema = names.filter(n => !optionVals.has(n));
const defined = names.filter(n => new RegExp(`${n} : \\{`).test(applet));
const noEffect = names.filter(n => !defined.includes(n));
console.log(notInSchema.length||noEffect.length?'FAIL':'PASS','名前の整合(applet.js ↔ schema)', names.length+'件', 'schema欠落:'+notInSchema, 'Effects欠落:'+noEffect);
if (notInSchema.length||noEffect.length) bad++;
process.exit(bad?1:0);
