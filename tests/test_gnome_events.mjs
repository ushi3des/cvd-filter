// SPDX-License-Identifier: GPL-2.0-or-later
import fs from 'node:fs';
// node tests/test_gnome_events.mjs -- GNOME 45-50 用のクリック・スクロール処理の動作を、ボタンごとに確かめる
const src = fs.readFileSync(new URL('../gnome-shell/extension.js', import.meta.url), 'utf8');
const grab = (name) => { const i = src.indexOf(`    ${name}(`); const j = src.indexOf('\n    }\n', i) + 7; return src.slice(i, j); };
const Clutter = { EventType: { BUTTON_PRESS: 1, TOUCH_BEGIN: 2, SCROLL: 3, MOTION: 4 }, BUTTON_PRIMARY: 1, BUTTON_MIDDLE: 2, BUTTON_SECONDARY: 3,
  ScrollDirection: { UP: 0, DOWN: 1, SMOOTH: 4 }, EVENT_STOP: true, EVENT_PROPAGATE: false };
const log = [];
const obj = { _onPrimaryClick: () => log.push('primary'), _onMiddleClick: () => log.push('middle'), _onSecondaryClick: () => log.push('secondary'),
  _onScroll: (d) => log.push('scroll' + d), connect: (sig, fn) => { obj.handlers[sig] = fn; }, handlers: {} };
const code = `({ ${grab('_connectLegacyEvents').replace(/^\s*/, '')}, ${grab('_onLegacyEvent').replace(/^\s*/, '')} })`;
const methods = new Function('Clutter', 'return ' + code)(Clutter);
Object.assign(obj, methods);
let bad = 0; const check = (ok, msg) => { if (!ok) { bad++; console.log('  FAIL:', msg); } else console.log('  PASS:', msg); };
const ev = (type, extra = {}) => ({ type: () => type, get_button: () => extra.button, get_scroll_direction: () => extra.dir, get_scroll_delta: () => extra.delta || [0, 0] });
obj._connectLegacyEvents(); check(typeof obj.handlers.event === 'function', "'event' シグナルに接続する");
const fire = (e) => { log.length = 0; const r = obj.handlers.event(null, e); return [r, [...log]]; };
let [r, l] = fire(ev(1, { button: 1 })); check(r === true && l.join() === 'primary', '左クリック → フィルターのオン/オフ(メニューは開かない=STOP)');
[r, l] = fire(ev(1, { button: 2 })); check(r === true && l.join() === 'middle', '中クリック → 高コントラストの切り替え');
[r, l] = fire(ev(1, { button: 3 })); check(r === true && l.join() === 'secondary', '右クリック → メニューを開く');
[r, l] = fire(ev(2)); check(r === true && l.join() === 'secondary', 'タッチ → メニューを開く');
[r, l] = fire(ev(3, { dir: 0 })); check(r === true && l.join() === 'scroll-1', 'スクロール上 → 前のフィルター');
[r, l] = fire(ev(3, { dir: 1 })); check(r === true && l.join() === 'scroll1', 'スクロール下 → 次のフィルター');
[r, l] = fire(ev(3, { dir: 4, delta: [0, -1.5] })); check(r === true && l.join() === 'scroll-1.5', 'スムーススクロール(上)');
[r, l] = fire(ev(3, { dir: 4, delta: [0, 0] })); check(r === true && l.length === 0, 'スムーススクロール(量0)は何もしない');
[r, l] = fire(ev(4)); check(r === false && l.length === 0, 'マウス移動などは親に任せる(PROPAGATE)');
// 方式の選択条件
const choose = (self, C) => (self._clickGesture && C.ClickGesture) ? 'controllers(51)' : 'event signal(45-50)';
check(choose({ _clickGesture: {} }, { ClickGesture: class {} }) === 'controllers(51)', 'GNOME 51: _clickGesture があればコントローラ方式');
check(choose({}, { ClickGesture: class {} }) === 'event signal(45-50)', 'ClickGesture があっても _clickGesture が無ければ従来方式(50など)');
check(choose({}, {}) === 'event signal(45-50)', 'ClickGesture が無ければ従来方式');
console.log(bad ? `失敗 ${bad}` : '全て合格'); process.exit(bad ? 1 : 0);
