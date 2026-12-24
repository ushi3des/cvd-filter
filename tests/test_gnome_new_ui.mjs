// SPDX-License-Identifier: GPL-2.0-or-later
// node tests/test_gnome_new_ui.mjs
// 新規 GNOME 拡張の、パネルのボタンとメニュー、有効化・無効化(enable / disable)。拡張の入口(extension.js)から全体を動かす。
import * as core from '../core/cvd-core.js';
import { loadExtension, makeStubs, FakeSettings } from './gnome_new_harness.mjs';

let fails = 0;
const check = (ok, msg) => { console.log(`  ${ok ? 'PASS' : 'FAIL'}: ${msg}`); if (!ok) fails++; };
const expected = (preset, mode, strength, sat) => core.matrixUniforms(core.buildMatrixAuto(mode === 'simulate'
  ? { preset, mode, strength, sat: 1 } : { preset, mode, strength, sat, method: 'axis' }));

async function start(initial = {}, opts = {}) {
  const settings = new FakeSettings(initial, opts);
  const { stubs, world } = makeStubs({ api: opts.api ?? 'snippet', settings });
  const h = await loadExtension(stubs);
  const Ext = (await h.load('extension.js')).default;
  const ext = new Ext(); ext.enable();
  const button = world.statusArea.get('cvd-filter@local');
  return { ext, settings, world, h, button };
}
const slider = (row) => row.item.children[0];
const shown = (world) => world.clones.filter((x) => !x.destroyed).at(-1)?.effects[0] ?? null;
const matches = (world, want) => { const e = shown(world); if (!e) return false; e.vfunc_paint_target(); return Object.keys(want).every((k) => Math.abs(e.calls[k] - want[k]) < 1e-12) && e.calls.tex === 0; };

