/*
 * CVD Filter -- a Cinnamon applet that applies a color vision deficiency filter to the whole screen.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 *
 * The color math lives in CvdCore.js (shared with the GNOME Shell extension and the KDE tool). This
 * applet only decides *when* to compute and *where* to show it:
 *
 *   state (enabled, kind, mode, strength, saturation)
 *     -> CvdCore.buildMatrixAuto()  -> 3x3 matrix
 *     -> CvdShaderEffect on Main.uiGroup (nine float uniforms; the shader never changes)
 *
 * Written from the Cinnamon applet / xlet-settings documentation and its own design. It does not use
 * code from the "Color-blind Filters" applet of Cinnamon Spices.
 */

const Applet = imports.ui.applet;
const Gettext = imports.gettext;
const Main = imports.ui.main;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const {Clutter, GLib, GObject} = imports.gi;

const EFFECT_NAME = 'cvd-filter';
const SAVE_DELAY_MS = 300;          // sliders are saved this long after the last movement
const SETTING_KEYS = ['enabled', 'kind', 'mode', 'strength', 'saturation', 'severity'];

const KINDS = [
  ['protan', 'Protanopia / Protanomaly (red)'],
  ['deutan', 'Deuteranopia / Deuteranomaly (green)'],
  ['tritan', 'Tritanopia / Tritanomaly (blue)'],
];

let UUID = null;

function _(text) {
  const own = Gettext.dgettext(UUID, text);
  return own !== text ? own : Gettext.gettext(text);
}

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

// The shared core is a module of the applet folder. Cinnamon 5.4+ offers require(); older versions
// (and the case where require() can't find it) go through the applet manager.
function loadCore(uuid) {
  if (typeof require !== 'undefined') {
    try {
      return require('CvdCore');
    } catch (e) {
      // fall through to the older mechanism
    }
  }
  return imports.ui.appletManager.applets[uuid].CvdCore;
}

// ---------------------------------------------------------------------------------------------
// The shader effect: one fixed fragment shader, nine uniforms (the matrix).
// ---------------------------------------------------------------------------------------------

const CvdShaderEffect = GObject.registerClass(
    {
      // GType names must be unique; a restarted Cinnamon may load this file again.
      GTypeName: `CvdFilterEffect_${Math.random().toString(36).slice(2)}`,
    },
    class CvdShaderEffect extends Clutter.ShaderEffect {
      _init(core) {
        super._init();
        this._core = core;
        // start as the identity so that the very first frame is never black
        this._uniforms = core.matrixUniforms(core.buildMatrix({preset: 'identity'}));
        this._source = core.glslFullSource();
        this.set_shader_source(this._source);
      }

      setMatrix(matrix) {
        this._uniforms = this._core.matrixUniforms(matrix);
        this.queue_repaint();
      }

      vfunc_get_static_shader_source() {
        return this._source;
      }

      vfunc_paint_target(...args) {
        this.set_uniform_value('tex', 0);
        for (const name in this._uniforms)
          this.set_uniform_value(name, this._uniforms[name]);
        super.vfunc_paint_target(...args);
      }
    });

// ---------------------------------------------------------------------------------------------
// The applet
// ---------------------------------------------------------------------------------------------

class CvdFilterApplet extends Applet.IconApplet {
  constructor(metadata, orientation, panelHeight, instanceId) {
    super(orientation, panelHeight, instanceId);

    this._core = loadCore(metadata.uuid);
    this._effect = null;
    this._saveTimer = 0;
    this._writing = false;
    this._syncingUi = false;

    this.setAllowedLayout(Applet.AllowedLayout.BOTH);
    this._setIcon(`${metadata.path}/icons/cvd-filter-symbolic.svg`);

    this._bindSettings(metadata.uuid, instanceId);
    this._state = this._readSettings();
    this._persisted = Object.assign({}, this._state);

    this._buildMenu(orientation);
    this._render();
  }

  // ---- settings -------------------------------------------------------------------------------

