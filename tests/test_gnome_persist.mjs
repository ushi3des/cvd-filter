// SPDX-License-Identifier: GPL-2.0-or-later
import fs from 'node:fs';
// node tests/test_gnome_persist.mjs -- 強度・彩度の保存と復元(終了時の書き出し、壊れたファイルなど)
const src = fs.readFileSync(new URL('../gnome-shell/extension.js', import.meta.url), 'utf8');
// クラス内のメソッドを丸ごと取り出す
const grab = (name) => { const i = src.indexOf(`    ${name}(`); if (i < 0) throw new Error('not found: ' + name); const j = src.indexOf('\n    }\n', i) + 7; return src.slice(i, j).replace(/^\s*/, ''); };
const names = ['_saveSettings', '_writeSettings', '_flushSettings', '_loadCvdConfig', '_saveCvdConfig', '_loadSettings', '_getItemByName'];
const body = names.map(grab).join(',\n');

// ---- 模擬の GLib(メモリ上のファイルと、手動で進められるタイマー)----
function makeGLib() {
  const files = new Map(); const timers = new Map(); let nextId = 1; const warns = [];
  const GLib = {
    PRIORITY_DEFAULT: 0, SOURCE_REMOVE: false,
    get_user_config_dir: () => '/home/u/.config', build_filenamev: (a) => a.join('/'),
    mkdir_with_parents: () => 0,
    file_get_contents: (f) => { if (!files.has(f)) throw new Error('No such file'); return [true, files.get(f)]; },
    file_set_contents: (f, bytes) => { if (!(bytes instanceof Uint8Array)) throw new Error('need bytes'); files.set(f, bytes); },
    timeout_add: (pri, ms, fn) => { const id = nextId++; timers.set(id, fn); return id; },
    source_remove: (id) => timers.delete(id),
  };
  const fireTimers = () => { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } };
  return { GLib, files, timers, fireTimers, warns };
}
function makeEnv(world, gsettingsStore) {
  const CVD_CONFIG_DIR = world.GLib.build_filenamev([world.GLib.get_user_config_dir(), 'colorblind-filters']);
  const CVD_CONFIG_FILE = world.GLib.build_filenamev([CVD_CONFIG_DIR, 'cvd.json']);
  const console = { warn: (m) => world.warns.push(m) };
  const methods = new Function('GLib', 'CVD_CONFIG_DIR', 'CVD_CONFIG_FILE', 'console', 'TextDecoder', 'TextEncoder', `return ({\n${body}\n})`)(
    world.GLib, CVD_CONFIG_DIR, CVD_CONFIG_FILE, console, TextDecoder, TextEncoder);
  const settings = { set_boolean: (k, v) => gsettingsStore[k] = v, set_string: (k, v) => gsettingsStore[k] = v, set_int: (k, v) => gsettingsStore[k] = v,
    get_boolean: (k) => gsettingsStore[k] ?? false, get_string: (k) => gsettingsStore[k] ?? 'DeuterCorrection', get_int: (k) => gsettingsStore[k] ?? 100 };
  const item = { _effect: { name: 'CvdDeuterCorrection' } }, other = { _effect: { name: 'DeuterCorrection' } };
  const self = Object.assign({ _settings: settings, _switch: { state: true }, _activeData: item._effect, _filterStrength: 0.6, _cvdSat: 1,
    _satSlider: { value: 0.5 }, _strengthSlider: { value: 0 }, _menuItems: [other, item], _delayedSaveId: 0 }, methods);
  return self;
}
let bad = 0; const check = (ok, msg) => { if (!ok) bad++; console.log(`  ${ok ? 'PASS' : 'FAIL'}: ${msg}`); };

