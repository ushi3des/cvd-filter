// SPDX-License-Identifier: GPL-2.0-or-later
// node tests/test_cinnamon_new.mjs
// 新規の Cinnamon アプレット(cinnamon-new/cvd-filter@local)を、Cinnamon の部品を模擬して動かす。
// 設定の変更通知が「すぐ・遅れて・来ない」場合の 3 通りで、状態・エフェクトの行列・メニュー・保存を確かめる。
// 模擬の部品は、実物より意地悪にしてある: setToggleState / setValue も、ユーザーの操作と同じ信号を出す。
import vm from 'node:vm';
import fs from 'node:fs';
import * as core from '../core/cvd-core.js';

const dir = new URL('../cinnamon-new/cvd-filter@local/', import.meta.url).pathname;
const UUID = 'cvd-filter@local';
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log('  FAIL:', msg); } };

function makeWorld(mode, { requireWorks = true, preset = {} } = {}) {
  const timers = []; let now = 0, nextId = 1;
  const uiGroup = { effects: new Map(),
    get_effect(n) { return this.effects.get(n) || null; },
    add_effect_with_name(n, e) { if (this.effects.has(n)) throw new Error('duplicate effect ' + n); this.effects.set(n, e); },
    remove_effect_by_name(n) { this.effects.delete(n); } };
  const GLib = { PRIORITY_DEFAULT: 0, SOURCE_REMOVE: false, get_home_dir: () => '/home/u',
    timeout_add(p, ms, fn) { const id = nextId++; timers.push({ id, due: now + ms, fn }); return id; },
    source_remove(id) { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); } };
  const advance = (ms) => { now += ms; for (;;) { const t = timers.filter((x) => x.due <= now).sort((a, b) => a.due - b.due)[0]; if (!t) break; timers.splice(timers.indexOf(t), 1); t.fn(); } };

  class Item { constructor(text) { this.label = { text, set_text(x) { this.text = x; } }; this.handlers = {}; this.actor = { visible: true }; this.sensitive = true; }
    setSensitive(b) { this.sensitive = b; }
    connect(sig, fn) { this.handlers[sig] = fn; } emit(sig, ...a) { this.handlers[sig]?.(this, ...a); } }
  class Switch extends Item { constructor(text, state) { super(text); this.state = state; }
    setToggleState(b) { this.state = b; this.emit('toggled', b); }       // 意地悪: 実物以上に信号を出す
    userToggle() { this.state = !this.state; this.emit('toggled', this.state); } }
  class Slider extends Item { constructor(v) { super(''); this.value = v; }
    setValue(v) { this.value = v; this.emit('value-changed', v); }        // 意地悪: プログラムからの設定でも信号を出す
    userMove(v) { this.value = v; this.emit('value-changed', v); } }
  class Menu { constructor() { this.isOpen = false; this.items = []; } toggle() { this.isOpen = !this.isOpen; } addMenuItem(i) { this.items.push(i); } }

  const store = { cfg_enabled: false, cfg_kind: 'deutan', cfg_mode: 'correct', cfg_strength: 60, cfg_saturation: 100, cfg_severity: 100, ...preset };
  const queue = []; const writes = []; const settingsInstances = [];
  class AppletSettings {
    constructor(app) { this.app = app; this.cbs = {}; this.finalized = false; settingsInstances.push(this); }
    bindProperty(dir, key, prop, cb) {
      this.cbs[key] = cb; const self = this;
      Object.defineProperty(this.app, prop, { configurable: true, get: () => store[key],
        set(v) { if (store[key] === v) return; store[key] = v; writes.push([key, v]);
          if (mode === 'sync') cb(v); else if (mode === 'deferred') queue.push(() => cb(v)); } });
    }
    finalize() { this.finalized = true; }
  }
  const Applet = { IconApplet: class { constructor() { this.actor = { opacity: 255 }; this.tooltip = ''; this.icon = null; }
      set_applet_icon_symbolic_path(p) { this.icon = p; } set_applet_icon_symbolic_name(n) { this.icon = n; } set_applet_tooltip(t) { this.tooltip = t; } setAllowedLayout() {} },
    AllowedLayout: { BOTH: 1 }, AppletPopupMenu: Menu };
  const PopupMenu = { PopupMenuManager: class { addMenu() {} }, PopupSwitchMenuItem: Switch, PopupSliderMenuItem: Slider, PopupMenuItem: Item, PopupSeparatorMenuItem: class {} };
  const effects = [];
  const Clutter = { ShaderEffect: class { constructor(...a) { this.calls = {}; this.painted = 0; this.repaints = 0; this._init(...a); effects.push(this); }
      _init() {} set_shader_source(s) { this.src = s; this.atInit = { ...this._uniforms }; /* 生成直後(行列を入れる前)の uniform */ } set_uniform_value(n, v) { this.calls[n] = v; } queue_repaint() { this.repaints++; }
      vfunc_paint_target() { this.painted++; } } };
  const GObject = { registerClass: (meta, cls) => cls || meta };

  const legacyCore = {}; vm.createContext(legacyCore); vm.runInContext(fs.readFileSync(dir + 'CvdCore.js', 'utf8'), legacyCore);
  const imports = { ui: { applet: Applet, main: { uiGroup }, popupMenu: PopupMenu, settings: { AppletSettings, BindingDirection: { BIDIRECTIONAL: 1 } },
      appletManager: { applets: { [UUID]: { CvdCore: legacyCore } } } },
    gettext: { bindtextdomain() {}, dgettext: (d, s) => s, gettext: (s) => s }, gi: { Clutter, GLib, GObject } };
  const sandbox = { imports, Math, Object, Number, Date, console };
  sandbox.require = requireWorks ? ((n) => { if (n !== 'CvdCore') throw new Error('unexpected module ' + n); return legacyCore; }) : (() => { throw new Error('no require'); });
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(dir + 'applet.js', 'utf8') + '\nthis.main = main;', sandbox);
  const start = () => sandbox.main({ uuid: UUID, path: dir.replace(/\/$/, '') }, 0, 30, 1);
  return { start, uiGroup, store, writes, advance, flush() { while (queue.length) queue.shift()(); }, settingsInstances, effects };
}