  _bindSettings(uuid, instanceId) {
    this._settings = new Settings.AppletSettings(this, uuid, instanceId);
    for (const key of SETTING_KEYS) {
      this._settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, `cfg_${key}`,
                                  `cfg_${key}`, () => this._onSettingsChanged(), null);
    }
  }

  // The stored values, made safe: anything unexpected falls back to the default.
  _readSettings() {
    const kinds = KINDS.map(([id]) => id);
    return {
      enabled: this.cfg_enabled === true,
      kind: kinds.includes(this.cfg_kind) ? this.cfg_kind : 'deutan',
      mode: this.cfg_mode === 'simulate' ? 'simulate' : 'correct',
      strength: clamp(Math.round(Number(this.cfg_strength)) || 0, 0, 100),
      saturation: clamp(Math.round(Number(this.cfg_saturation)) || 100, 50, 150),
      severity: Number.isFinite(Math.round(Number(this.cfg_severity))) ?
          clamp(Math.round(Number(this.cfg_severity)), 0, 100) : 100,
    };
  }

  // Called for every settings change, including the echo of our own writes. Our own writes leave
  // the stored values equal to what we last wrote, so only a real change from outside (the settings
  // window) differs, and only then is the state replaced.
  _onSettingsChanged() {
    if (this._writing)           // our own write is in progress: the stored values are only partly updated
      return;
    const stored = this._readSettings();
    if (this._sameState(stored, this._persisted))
      return;
    this._state = stored;
    this._persisted = Object.assign({}, stored);
    this._render();
  }

  _sameState(a, b) {
    return SETTING_KEYS.every((key) => a[key] === b[key]);
  }

  // Writing to the settings is delayed while a slider is being moved.
  _schedulePersist() {
    if (this._saveTimer)
      GLib.source_remove(this._saveTimer);
    this._saveTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SAVE_DELAY_MS, () => {
      this._saveTimer = 0;
      this._persistNow();
      return GLib.SOURCE_REMOVE;
    });
  }

  _persistNow() {
    const state = this._state;
    this._persisted = Object.assign({}, state);   // before writing, so the echo is recognised
    this._writing = true;
    try {
      for (const key of SETTING_KEYS)
        this[`cfg_${key}`] = state[key];
    } finally {
      this._writing = false;
    }
  }

  // ---- state changes --------------------------------------------------------------------------

  _update(patch) {
    const next = Object.assign({}, this._state, patch);
    if (this._sameState(next, this._state))
      return;
    this._state = next;
    this._render();
    this._schedulePersist();
  }

  _render() {
    this._applyEffect();
    this._syncMenu();
    this._syncPanel();
  }

  // ---- the effect -----------------------------------------------------------------------------

  _matrix() {
    const state = this._state;
    if (state.mode === 'simulate') {       // preview: how this color vision sees the screen
      return this._core.buildMatrixAuto({
        preset: state.kind,
        mode: 'simulate',
        strength: state.severity / 100,
        sat: 1,
      });
    }
    return this._core.buildMatrixAuto({    // the correction itself
      preset: state.kind,
      mode: 'correct',
      strength: state.strength / 100,
      sat: state.saturation / 100,
      method: 'axis',
    });
  }

  _applyEffect() {
    if (!this._state.enabled) {
      this._detachEffect();
      return;
    }
    if (!this._effect)
      this._effect = new CvdShaderEffect(this._core);
    this._effect.setMatrix(this._matrix());

    const attached = Main.uiGroup.get_effect(EFFECT_NAME);
    if (attached === this._effect)
      return;
    if (attached)
      Main.uiGroup.remove_effect_by_name(EFFECT_NAME);
    Main.uiGroup.add_effect_with_name(EFFECT_NAME, this._effect);
  }

  _detachEffect() {
    if (Main.uiGroup.get_effect(EFFECT_NAME))
      Main.uiGroup.remove_effect_by_name(EFFECT_NAME);
  }

  // ---- the menu -------------------------------------------------------------------------------

  // The menu has two parts: the correction itself (filter, type, strength, saturation) on top and, below
  // a separator, the preview. In the preview the screen shows how the chosen color vision sees it.
  _buildMenu(orientation) {
    this.menuManager = new PopupMenu.PopupMenuManager(this);
    this.menu = new Applet.AppletPopupMenu(this, orientation);
    this.menuManager.addMenu(this.menu);

    // -- the correction --
    this._enabledItem = new PopupMenu.PopupSwitchMenuItem(_('Filter'), this._state.enabled);
    this._enabledItem.connect('toggled', (item) => {
      if (!this._syncingUi)
        this._update({enabled: item.state});
    });
    this.menu.addMenuItem(this._enabledItem);

    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    this._kindItems = KINDS.map(([id, title]) => {
      const item = new PopupMenu.PopupMenuItem(title);
      item.connect('activate', () => this._update({kind: id}));
      this.menu.addMenuItem(item);
      return {id, title, item};
    });

    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    this._strengthRow = this._addSliderRow((fraction) => {
      this._update({strength: Math.round(fraction * 100)});
    });
    this._saturationRow = this._addSliderRow((fraction) => {
      this._update({saturation: 50 + Math.round(fraction * 100)});
    });

    // -- the preview --
    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    this._previewHeader = new PopupMenu.PopupMenuItem(_('Preview'), {reactive: false});
    this.menu.addMenuItem(this._previewHeader);

    this._modeItem = new PopupMenu.PopupSwitchMenuItem(_('Simulate this color vision'),
                                                       this._state.mode === 'simulate');
    this._modeItem.connect('toggled', (item) => {
      if (!this._syncingUi)
        this._update({mode: item.state ? 'simulate' : 'correct'});
    });
    this.menu.addMenuItem(this._modeItem);

    this._severityRow = this._addSliderRow((fraction) => {
      this._update({severity: Math.round(fraction * 100)});
    });
  }

  // A caption above a slider. The caption is a menu item that can't be clicked.
  _addSliderRow(onMove) {
    const caption = new PopupMenu.PopupMenuItem('', {reactive: false});
    const slider = new PopupMenu.PopupSliderMenuItem(0);
    slider.connect('value-changed', (item, value) => {
      if (!this._syncingUi)
        onMove(value);
    });
    this.menu.addMenuItem(caption);
    this.menu.addMenuItem(slider);
    return {caption, slider};
  }

  // Bring every menu item in line with the state. The items fire signals when they are set from
  // here, so _syncingUi keeps those signals from being taken as the user's input.
  _syncMenu() {
    const state = this._state;
    const previewing = state.mode === 'simulate';
    this._syncingUi = true;
    try {
      this._enabledItem.setToggleState(state.enabled);
      this._modeItem.setToggleState(previewing);

      for (const {id, title, item} of this._kindItems)
        item.label.set_text(`${id === state.kind ? '\u25CF' : '\u25CB'}  ${_(title)}`);

      this._strengthRow.caption.label.set_text(`${_('Strength')}: ${state.strength}%`);
      this._strengthRow.slider.setValue(state.strength / 100);
      this._saturationRow.caption.label.set_text(`${_('Saturation')}: ${state.saturation}%`);
      this._saturationRow.slider.setValue((state.saturation - 50) / 100);

      // while previewing, the correction is not on screen: its sliders are dimmed
      for (const row of [this._strengthRow, this._saturationRow])
        row.slider.setSensitive(!previewing);

      this._severityRow.caption.label.set_text(`${_('Severity')}: ${state.severity}%`);
      this._severityRow.slider.setValue(state.severity / 100);
      this._severityRow.caption.actor.visible = previewing;
      this._severityRow.slider.actor.visible = previewing;
    } finally {
      this._syncingUi = false;
    }
  }

  // ---- the panel ------------------------------------------------------------------------------

  _setIcon(path) {
    try {
      this.set_applet_icon_symbolic_path(path);
    } catch (e) {
      this.set_applet_icon_symbolic_name('preferences-color-symbolic');
    }
  }

  _syncPanel() {
    const state = this._state;
    this.actor.opacity = state.enabled ? 255 : 120;
    if (!state.enabled) {
      this.set_applet_tooltip(_('CVD Filter: off'));
      return;
    }
    const kind = KINDS.find(([id]) => id === state.kind)[1];
    const detail = state.mode === 'simulate' ?
        `${_('preview')}, ${_('Severity')} ${state.severity}%` :
        `${_('correction')}, ${state.strength}%`;
    this.set_applet_tooltip(`${_('CVD Filter')}: ${_(kind)}, ${detail}`);
  }

  // ---- Cinnamon callbacks ---------------------------------------------------------------------

  on_applet_clicked() {
    this.menu.toggle();
  }

  on_applet_removed_from_panel() {
    if (this._saveTimer) {       // don't lose a slider movement made just before removal
      GLib.source_remove(this._saveTimer);
      this._saveTimer = 0;
      this._persistNow();
    }
    this._detachEffect();
    this._settings.finalize();
  }
}

function main(metadata, orientation, panelHeight, instanceId) {
  UUID = metadata.uuid;
  Gettext.bindtextdomain(UUID, `${GLib.get_home_dir()}/.local/share/locale`);
  return new CvdFilterApplet(metadata, orientation, panelHeight, instanceId);
}
