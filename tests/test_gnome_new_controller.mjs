// SPDX-License-Identifier: GPL-2.0-or-later
// node tests/test_gnome_new_controller.mjs
// 新規 GNOME 拡張のコントローラ(状態・保存・エフェクト)。設定の変更通知が「すぐ届く」場合と「遅れて届く」場合の両方で確かめる。
import * as core from '../core/cvd-core.js';
import { loadExtension, makeStubs, FakeSettings } from './gnome_new_harness.mjs';

let fails = 0;
const check = (ok, msg) => { console.log(`  ${ok ? 'PASS' : 'FAIL'}: ${msg}`); if (!ok) fails++; };

async function setup(initial = {}, { defer = false, api = 'snippet' } = {}) {
  const settings = new FakeSettings(initial, { defer });
  const { stubs, world } = makeStubs({ api, settings });
  const h = await loadExtension(stubs);
  const { CvdController, KINDS } = await h.load('controller.js');
  const c = new CvdController(settings);
  return { c, settings, world, h, KINDS };
}
const expected = (preset, mode, strength, sat) => core.matrixUniforms(core.buildMatrixAuto(mode === 'simulate'
  ? { preset, mode, strength, sat: 1 } : { preset, mode, strength, sat, method: 'axis' }));
// 描画(uniform の設定)を模擬してから、画面に付いているエフェクトの行列を比べる
const shown = (world) => { const clone = world.clones.filter((x) => !x.destroyed).at(-1); return clone?.effects[0] ?? null; };
const matches = (world, want) => { const e = shown(world); if (!e) return false; e.vfunc_paint_target(); return Object.keys(want).every((k) => Math.abs(e.calls[k] - want[k]) < 1e-12) && e.calls.tex === 0; };
const onStage = (world) => world.stage.children.filter((x) => !x.destroyed).length;

for (const defer of [false, true]) {
  console.log(`\n=== 設定の変更通知: ${defer ? '遅れて届く' : 'すぐ届く'} ===`);
  const { c, settings, world, KINDS, h } = await setup({}, { defer });
  const notes = []; const stop = c.subscribe((s) => notes.push(s));

  check(onStage(world) === 0 && c.state.enabled === false, '起動時はオフ: 画面にクローンもエフェクトもない');
  check(KINDS.length === 3 && KINDS.map(([id]) => id).join() === 'protan,deutan,tritan', '種類は protan / deutan / tritan');

  // オンにする
  c.update({ enabled: true });
  check(onStage(world) === 1 && matches(world, expected('deutan', 'correct', 0.6, 1.0)), 'オン → クローンがステージに付き、deutan・強度60%・彩度100% の行列を使う');
  const clone = world.clones.at(-1); const effect = shown(world);
  check(clone.hiddenFromPick === true && clone.clip_to_allocation === true && clone.source.name === 'uiGroup', 'クローンは uiGroup のもの。クリックは素通しにする(pick から隠す)');
  check(notes.length === 1 && notes[0].enabled === true, '購読者に、状態の変化が届く');

  // 種類
  for (const kind of ['protan', 'tritan', 'deutan']) {
    c.update({ kind });
    check(shown(world) === effect && matches(world, expected(kind, 'correct', 0.6, 1.0)), `種類 ${kind}: 同じエフェクトのまま、行列だけ切り替わる`);
  }
  check(world.effectsCreated.length === 1 && onStage(world) === 1, 'エフェクトもクローンも、増えない');

  // 強度: すぐ見た目に出る。保存は止まってから1回
  const writes0 = settings.writes.length;
  for (const s of [50, 45, 40, 35, 30]) c.update({ strength: s });
  check(matches(world, expected('deutan', 'correct', 0.3, 1.0)), '強度を動かすと、すぐ行列が変わる');
  check(settings.writes.length === writes0 && settings.values.strength === 60, '動かしている間は、設定に書かない');
  world.advance(299); check(settings.values.strength === 60, '300ms 未満ではまだ書かない');
  world.advance(2); settings.flush();
  check(settings.values.strength === 30 && settings.writes.filter(([k]) => k === 'strength').length === 1, '止まってから1回だけ書く(30%)');

  // 複数の値を同時に保存しても、書き込みの途中の通知で乱れない
  { const e = shown(world); c.update({ kind: 'protan' }); c.update({ strength: 55 }); c.update({ saturation: 140 }); const r = e.repaints;
    world.advance(400); settings.flush();
    check(e.repaints === r, '複数の値を同時に保存しても、書き込みの途中で再描画が走らない');
    check(c.state.kind === 'protan' && c.state.strength === 55 && c.state.saturation === 140 && settings.values.kind === 'protan' && settings.values.strength === 55 && settings.values.saturation === 140, '種類・強度・彩度が、同時に正しく保存される');
    check(matches(world, expected('protan', 'correct', 0.55, 1.4)), '保存の前後で、行列は変わらない');
    c.update({ kind: 'deutan', strength: 30, saturation: 100 }); world.advance(400); settings.flush(); }

  // プレビュー(シミュレーション)
  c.update({ mode: 'simulate' }); world.advance(400); settings.flush();
  check(settings.values.mode === 'simulate' && matches(world, expected('deutan', 'simulate', 1.0, 1.0)), 'プレビュー: 重症度100%(既定)の見え方の行列');
  c.update({ severity: 60 }); world.advance(400); settings.flush();
  check(settings.values.severity === 60 && settings.values.strength === 30 && matches(world, expected('deutan', 'simulate', 0.6, 1.0)), '重症度60%: 行列が変わり、補正の強度(30%)は変わらない');
  c.update({ severity: 0 }); world.advance(400); settings.flush();
  check(settings.values.severity === 0 && c.state.severity === 0, '重症度0%も、そのまま保存される(0は正しい値)');
  c.update({ severity: 60, mode: 'correct' }); world.advance(400); settings.flush();
  check(matches(world, expected('deutan', 'correct', 0.3, 1.0)), '補正に戻すと、補正の行列(強度30%)に戻る');

  // ドラッグ中に、古い設定の通知が来ても戻らない
  c.update({ strength: 80 }); c._onSettingsChanged(); settings.flush();
  check(c.state.strength === 80 && matches(world, expected('deutan', 'correct', 0.8, 1.0)), 'ドラッグ中に古い設定の通知が来ても、80%のまま');
  world.advance(400); settings.flush();

  // 外から(dconf-editor・gsettings など)の変更
  notes.length = 0;
  settings.set_string('kind', 'tritan'); settings.set_int('strength', 45); settings.set_int('saturation', 120); settings.flush();
  check(c.state.kind === 'tritan' && c.state.strength === 45 && c.state.saturation === 120 && matches(world, expected('tritan', 'correct', 0.45, 1.2)), '外からの変更が反映される(種類・強度・彩度)');
  check(notes.length >= 1 && notes.at(-1).kind === 'tritan', '外からの変更も、購読者に届く');
  settings.set_boolean('enabled', false); settings.flush();
  check(c.state.enabled === false && onStage(world) === 0, '外からオフにすると、クローンが外れる');
  settings.set_boolean('enabled', true); settings.flush();
  check(c.state.enabled === true && onStage(world) === 1, '外からオンにすると、また付く(クローンは1つだけ)');

  // 購読の解除
  stop(); const n = notes.length; c.update({ strength: 10 }); check(notes.length === n, '購読を解除すると、届かなくなる');
  world.advance(400); settings.flush();

  // 終了: 待っている変更を書き出し、画面から外し、設定の監視をやめる
  c.update({ strength: 77 });
  check(settings.values.strength !== 77, '(終了前)77% は、まだ書かれていない');
  c.destroy(); settings.flush();
  check(settings.values.strength === 77, '終了時に、待っていた変更(77%)を書き出す');
  check(onStage(world) === 0 && world.clones.every((x) => x.destroyed || x.effects.length === 0), '終了時に、クローンとエフェクトを画面から外す');
  check(world.timers.length === 0, '終了後に、保存待ちのタイマーが残らない');
  const stateBefore = c.state; settings.set_int('strength', 5); settings.flush();
  check(c.state.strength === stateBefore.strength && onStage(world) === 0, '終了後は、設定が変わっても反応しない(監視を解除している)');
  h.cleanup();
}

