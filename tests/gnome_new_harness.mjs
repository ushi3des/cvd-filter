// SPDX-License-Identifier: GPL-2.0-or-later
//
// GNOME Shell の部品を模擬して、新規の GNOME 拡張(gnome-shell-new/cvd-filter@local)のコードを、Node で動かすための道具。
// 拡張のソースをコピーし、`gi://…` と `resource:///…` の import を、模擬の部品に差し替えて読み込む(相対 import はそのまま)。
// 模擬の部品は、実物より意地悪にしてある: スイッチ・スライダーをプログラムから設定しても、ユーザーの操作と同じ信号を出す。
// GJS の「親に無い vfunc を定義したクラスは登録に失敗する」という挙動も再現する。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const SRC = new URL('../gnome-shell-new/cvd-filter@local/', import.meta.url).pathname;

// ------------------------------------------------------------------ import の差し替え
function rewriteImports(text) {
  return text.replace(/^import\s+([^;]+?)\s+from\s+'([^']+)';?$/gm, (whole, clause, spec) => {
    if (spec.startsWith('.')) return whole;                       // 相対 import は、そのまま使う
    const get = `globalThis.__CVD_STUBS__[${JSON.stringify(spec)}]`;
    clause = clause.trim();
    if (clause.startsWith('* as ')) return `const ${clause.slice(5).trim()} = ${get};`;
    if (clause.startsWith('{')) return `const ${clause.replace(/\bas\b/g, ':')} = ${get};`;
    return `const ${clause} = ${get};`;
  });
}

export async function loadExtension(stubs) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cvd-gnome-new-'));
  fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}');
  for (const f of fs.readdirSync(SRC).filter((n) => n.endsWith('.js')))
    fs.writeFileSync(path.join(tmp, f), rewriteImports(fs.readFileSync(path.join(SRC, f), 'utf8')));
  globalThis.__CVD_STUBS__ = stubs;
  const load = (name) => import(pathToFileURL(path.join(tmp, name)).href);
  return { load, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }), tmp };
}

// ------------------------------------------------------------------ 模擬の部品
class Signals {
  constructor() { this._h = new Map(); this._next = 1; }
  connect(sig, fn) { const id = this._next++; if (!this._h.has(sig)) this._h.set(sig, new Map()); this._h.get(sig).set(id, fn); return id; }
  disconnect(id) { for (const m of this._h.values()) m.delete(id); }
  emit(sig, ...args) { for (const fn of [...(this._h.get(sig)?.values() ?? [])]) fn(this, ...args); }
}

