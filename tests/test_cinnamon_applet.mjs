// SPDX-License-Identifier: GPL-2.0-or-later
import vm from 'node:vm';
import fs from 'node:fs';
// node tests/test_cinnamon_applet.mjs [applet.js] [sync,none,deferred,lag]
// Cinnamon の部品を模擬して、フィルターの切り替え・オン/オフ・スライダー・設定画面からの変更を、
// 設定の保存が「すぐ・遅れて・反映されない」場合も含めて確かめる(1回のクリックで切り替わること)。
const dir = new URL('../cinnamon/', import.meta.url).pathname;
let fails = 0; const check = (ok, msg) => { if (!ok) { fails++; console.log('  FAIL:', msg); } };

function makeEnv(mode, file='applet.js') {   // mode: 'sync' | 'none' | 'deferred'
  const queue = [];
  const uiGroup = { effects: new Map(),
    get_effect(n) { return this.effects.get(n) || null; },
    add_effect_with_name(n, e) { if (this.effects.has(n)) throw new Error('duplicate effect name ' + n); this.effects.set(n, e); },
    remove_effect_by_name(n) { this.effects.delete(n); } };
  class Item { constructor(t){ this.label={text:t,set_text(x){this.text=x;}}; this.handlers={}; this.actor={visible:true,hide(){this.visible=false;}}; this.visible=true; this.state=false; this.value=0; this.ornament=null; this.sensitive=true; }
    connect(sig, fn){ this.handlers[sig]=fn; } setOrnament(o){this.ornament=o;} setActive(){} setSensitive(b){this.sensitive=b;}
    setValue(v){ this.value=v; } setToggleState(b){ this.state=b; } }
  class SubMenu extends Item { constructor(t){ super(t); this.menu={addMenuItem(){}}; } }
  class Menu { constructor(){ this.isOpen=false; } toggle(){ this.isOpen=!this.isOpen; } addMenuItem(){} }
  const schemaDefault = { filter_active:true, filter_strength:60, filter_saturation:100, category:'corrections',
    color_corrections:'DeuteranopiaCorrection', color_simulations:'DeuteranopiaSimulation', inversions:'LightnessInversion', other:'Desaturation' };
  const persisted = { ...schemaDefault };
  let store = { ...schemaDefault };           // アプレットから見える値(最新の AppletSettings のもの)
  class AppletSettings { constructor(app){ this.app=app; this.cbs={}; if (mode==='lag') this.local={...persisted}; else this.local=null; }
    bindProperty(dir, key, prop, cb){ const self=this; this.cbs[key]=cb;
      const src = () => (self.local || store);
      Object.defineProperty(this.app, prop, { configurable:true, get(){ return src()[key]; },
        set(v){ const t=src(); if (t[key]===v) return; t[key]=v;
          if (mode==='lag') { queue.push(()=>{ persisted[key]=v; }); store = t; }   // 保存は後から反映される
          if (mode==='sync') cb.call(self.app, v); else if (mode==='deferred') queue.push(()=>cb.call(self.app, v)); } }); }
    finalize(){} }
  const Applet = { TextIconApplet: class { constructor(){ this.tooltip=''; this.icon=''; } set_applet_tooltip(t){this.tooltip=t;} set_applet_icon_path(p){this.icon=p;} setAllowedLayout(){} },
    AllowedLayout:{BOTH:1}, AppletPopupMenu: Menu };
  const PopupMenu = { PopupMenuManager: class { addMenu(){} }, PopupSwitchMenuItem: class extends Item { constructor(t,s){ super(t); this.state=s; } },
    PopupSliderMenuItem: class extends Item {}, PopupMenuItem: Item, PopupSubMenuMenuItem: SubMenu, PopupSeparatorMenuItem: class {},
    OrnamentType: {NONE:0, DOT:1} };
  const imports = { ui:{ applet:Applet, main:{uiGroup}, popupMenu:PopupMenu, settings:{AppletSettings, BindingDirection:{BIDIRECTIONAL:1}}, slider:{} },
    gettext:{ bindtextdomain(){}, dgettext(d,s){return s;} }, lang:{ bind:(o,f)=>(...a)=>f.apply(o,a) },
    gi:{ GLib:{ get_home_dir:()=> '/home/test' }, St:{},
         GObject:{ registerClass:(m,c)=>c||m },
         Clutter:{ ShaderEffect: class { constructor(...a){ this.calls={}; this.n=0; this._init(...a); } _init(){} set_shader_source(){} set_uniform_value(n,v){this.calls[n]=v;} queue_repaint(){this.n++;} vfunc_paint_target(){} },
                   DesaturateEffect: class { constructor(...a){ this.n=0; this._init(...a); } _init(){} queue_repaint(){this.n++;} } } } };
  const sandbox = { imports, console, Math };
  vm.createContext(sandbox);
  // Shaders / CvdCore を旧式モジュールとして読み込む(applet.js の require 経路)
  const load = (f, extra='') => { const ctx = { imports, Math, console }; vm.createContext(ctx); vm.runInContext(fs.readFileSync(dir+f,'utf8')+extra, ctx); return ctx; };
  const CvdCore = load('CvdCore.js'); const Shaders = load('Shaders.js', '\nthis.__all={DesaturateEffect,InversionEffect,ColorMixerEffect,DaltonismEffect,CvdMatrixEffect};');
  sandbox.require = n => ({ Shaders: Object.assign({}, Shaders.__all), CvdCore })[n];
  vm.runInContext(fs.readFileSync(dir+file,'utf8')+'\nthis.main=main;', sandbox);
  const app = sandbox.main({ uuid:'color-blind-filters@rcalixte', path:'/tmp' }, 0, 30, 1);
  return { app, uiGroup, get store(){ return store; }, flush(){ while(queue.length) queue.shift()(); } };
}