console.log('\n=== 壊れた設定値・API ===');
{ const { c, settings, world, h } = await setup();
  c.destroy();
  const s2 = new FakeSettings(); s2.rawSet('kind', 'nonsense'); s2.rawSet('mode', 7); s2.rawSet('strength', 'abc'); s2.rawSet('saturation', 9999); s2.rawSet('severity', 'abc'); s2.rawSet('enabled', 'yes');
  const { stubs } = makeStubs({ api: 'snippet', settings: s2 }); const h2 = await loadExtension(stubs); const { CvdController } = await h2.load('controller.js'); const c2 = new CvdController(s2);
  const st = c2.state;
  check(st.kind === 'deutan' && st.mode === 'correct' && st.strength === 0 && st.saturation === 150 && st.severity === 100 && st.enabled === false, '壊れた設定値は、安全な値に直す(種類=deutan、モード=補正、強度=0、彩度=150に丸め、重症度=100、オン/オフ=オフ)');
  const s3 = new FakeSettings({ severity: 0 }); const { stubs: st3 } = makeStubs({ api: 'snippet', settings: s3 }); const h3 = await loadExtension(st3); const c3 = new (await h3.load('controller.js')).CvdController(s3);
  check(c3.state.severity === 0, '保存された重症度0%は、0のまま読み込む');
  // 起動時にオンで保存されていた場合は、起動してすぐ画面に付く
  const s4 = new FakeSettings({ enabled: true, kind: 'tritan', strength: 45 }); const { stubs: st4, world: w4 } = makeStubs({ api: 'legacy', settings: s4 }); const h4 = await loadExtension(st4); const c4 = new (await h4.load('controller.js')).CvdController(s4);
  check(w4.stage.children.length === 1 && matches(w4, expected('tritan', 'correct', 0.45, 1.0)), '起動時にオンで保存されていれば、すぐに画面へ付く(旧API=GNOME 45-50 でも同じ)');
  c4.destroy(); [h, h2, h3, h4].forEach((x) => x.cleanup()); }

console.log(fails ? `\n失敗 ${fails}` : '\n全て合格'); process.exit(fails ? 1 : 0);