// api: 'legacy'(GNOME 45-50) | 'snippet'(GNOME 51+)
export function makeStubs({ api = 'snippet', settings = null } = {}) {
  const world = { timers: [], now: 0, nextTimer: 1, stage: null, statusArea: new Map(), buttons: [], clones: [], effectsCreated: [] };

  // ---- GLib(手動で進められるタイマー)
  const GLib = {
    PRIORITY_DEFAULT: 0, SOURCE_REMOVE: false,
    timeout_add(prio, ms, fn) { const id = world.nextTimer++; world.timers.push({ id, due: world.now + ms, fn }); return id; },
    source_remove(id) { const i = world.timers.findIndex((t) => t.id === id); if (i >= 0) world.timers.splice(i, 1); },
  };
  world.advance = (ms) => { world.now += ms; for (;;) { const t = world.timers.filter((x) => x.due <= world.now).sort((a, b) => a.due - b.due)[0]; if (!t) break; world.timers.splice(world.timers.indexOf(t), 1); t.fn(); } };

  // ---- GObject: 親に無い vfunc を定義したクラスの登録は失敗する
  const allowed = new Set(['vfunc_paint_target', api === 'legacy' ? 'vfunc_get_static_shader_source' : 'vfunc_get_static_snippet']);
  const GObject = { registerClass(cls) {
    for (let c = cls; c && c.prototype; c = Object.getPrototypeOf(c))
      for (const k of Object.getOwnPropertyNames(c.prototype))
        if (k.startsWith('vfunc_') && !allowed.has(k)) throw new Error(`Could not find definition of virtual function ${k} (${c.name})`);
    return cls; } };

  // ---- Clutter
  class ShaderEffect { constructor(...a) { this.calls = {}; this.repaints = 0; this.painted = 0; this._init(...a); world.effectsCreated.push(this); }
    _init() {} queue_repaint() { this.repaints++; } set_uniform_value(n, v) { this.calls[n] = v; } vfunc_paint_target() { this.painted++; } }
  if (api === 'legacy') ShaderEffect.prototype.set_shader_source = function (s) { this.src = s; this.atInit = { ...this._uniforms }; };
  class Clone { constructor(props) { Object.assign(this, props); this.effects = []; this.destroyed = false; this.hiddenFromPick = false; world.clones.push(this); }
    add_effect(e) { this.effects.push(e); } remove_effect(e) { this.effects = this.effects.filter((x) => x !== e); } destroy() { this.destroyed = true; } }
  const Clutter = { ShaderEffect, Clone };

  // ---- Cogl(51 の Snippet API)
  const Cogl = api === 'legacy' ? {} : { SnippetHook: { FRAGMENT: 1 }, Snippet: { new: (hook, decl, post) => ({ hook, declarations: decl, post, set_replace(b) { this.body = b; } }) } };

  // ---- Shell(ステージ)
  world.stage = { children: [], add_child(c) { this.children.push(c); }, remove_child(c) { this.children = this.children.filter((x) => x !== c); } };
  const Shell = { util_set_hidden_from_pick(a, b) { a.hiddenFromPick = b; }, Global: { get: () => ({ stage: world.stage }) } };

  // ---- St / Gio
  class Icon { constructor(props) { Object.assign(this, props); this.opacity = 255; } }
  const St = { Icon };
  const Gio = { icon_new_for_string: (p) => ({ path: p }) };

  // ---- メニュー部品(意地悪: プログラムからの設定でも信号を出す)
  class Item extends Signals { constructor(text, params = {}) { super(); this.label = { text: text ?? '' }; this.params = params; this.visible = true; this.sensitive = true; this.ornament = 'none'; this.children = []; }
    setSensitive(b) { this.sensitive = b; } setOrnament(o) { this.ornament = o; } add_child(c) { this.children.push(c); } }
  class SwitchItem extends Item { constructor(text, active) { super(text); this.state = active; }
    setToggleState(b) { this.state = b; this.emit('toggled', b); }
    userToggle() { this.state = !this.state; this.emit('toggled', this.state); } }
  class SeparatorItem extends Signals { constructor() { super(); this.visible = true; } }
  class Menu { constructor() { this.items = []; } addMenuItem(i) { this.items.push(i); } }
  const PopupMenu = { PopupMenuItem: Item, PopupBaseMenuItem: Item, PopupSwitchMenuItem: SwitchItem, PopupSeparatorMenuItem: SeparatorItem, Ornament: { NONE: 'none', DOT: 'dot', CHECK: 'check' } };
  class Slider extends Signals { constructor(v) { super(); this._value = v; this.reactive = true; this.x_expand = false; }
    get value() { return this._value; } set value(v) { this._value = v; this.emit('notify::value'); }   // 意地悪: 設定でも信号を出す
    userMove(v) { this._value = v; this.emit('notify::value'); } }
  class Button extends Signals { constructor(...a) { super(); this._init(...a); world.buttons.push(this); }
    _init(align, name) { this.alignment = align; this.nameText = name; this.menu = new Menu(); this.children = []; this.destroyed = false; }
    add_child(c) { this.children.push(c); } destroy() { this.destroyed = true; this.emit('destroy'); } }

  const Main = { uiGroup: { name: 'uiGroup' }, panel: { addToStatusArea(role, button) { world.statusArea.set(role, button); } } };
  class Extension { constructor() { this.uuid = 'cvd-filter@local'; this.path = '/ext/cvd-filter@local'; this._baseSettings = settings; } getSettings() { return this._baseSettings; } }

  const stubs = {
    'gi://GLib': GLib, 'gi://GObject': GObject, 'gi://Clutter': Clutter, 'gi://Cogl': Cogl, 'gi://Shell': Shell, 'gi://St': St, 'gi://Gio': Gio,
    'resource:///org/gnome/shell/ui/main.js': Main,
    'resource:///org/gnome/shell/ui/panelMenu.js': { Button },
    'resource:///org/gnome/shell/ui/popupMenu.js': PopupMenu,
    'resource:///org/gnome/shell/ui/slider.js': { Slider },
    'resource:///org/gnome/shell/extensions/extension.js': { Extension, gettext: (s) => s },
  };
  return { stubs, world };
}

// ------------------------------------------------------------------ 模擬の GSettings(範囲・選択肢の検査つき)
export class FakeSettings extends Signals {
  // defer: true なら、'changed' を、書き込みの直後でなく、flush() のときにまとめて出す(遅れて届く通知)
  constructor(initial = {}, { defer = false } = {}) {
    super(); this.defer = defer; this.queue = []; this.writes = [];
    this.values = { enabled: false, kind: 'deutan', mode: 'correct', strength: 60, saturation: 100, severity: 100, ...initial };
    this.rules = { kind: ['protan', 'deutan', 'tritan'], mode: ['correct', 'simulate'], strength: [0, 100], saturation: [50, 150], severity: [0, 100] };
  }
  get_boolean(k) { return this.values[k]; } get_string(k) { return this.values[k]; } get_int(k) { return this.values[k]; }
  _set(k, v) {
    const r = this.rules[k];
    if (r && Array.isArray(r) && typeof v === 'number' && (v < r[0] || v > r[1])) return false;          // GSettings は範囲外を拒否する
    if (r && typeof v === 'string' && !r.includes(v)) return false;                                       // 選択肢にない値も拒否する
    if (this.values[k] === v) return true;
    this.values[k] = v; this.writes.push([k, v]);
    if (this.defer) this.queue.push(k); else this.emit('changed', k);
    return true;
  }
  set_boolean(k, v) { return this._set(k, v); } set_string(k, v) { return this._set(k, v); } set_int(k, v) { return this._set(k, v); }
  rawSet(k, v) { this.values[k] = v; this.emit('changed', k); }         // 検査をすり抜ける(壊れた値のテスト用)
  flush() { while (this.queue.length) this.emit('changed', this.queue.shift()); }
}