const expectUniforms = (preset, mode, strength, sat) => {
  const m = core.buildMatrixAuto({ preset, mode, strength, sat: mode === 'correct' ? sat : 1, method: 'axis' });
  return core.matrixUniforms(m);
};
// uniform は描画(vfunc_paint_target)のときに設定される。再描画を模擬してから比べる。
const sameUniforms = (eff, want) => { eff.vfunc_paint_target(); return Object.keys(want).every((k) => Math.abs(eff.calls[k] - want[k]) < 1e-12) && eff.calls.tex === 0; };
const attached = (w) => w.uiGroup.get_effect('cvd-filter');

for (const mode of ['sync', 'none', 'deferred']) {
  console.log(`\n=== 設定の変更通知: ${mode} ===`);
  fails = 0;
  const w = makeWorld(mode); const app = w.start();

  check(w.uiGroup.effects.size === 0 && app.actor.opacity < 255 && /off/.test(app.tooltip), '起動時はオフ: エフェクトなし、アイコンは薄く、ツールチップは off');
  check(app._kindItems.find((k) => k.id === 'deutan').item.label.text.startsWith('\u25CF') && app._kindItems.filter((k) => k.item.label.text.startsWith('\u25CB')).length === 2, '種類の選択表示(●が1つ、○が2つ)');
  check(app._saturationRow.caption.actor.visible === true && /Strength: 60%/.test(app._strengthRow.caption.label.text), '補正モードでは彩度の行が見え、「Strength: 60%」と出る');
  check(app.icon.endsWith('/icons/cvd-filter-symbolic.svg'), 'アイコンは同梱のSVGを使う');

  // メニューの並び: 本設定(オン・オフ、種類、強度、彩度)が上、プレビューが下
  { const items = app.menu.items; const at = (x) => items.indexOf(x);
    const order = [app._enabledItem, ...app._kindItems.map((k) => k.item), app._strengthRow.slider, app._saturationRow.slider, app._previewHeader, app._modeItem, app._severityRow.slider].map(at);
    check(order.every((i) => i >= 0) && order.every((v, k) => k === 0 || v > order[k - 1]), 'メニューの並び: Filter → 種類 → 強度 → 彩度 → Preview → シミュレーション → 重症度');
    const sepsBetween = (a, b) => items.slice(at(a), at(b)).filter((x) => !(x.handlers)).length;
    check(sepsBetween(app._saturationRow.slider, app._previewHeader) === 1, '本設定とプレビューの間に区切り線が1本ある');
    check(app._previewHeader.label.text === 'Preview' && app._modeItem.label.text.includes('Simulate'), 'プレビューの見出しと、「Simulate this color vision」のスイッチ');
    check(app._severityRow.caption.actor.visible === false && app._severityRow.slider.actor.visible === false, '重症度は、プレビューをオンにするまで隠れている'); }

  // オンにする
  app._enabledItem.userToggle(); w.flush();
  let eff = attached(w);
  check(eff && w.uiGroup.effects.size === 1, 'スイッチをオン → エフェクトが1つ付く');
  check(eff && sameUniforms(eff, expectUniforms('deutan', 'correct', 0.6, 1.0)), 'deutan・強度60%・彩度100% の行列がuniformに渡る(共通コアの出力と一致)');
  check(/deutan|Deuteran/i.test(app.tooltip) && app.actor.opacity === 255, 'ツールチップに種類と強度、アイコンは濃く');
  const first = eff;

  // 種類を切り替える
  for (const [id, preset] of [['protan', 'protan'], ['tritan', 'tritan'], ['deutan', 'deutan']]) {
    app._kindItems.find((k) => k.id === id).item.emit('activate'); w.flush();
    eff = attached(w);
    check(eff === first && sameUniforms(eff, expectUniforms(preset, 'correct', 0.6, 1.0)), `種類を ${id} に → 同じエフェクトのまま、行列だけ切り替わる`);
    check(app._kindItems.find((k) => k.id === id).item.label.text.startsWith('\u25CF'), `${id} の印が付く`);
  }

  // 強度スライダー: 見た目はすぐ変わり、保存は止まってから1回
  const writesBefore = w.writes.length;
  for (const v of [0.5, 0.45, 0.4, 0.35, 0.3]) app._strengthRow.slider.userMove(v);
  check(sameUniforms(attached(w), expectUniforms('deutan', 'correct', 0.3, 1.0)), '強度スライダーを動かすと、すぐ行列が変わる');
  check(w.writes.length === writesBefore && w.store.cfg_strength === 60, '動かしている間は、設定に書かない');
  w.advance(299); check(w.store.cfg_strength === 60, '300ms 未満ではまだ書かない');
  w.advance(2); w.flush();
  check(w.store.cfg_strength === 30 && w.writes.filter(([k]) => k === 'cfg_strength').length === 1, '止まってから1回だけ書く(30%)');
  check(/Strength: 30%/.test(app._strengthRow.caption.label.text) && Math.abs(app._strengthRow.slider.value - 0.3) < 1e-9, '表示と位置も30%');

  // 彩度スライダー
  app._saturationRow.slider.userMove(1.0); w.advance(400); w.flush();
  check(w.store.cfg_saturation === 150 && sameUniforms(attached(w), expectUniforms('deutan', 'correct', 0.3, 1.5)), '彩度スライダー右端 → 150%、行列も更新');
  app._saturationRow.slider.userMove(0); w.advance(400); w.flush();
  check(w.store.cfg_saturation === 50, '彩度スライダー左端 → 50%');
  app._saturationRow.slider.userMove(0.5); w.advance(400); w.flush();

  // プレビュー(シミュレーション): 専用の重症度スライダーを使い、本設定の強度・彩度には触れない
  app._modeItem.userToggle(); w.advance(400); w.flush();
  check(w.store.cfg_mode === 'simulate' && sameUniforms(attached(w), expectUniforms('deutan', 'simulate', 1.0, 1.0)), 'プレビュー: 重症度100%(既定)の見え方の行列');
  check(app._severityRow.caption.actor.visible && app._severityRow.slider.actor.visible && /Severity: 100%/.test(app._severityRow.caption.label.text), 'プレビュー中は、重症度のスライダーが出て「Severity: 100%」と表示される');
  check(app._strengthRow.slider.sensitive === false && app._saturationRow.slider.sensitive === false, 'プレビュー中は、上の強度・彩度のスライダーが無効になる(適用されていないことが分かる)');
  check(/Strength: 30%/.test(app._strengthRow.caption.label.text) && /Saturation: 100%/.test(app._saturationRow.caption.label.text), '上の表示は「Strength」「Saturation」のまま(重症度と混ざらない)');
  app._severityRow.slider.userMove(0.6); w.advance(400); w.flush();
  check(w.store.cfg_severity === 60 && w.store.cfg_strength === 30 && sameUniforms(attached(w), expectUniforms('deutan', 'simulate', 0.6, 1.0)), '重症度60%: 見え方の行列が変わり、補正の強度(30%)は変わらない');
  app._severityRow.slider.userMove(0); w.advance(400); w.flush();
  check(w.store.cfg_severity === 0 && app._state.severity === 0, '重症度0%も、そのまま保存される(0は正しい値)');
  app._severityRow.slider.userMove(0.6); w.advance(400); w.flush();
  app._modeItem.userToggle(); w.advance(400); w.flush();
  check(w.store.cfg_mode === 'correct' && sameUniforms(attached(w), expectUniforms('deutan', 'correct', 0.3, 1.0)), '補正に戻すと、補正の行列(強度30%)に戻る');
  check(app._strengthRow.slider.sensitive === true && app._saturationRow.slider.sensitive === true && app._severityRow.slider.actor.visible === false, '補正に戻すと、強度・彩度のスライダーが有効に戻り、重症度は隠れる');

  // 衝突しないこと: ドラッグ中に、古い設定の通知が来ても戻らない
  app._strengthRow.slider.userMove(0.8);
  app._onSettingsChanged(); w.flush();
  check(app._state.strength === 80 && sameUniforms(attached(w), expectUniforms('deutan', 'correct', 0.8, 1.0)), 'ドラッグ中に古い設定の通知が来ても、80%のまま(1つ前に戻らない)');
  w.advance(400); w.flush();

  // 複数の値を同時に保存しても、書き込みの途中の通知で状態が乱れない(同期の通知では、1つずつ書くたびに通知が来る)
  { const effNow = attached(w); app._kindItems.find((k) => k.id === 'protan').item.emit('activate'); app._strengthRow.slider.userMove(0.55);
    app._saturationRow.slider.userMove(0.9); const repaintsBefore = effNow.repaints; w.advance(400); w.flush();
    check(effNow.repaints === repaintsBefore, '複数の値を同時に保存しても、書き込みの途中で再描画が走らない');
    check(app._state.kind === 'protan' && app._state.strength === 55 && app._state.saturation === 140 && w.store.cfg_kind === 'protan' && w.store.cfg_strength === 55 && w.store.cfg_saturation === 140, '種類・強度・彩度が、同時に正しく保存される');
    check(sameUniforms(attached(w), expectUniforms('protan', 'correct', 0.55, 1.4)), '保存の前後で、行列は変わらない');
    app._kindItems.find((k) => k.id === 'deutan').item.emit('activate'); app._strengthRow.slider.userMove(0.3); app._saturationRow.slider.userMove(0.5); w.advance(400); w.flush(); }

  // 設定画面からの変更
  w.store.cfg_kind = 'tritan'; w.store.cfg_strength = 45; w.store.cfg_saturation = 120; app._onSettingsChanged(); w.flush();
  check(app._state.kind === 'tritan' && app._state.strength === 45 && sameUniforms(attached(w), expectUniforms('tritan', 'correct', 0.45, 1.2)), '設定画面からの変更が反映される(種類・強度・彩度)');
  check(Math.abs(app._strengthRow.slider.value - 0.45) < 1e-9 && Math.abs(app._saturationRow.slider.value - 0.7) < 1e-9, '設定画面の変更に、スライダーの位置も追従する');

  // オフ
  app._enabledItem.userToggle(); w.flush();
  check(w.uiGroup.effects.size === 0 && w.store.cfg_enabled === false || (w.advance(400), w.flush(), w.store.cfg_enabled === false && w.uiGroup.effects.size === 0), 'スイッチをオフ → エフェクトが外れ、設定も更新');

  // 再起動(同じ設定で新しいアプレット)
  app._enabledItem.userToggle(); w.advance(400); w.flush();
  const stored = { ...w.store };
  const w2 = makeWorld(mode, { preset: stored }); const app2 = w2.start();
  check(w2.uiGroup.effects.size === 1 && sameUniforms(attached(w2), expectUniforms('tritan', 'correct', 0.45, 1.2)), '再起動: 保存された設定どおりにエフェクトが付く');
  check(Math.abs(app2._strengthRow.slider.value - 0.45) < 1e-9 && app2._kindItems.find((k) => k.id === 'tritan').item.label.text.startsWith('\u25CF'), '再起動: スライダー位置と種類の表示も復元される');
  check(app2._state.severity === 60 && Math.abs(app2._severityRow.slider.value - 0.6) < 1e-9, '再起動: プレビューの重症度(60%)も復元される');

  // 取り外し: 動かした直後でも、変更を失わない
  app2._strengthRow.slider.userMove(0.7);
  app2.on_applet_removed_from_panel(); w2.flush();
  check(w2.store.cfg_strength === 70, '取り外し直前のスライダー操作も保存される');
  check(w2.uiGroup.effects.size === 0 && w2.settingsInstances[0].finalized, '取り外し: エフェクトを外し、設定を閉じる');
  w2.advance(1000); check(w2.writes.filter(([k]) => k === 'cfg_strength').length === 1, '取り外し後に、遅れて書き込まれることはない');

  console.log(fails === 0 ? '  → 全て合格' : `  → 失敗 ${fails} 件`);
  if (fails) process.exitCode = 1;
}

