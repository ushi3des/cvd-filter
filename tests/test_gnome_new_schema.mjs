// SPDX-License-Identifier: GPL-2.0-or-later
// node tests/test_gnome_new_schema.mjs
// 新規 GNOME 拡張の GSettings スキーマと、コード(既定値・種類・範囲)・メタデータの整合。
// glib-compile-schemas があれば、スキーマを厳密に検査する。
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadExtension, makeStubs, FakeSettings, SRC } from './gnome_new_harness.mjs';

let fails = 0;
const check = (ok, msg) => { console.log(`  ${ok ? 'PASS' : 'FAIL'}: ${msg}`); if (!ok) fails++; };

const xml = fs.readFileSync(SRC + 'schemas/org.gnome.shell.extensions.cvd-filter.gschema.xml', 'utf8');
const meta = JSON.parse(fs.readFileSync(SRC + 'metadata.json', 'utf8'));
const schemaId = xml.match(/<schema id="([^"]+)"/)[1];
const keys = {};
for (const m of xml.matchAll(/<key name="([^"]+)" type="([^"]+)">([\s\S]*?)<\/key>/g)) {
  const body = m[3];
  keys[m[1]] = { type: m[2], def: body.match(/<default>([\s\S]*?)<\/default>/)[1].replace(/^'|'$/g, ''),
    range: body.match(/<range min="(-?\d+)" max="(-?\d+)"\/>/)?.slice(1).map(Number) ?? null,
    choices: [...body.matchAll(/<choice value="([^"]+)"\/>/g)].map((c) => c[1]) };
}

check(schemaId === meta['settings-schema'], `スキーマID が metadata.json の settings-schema と一致する (${schemaId})`);
check(xml.includes('path="/org/gnome/shell/extensions/cvd-filter/"'), 'スキーマの path は /org/gnome/shell/extensions/ の下');
check(JSON.stringify(Object.keys(keys).sort()) === JSON.stringify(['enabled', 'kind', 'mode', 'saturation', 'severity', 'strength']), 'キーは enabled / kind / mode / strength / saturation / severity');
check(meta.uuid === 'cvd-filter@local' && meta['shell-version'].join() === '45,46,47,48,49,50,51', 'metadata.json: UUID と、対応する GNOME Shell(45〜51)');
check(meta['shell-version'].every((v) => /^\d+$/.test(v)), 'shell-version は、メジャー番号だけの文字列');

// コードが期待する既定値・範囲・選択肢と、スキーマが同じ
const defaults = new FakeSettings();
check(String(defaults.values.enabled) === keys.enabled.def && defaults.values.kind === keys.kind.def && defaults.values.mode === keys.mode.def
  && String(defaults.values.strength) === keys.strength.def && String(defaults.values.saturation) === keys.saturation.def && String(defaults.values.severity) === keys.severity.def,
  '既定値: スキーマと、テストの模擬設定(= コードが前提にする既定値)が同じ');
check(keys.strength.range.join() === '0,100' && keys.saturation.range.join() === '50,150' && keys.severity.range.join() === '0,100', '範囲: 強度 0〜100、彩度 50〜150、重症度 0〜100');
const { stubs } = makeStubs({ api: 'snippet', settings: defaults });
const h = await loadExtension(stubs); const { KINDS } = await h.load('controller.js'); h.cleanup();
check(keys.kind.choices.join() === KINDS.map(([id]) => id).join(), '種類の選択肢が、コードの KINDS と同じ');
check(keys.mode.choices.join() === 'correct,simulate', 'モードの選択肢は correct / simulate');
check(Object.entries(keys).every(([k, v]) => ({ enabled: 'b', kind: 's', mode: 's' }[k] ?? 'i') === v.type), '型: enabled=b、kind・mode=s、その他=i');
// コードが読む・書く全てのキーが、スキーマにある
const code = fs.readFileSync(SRC + 'controller.js', 'utf8');
const used = new Set([...code.matchAll(/(?:get|set)_(?:boolean|string|int)\('([a-z]+)'/g)].map((m) => m[1]));
check([...used].every((k) => k in keys) && used.size === 6, 'controller.js が使う設定のキー(6個)は、全てスキーマにある');

const r = spawnSync('glib-compile-schemas', ['--strict', '--dry-run', SRC + 'schemas'], { encoding: 'utf8' });
if (r.error) console.log('  SKIP: glib-compile-schemas が無いため、スキーマの厳密な検査は行いません');
else check(r.status === 0, `glib-compile-schemas --strict --dry-run が通る${r.status ? '\n' + r.stderr : ''}`);

console.log(fails ? `\n失敗 ${fails}` : '\n全て合格'); process.exit(fails ? 1 : 0);