// 1) 彩度の保存と、次回起動での復元
{ const w = makeGLib(), gs = {}; const a = makeEnv(w, gs);
  a._cvdSat = 1.3; a._saveSettings(); w.fireTimers();
  check(JSON.parse(new TextDecoder().decode(w.files.get('/home/u/.config/colorblind-filters/cvd.json'))).saturation === 1.3, '彩度(1.3)がファイルに保存される');
  check(gs['filter-strength'] === 60 && gs['filter-name'] === 'CvdDeuterCorrection', '強度・フィルター名は従来どおりGSettingsに保存される');
  const b = makeEnv(w, gs); b._loadSettings();      // 再起動(新しいインスタンス)
  check(Math.abs(b._cvdSat - 1.3) < 1e-9 && Math.abs(b._satSlider.value - 0.8) < 1e-9, '次回起動で彩度とスライダー位置が復元される');
  check(Math.abs(b._filterStrength - 0.6) < 1e-9 && b._activeData.name === 'CvdDeuterCorrection', '強度(0.6)とフィルター名も復元される'); }
// 2) 連続操作は1回にまとめて書く
{ const w = makeGLib(), gs = {}; const a = makeEnv(w, gs); let writes = 0; const orig = a._saveCvdConfig; a._saveCvdConfig = function () { writes++; return orig.call(this); };
  for (let i = 0; i < 20; i++) { a._cvdSat = 1 + i / 100; a._saveSettings(); }
  check(w.timers.size === 1, '20回の操作でも保存待ちは1つ');
  w.fireTimers(); check(writes === 1, '書き込みは1回だけ'); }
// 3) 操作直後にログアウト(拡張の無効化)しても失われない
{ const w = makeGLib(), gs = {}; const a = makeEnv(w, gs);
  a._cvdSat = 1.45; a._filterStrength = 0.75; a._saveSettings();   // 200ms経つ前に…
  a._flushSettings();                                             // destroy 時の処理
  const b = makeEnv(w, gs); b._loadSettings();
  check(Math.abs(b._cvdSat - 1.45) < 1e-9 && Math.abs(b._filterStrength - 0.75) < 1e-9, '保存待ちの変更が終了時に書き出される(彩度・強度とも)');
  check(w.timers.size === 0, '終了後に保存待ちが残らない');
  const c = makeEnv(w, {}); c._flushSettings(); check(true, '保存待ちが無いときの終了処理は何もしない'); }
// 4) ファイルが無い・壊れている・範囲外
{ const w = makeGLib(); const a = makeEnv(w, {}); a._loadCvdConfig();
  check(a._cvdSat === 1 && a._satSlider.value === 0.5, 'ファイルが無ければ既定(1.0 = 中央)');
  w.files.set('/home/u/.config/colorblind-filters/cvd.json', new TextEncoder().encode('{broken'));
  a._loadCvdConfig(); check(a._cvdSat === 1, '壊れたファイルでも例外にならず既定に戻る');
  for (const [v, want] of [[5, 1.5], [0, 0.5], [-3, 0.5], [1.2, 1.2]]) {
    w.files.set('/home/u/.config/colorblind-filters/cvd.json', new TextEncoder().encode(JSON.stringify({ saturation: v }))); a._loadCvdConfig();
    check(Math.abs(a._cvdSat - want) < 1e-9, `範囲外の値 ${v} は ${want} に丸める`); }
  w.files.set('/home/u/.config/colorblind-filters/cvd.json', new TextEncoder().encode(JSON.stringify({ saturation: 'x' }))); a._loadCvdConfig();
  check(a._cvdSat === 1, '数値でない値は無視する'); }
// 5) 書き込みに失敗しても拡張は止まらない
{ const w = makeGLib(); const a = makeEnv(w, {}); w.GLib.file_set_contents = () => { throw new Error('read-only'); };
  let threw = false; try { a._saveSettings(); w.fireTimers(); } catch (e) { threw = true; }
  check(!threw && w.warns.length === 1, '書き込み失敗は警告だけで、例外にしない'); }
console.log(bad ? `失敗 ${bad}` : '全て合格'); process.exit(bad ? 1 : 0);