console.log('\n=== 壊れた設定・読み込み経路・最初のフレーム ===');
fails = 0;
{ const w = makeWorld('sync', { preset: { cfg_kind: 'nonsense', cfg_mode: 7, cfg_strength: 'abc', cfg_saturation: 9999, cfg_enabled: 'yes', cfg_severity: 'abc' } }); const app = w.start();
  check(app._state.kind === 'deutan' && app._state.mode === 'correct' && app._state.strength === 0 && app._state.saturation === 150 && app._state.severity === 100 && app._state.enabled === false, '壊れた設定値は、安全な値に直す(種類=deutan、モード=補正、強度=0、彩度=150に丸め、重症度=100、オン/オフ=オフ)'); }
{ const w = makeWorld('sync', { preset: { cfg_severity: 0 } }); const app = w.start();
  check(app._state.severity === 0, '保存された重症度0%は、0のまま読み込む(既定の100に戻さない)'); }
{ const w = makeWorld('sync', { requireWorks: false, preset: { cfg_enabled: true } }); const app = w.start();
  check(w.uiGroup.effects.size === 1, 'require() が使えない環境でも、アプレットマネージャ経由でコアを読み込める'); }
{ const w = makeWorld('sync', { preset: { cfg_enabled: true } }); w.start(); const e = [...w.uiGroup.effects.values()][0];
  check(e.src.includes('void main()') && Object.values(e.calls).length === 0, 'シェーダーは main() 付きの全文を set_shader_source に渡す');
  e.vfunc_paint_target(); check(e.calls.tex === 0, 'paint 時に tex を 0 にする'); }
{ // 最初のフレームが黒にならない(行列を入れる前でも単位行列)
  const w = makeWorld('sync', { preset: { cfg_enabled: true } }); w.start(); const first = w.effects[0];
  const diag = ['M00', 'M11', 'M22'], off = ['M01', 'M02', 'M10', 'M12', 'M20', 'M21'];
  check(first && diag.every((k) => Math.abs(first.atInit[k] - 1) < 1e-5) && off.every((k) => Math.abs(first.atInit[k]) < 1e-5), '生成直後のエフェクトは単位行列(最初のフレームが黒にならない)'); }
{ // すべての行列が、整数値の uniform を含まない(GJS で float に反映されない問題の回避)
  let allOk = true;
  for (const kind of ['protan', 'deutan', 'tritan']) for (const mode of ['correct', 'simulate']) for (const s of [0, 0.5, 1]) {
    const u = expectUniforms(kind, mode, s, 1.0); if (Object.values(u).some((v) => Number.isInteger(v))) allOk = false; }
  check(allOk, '強度0・100% を含め、どの行列も整数値の uniform を持たない'); }
console.log(fails === 0 ? '  → 全て合格' : `  → 失敗 ${fails} 件`);
if (fails) process.exitCode = 1;