for (const defer of [false, true]) {
  console.log(`\n=== 設定の変更通知: ${defer ? '遅れて届く' : 'すぐ届く'} ===`);
  const { ext, settings, world, h, button } = await start({}, { defer });
  const ctl = ext._cvdController;

  check(button && world.buttons.length === 1, 'enable() で、パネルのステータス領域(UUID)にボタンが付く');
  check(button.children[0].gicon.path === '/ext/cvd-filter@local/icons/cvd-filter-symbolic.svg', 'アイコンは同梱の SVG');
  check(button.children[0].opacity < 255, '起動時はオフ: アイコンが薄い');

  // メニューの並び: 本設定が上、プレビューが下
  const items = button.menu.items; const at = (x) => items.indexOf(x);
  check(items.length === 15, 'メニューの項目数(区切り線・見出し・スライダーの行を含む)');
  const order = [button._enabledItem, ...button._kindItems.map((k) => k.item), button._strengthRow.item, button._saturationRow.item, button._previewHeader, button._modeItem, button._severityRow.item].map(at);
  check(order.every((i) => i >= 0) && order.every((v, k) => k === 0 || v > order[k - 1]), 'メニューの並び: Filter → 種類 → 強度 → 彩度 → Preview → シミュレーション → 重症度');
  const seps = (a, b) => items.slice(at(a), at(b)).filter((x) => x.constructor.name === 'SeparatorItem').length;
  check(seps(button._saturationRow.item, button._previewHeader) === 1, '本設定とプレビューの間に、区切り線が1本ある');
  check(button._previewHeader.label.text === 'Preview' && button._modeItem.label.text === 'Simulate this color vision', 'プレビューの見出しと、「Simulate this color vision」のスイッチ');
  check(button._severityRow.caption.visible === false && button._severityRow.item.visible === false, '重症度は、プレビューをオンにするまで隠れている');
  check(/Strength: 60%/.test(button._strengthRow.caption.label.text) && /Saturation: 100%/.test(button._saturationRow.caption.label.text), '「Strength: 60%」「Saturation: 100%」と、数値が表示される');
  check(button._kindItems.map((k) => k.item.ornament).join() === 'none,dot,none', '選択中の種類(deutan)に印が付く');
  check(slider(button._strengthRow).x_expand === true && Math.abs(slider(button._strengthRow).value - 0.6) < 1e-9, 'スライダーの位置は 60%');

  // オンにする
  button._enabledItem.userToggle(); settings.flush();
  check(world.stage.children.length === 1 && matches(world, expected('deutan', 'correct', 0.6, 1.0)) && button.children[0].opacity === 255, 'スイッチをオン → 画面にフィルターが付き、アイコンが濃くなる');

  // 種類
  button._kindItems.find((k) => k.id === 'tritan').item.emit('activate'); settings.flush();
  check(matches(world, expected('tritan', 'correct', 0.6, 1.0)) && button._kindItems.map((k) => k.item.ornament).join() === 'none,none,dot', '種類を tritan に → 行列と印が変わる');
  button._kindItems.find((k) => k.id === 'deutan').item.emit('activate'); settings.flush();

  // スライダー(ユーザーの操作)
  slider(button._strengthRow).userMove(0.3); world.advance(400); settings.flush();
  check(settings.values.strength === 30 && /Strength: 30%/.test(button._strengthRow.caption.label.text) && matches(world, expected('deutan', 'correct', 0.3, 1.0)), '強度スライダー: 数値の表示、行列、保存が一致する');
  slider(button._saturationRow).userMove(1.0); world.advance(400); settings.flush();
  check(settings.values.saturation === 150 && /Saturation: 150%/.test(button._saturationRow.caption.label.text), '彩度スライダー: 右端 → 150%');
  slider(button._saturationRow).userMove(0.5); world.advance(400); settings.flush();

  // プレビュー
  button._modeItem.userToggle(); world.advance(400); settings.flush();
  check(settings.values.mode === 'simulate' && matches(world, expected('deutan', 'simulate', 1.0, 1.0)), 'プレビューをオン → 見え方の行列(重症度100%)');
  check(button._severityRow.caption.visible && button._severityRow.item.visible && /Severity: 100%/.test(button._severityRow.caption.label.text), 'プレビュー中は、重症度のスライダーが出る');
  check(button._strengthRow.item.sensitive === false && button._saturationRow.item.sensitive === false && slider(button._strengthRow).reactive === false && slider(button._saturationRow).reactive === false, 'プレビュー中は、上の強度・彩度のスライダーが無効になる');
  check(/Strength: 30%/.test(button._strengthRow.caption.label.text), '上の表示は「Strength」のまま(重症度と混ざらない)');
  slider(button._severityRow).userMove(0.6); world.advance(400); settings.flush();
  check(settings.values.severity === 60 && settings.values.strength === 30 && matches(world, expected('deutan', 'simulate', 0.6, 1.0)), '重症度60%: 見え方の行列が変わり、補正の強度(30%)は変わらない');
  button._modeItem.userToggle(); world.advance(400); settings.flush();
  check(matches(world, expected('deutan', 'correct', 0.3, 1.0)) && button._strengthRow.item.sensitive === true && slider(button._strengthRow).reactive === true && button._severityRow.item.visible === false, '補正に戻す → 補正の行列に戻り、強度・彩度のスライダーが有効に戻り、重症度は隠れる');

  // 外からの変更が、メニューにも追従する
  settings.set_string('kind', 'protan'); settings.set_int('strength', 45); settings.flush();
  check(button._kindItems.map((k) => k.item.ornament).join() === 'dot,none,none' && /Strength: 45%/.test(button._strengthRow.caption.label.text) && Math.abs(slider(button._strengthRow).value - 0.45) < 1e-9, '外からの変更に、メニュー(印・数値・スライダーの位置)も追従する');

  // スイッチ・スライダーを、プログラムから設定しても、ユーザーの操作と取り違えない
  const writes = settings.writes.length; const state = JSON.stringify(ctl.state);
  button._sync(ctl.state); world.advance(400); settings.flush();
  check(settings.writes.length === writes && JSON.stringify(ctl.state) === state, 'メニューを状態に合わせ直しても、状態は変わらず、設定にも書かない');

  // 無効化: 待っている変更を書き出し、ボタンとフィルターを外す
  slider(button._strengthRow).userMove(0.7);
  check(settings.values.strength !== 70, '(無効化の前)70% は、まだ書かれていない');
  ext.disable(); settings.flush();
  check(settings.values.strength === 70, 'disable() で、待っていた変更(70%)を書き出す');
  check(button.destroyed && world.stage.children.length === 0 && world.timers.length === 0, 'disable() で、ボタンを外し、画面のフィルターを外し、タイマーも残さない');
  check(ext._cvdController === null && ext._cvdButton === null && ext._cvdSettings === null, 'disable() の後、内部の参照を手放している');
  settings.set_int('strength', 5); settings.flush();
  check(world.stage.children.length === 0, '無効化の後は、設定が変わっても何も起きない');

  // 再び有効化(保存された状態を引き継ぐ)
  ext.enable(); settings.flush();
  const again = world.statusArea.get('cvd-filter@local');
  check(again !== button && world.buttons.length === 2 && world.stage.children.length === 1, 'もう一度 enable() → 新しいボタンが付き、保存されていた「オン」の状態から、画面にフィルターが付く');
  check(/Strength: 5%/.test(again._strengthRow.caption.label.text), '保存されていた状態(強度5%)から、メニューが作られる');
  ext.disable(); h.cleanup();
}

console.log('\n=== GNOME 45-50(旧API)でも、同じ流れで動く ===');
{ const { ext, settings, world, h, button } = await start({ enabled: true, kind: 'protan', strength: 40 }, { api: 'legacy' });
  check(world.stage.children.length === 1 && matches(world, expected('protan', 'correct', 0.4, 1.0)), '起動時にオンで保存されていれば、すぐ画面へ付く');
  const e = shown(world); check(typeof e.src === 'string' && e.src.includes('void main()'), '旧APIでは、main() 付きの完全なシェーダーを使っている');
  button._kindItems.find((k) => k.id === 'tritan').item.emit('activate'); settings.flush();
  check(matches(world, expected('tritan', 'correct', 0.4, 1.0)), '種類の切り替えも、同じように動く');
  ext.disable(); check(world.stage.children.length === 0, 'disable() で外れる'); h.cleanup(); }

console.log(fails ? `\n失敗 ${fails}` : '\n全て合格'); process.exit(fails ? 1 : 0);