function click(env, name) { const it = env.app._menuItems.get(name); it.handlers.activate(it, {}); env.flush(); }

const FILE = process.argv[2] || 'applet.js'; const MODES = (process.argv[3] || 'sync,none,deferred,lag').split(',');
for (const mode of MODES) {
  fails = 0; console.log(`\n=== ${FILE} / 設定の方式: ${mode} ===`);
  const env = makeEnv(mode, FILE); const {app, uiGroup} = env; const S = () => env.store;
  check(uiGroup.effects.size === 1, '起動時にエフェクトが1つ付く');
  check(app._activeData.name === 'DeuteranopiaCorrection', '起動時のフィルターが設定どおり');
  const seq = [ ['UnifiedDeuteranopiaCorrection','CvdMatrixEffect'], ['DeuteranopiaCorrection','DaltonismEffect'], ['ProtanopiaSimulation','DaltonismEffect'],
    ['UnifiedProtanopiaCorrection','CvdMatrixEffect'], ['LightnessInversion','InversionEffect'], ['UnifiedTestGray','CvdMatrixEffect'], ['Desaturation','DesaturateEffect'], ['UnifiedDeuteranopiaCorrection','CvdMatrixEffect'] ];
  for (const [name, cls] of seq) {
    click(env, name);                       // ★1回のクリックで切り替わるか
    const eff = uiGroup.get_effect('color-blind-filters');
    check(app._activeData.name === name, `1回のクリックで ${name} に切り替わる (実際: ${app._activeData.name})`);
    check(eff && eff.constructor.name === cls || (eff && cls==='DesaturateEffect'), `${name}: 付いたエフェクトが ${cls}`);
    check(uiGroup.effects.size === 1, `${name}: エフェクトは常に1つ`);
    const key = { corrections:'color_corrections', simulations:'color_simulations', inversions:'inversions', other:'other' }[S().category];
    check(S()[key] === name, `${name}: 設定に保存される (category=${S().category})`);
    check(app._activeItem.ornament === 1, `${name}: 選択中の印が付く`);
    check(app._switch.label.text.replace(/ /g,'') === name, `${name}: スイッチの表示名が更新される (${app._switch.label.text})`);
  }
  // 同じ統一フィルター間の切り替えで、エフェクトを再利用し行列を更新する
  click(env,'UnifiedDeuteranopiaCorrection'); const e1 = uiGroup.get_effect('color-blind-filters'); const m1 = JSON.stringify(e1._uniforms);
  click(env,'UnifiedProtanopiaCorrection'); const e2 = uiGroup.get_effect('color-blind-filters'); const m2 = JSON.stringify(e2._uniforms);
  console.log('  (参考) 統一フィルター間: 同一オブジェクト=' + (e1 === e2) + ' 行列が違う=' + (m1 !== m2));
  check(m1 !== m2 && e1.constructor.name === e2.constructor.name, '統一フィルター間: 行列が切り替わる');
  // スライダー
  const before = JSON.stringify(e2._uniforms);
  app._strengthMenuItem.value = 0.3; app._updateSlider(app._strengthMenuItem, 0.3); env.flush();
  check(S().filter_strength === 30 && JSON.stringify(uiGroup.get_effect('color-blind-filters')._uniforms) !== before, '強度スライダーで行列が更新される');
  app._satMenuItem.value = 0.8; app._updateSaturation(app._satMenuItem, 0.8); env.flush();
  check(S().filter_saturation === 130, '彩度スライダーが設定に保存される');
  // オン・オフ
  app._switch.state = false; app._switch.handlers.toggled(); env.flush();
  check(uiGroup.effects.size === 0 && S().filter_active === false, 'オフでエフェクトが外れる');
  click(env, 'UnifiedDeuteranopiaCorrection');
  check(uiGroup.effects.size === 0 && app._activeData.name === 'UnifiedDeuteranopiaCorrection', 'オフのまま切り替えても付かない・選択は更新される');
  app._switch.state = true; app._switch.handlers.toggled(); env.flush();
  check(uiGroup.effects.size === 1 && uiGroup.get_effect('color-blind-filters').constructor.name === 'CvdMatrixEffect', 'オンで選択中のフィルターが付く');
  // 設定画面からの変更(アプレット外から)
  S().category = 'simulations'; S().color_simulations = 'UnifiedTritanopiaSimulation'; app._onSettingChanged(); env.flush();
  check(app._activeData.name === 'UnifiedTritanopiaSimulation' && uiGroup.effects.size === 1, '設定画面からの変更が反映される');
  console.log(fails === 0 ? '  → 全て合格' : `  → 失敗 ${fails} 件`);
}
process.exit(fails ? 1 : 0);
