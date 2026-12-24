/*
 * Color-blind Filters (Cinnamon applet) -- modified version
 *
 * Based on the "Color-blind Filters" applet by rcalixte
 * (cinnamon-spices-applets, UUID color-blind-filters@rcalixte), which was itself
 * adapted from the Colorblind Filters GNOME Shell extension by George dH
 * (https://github.com/G-dH/gnome-colorblind-filters, GPL-3.0).
 *
 * Modified:
 *  - "Unified" filters that share one color-correction core with the GNOME
 *    extension and the KDE tool (CvdCore.js): a luminance-preserving correction,
 *    gamut compression and automatic saturation compensation.
 *  - A saturation slider and setting (filter_saturation).
 *  - Settings and the menu are created once instead of on every action, which
 *    fixes filters needing two clicks to switch.
 *
 * See NOTICE.md in the package for licensing and credits.
 */

const Applet = imports.ui.applet;
const Gettext = imports.gettext;
const Lang = imports.lang;
const Main = imports.ui.main;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const Slider = imports.ui.slider;
const {GLib, St} = imports.gi;

const UUID = 'color-blind-filters@rcalixte';
let Shaders, CvdCore;
if (typeof require !== 'undefined') {
  Shaders = require('Shaders');
  CvdCore = require('CvdCore');
} else {
  const AppletDir = imports.ui.appletManager.applets[UUID];
  Shaders = AppletDir.Shaders;
  CvdCore = AppletDir.CvdCore;
}

// l10n/translation support
Gettext.bindtextdomain(UUID, GLib.get_home_dir() + '/.local/share/locale');

function _(str) { return Gettext.dgettext(UUID, str); }

class CBApplet extends Applet.TextIconApplet {
  constructor(metadata, orientation, panel_height, instance_id) {
    super(orientation, panel_height, instance_id);

    this.metadata = metadata;
    this.orientation = orientation;
    this.instance_id = instance_id;
    this._filterName = 'color-blind-filters';
    this._switching = false;

    // Settings and the menu are created once. (They used to be re-created on
    // every action, which left stale menus/settings objects behind and let a
    // click act on a menu that had already been replaced.)
    this._getEffects();
    this._bindSettings();
    this._buildMenu();
    this._resolveActive();
    this.setAllowedLayout(Applet.AllowedLayout.BOTH);
    this._refreshUI();

    this._activeEffect = this._activeData.effect(this._getProperties());
    if (this.filter_active)
      this._addEffect(this._activeEffect);
  }

  _bindSettings() {
    this.settings =
        new Settings.AppletSettings(this, this.metadata.uuid, this.instance_id);
    this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL,
                               'filter_active', 'filter_active',
                               this._switchToggled, null);

    this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL,
                               'filter_strength', 'filter_strength',
                               this._updateSlider, null);

    this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL,
                               'filter_saturation', 'filter_saturation',
                               this._updateSaturation, null);

    this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL,
                               'category', 'category', this._onSettingChanged,
                               null);

    this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL,
                               'color_corrections', 'color_corrections',
                               this._onSettingChanged, null);

    this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL,
                               'color_simulations', 'color_simulations',
                               this._onSettingChanged, null);

    this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL,
                               'inversions', 'inversions', this._onSettingChanged,
                               null);

    this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, 'other',
                               'other', this._onSettingChanged, null);
  }

  // The active filter, as named by the settings.
  _resolveActive() {
    let effectName;
    switch (this.category) {
    case 'corrections':
      effectName = this.color_corrections;
      break;
    case 'simulations':
      effectName = this.color_simulations;
      break;
    case 'inversions':
      effectName = this.inversions;
      break;
    case 'other':
      effectName = this.other;
      break;
    }
    let item = this._menuItems.get(effectName) ||
        this._menuItems.get('DeuteranopiaCorrection');
    this._activeItem = item;
    this._activeData = item._effect;
  }

  // Everything the user sees that depends on the active filter.
  _refreshUI() {
    let displayName =
        this._activeData.name.replace(/([a-z])([A-Z])/g, '$1 $2').trim();
    if (this._switch.label)
      this._switch.label.set_text(displayName);
    this._updatePanel();
    this._setOrnament();
  }

  _buildMenu() {
    this.menuManager = new PopupMenu.PopupMenuManager(this);
    this.popupMenu = new Applet.AppletPopupMenu(this, this.orientation);
    this.menuManager.addMenu(this.popupMenu);

    this._menuItems = new Map();

    this._switch = new PopupMenu.PopupSwitchMenuItem('', this.filter_active);
    this._switch.connect('toggled', Lang.bind(this, function() {
      this.filter_active = this._switch.state;
      this._switchToggled(this.filter_active);
    }));

    this._strengthMenuItem = new PopupMenu.PopupSliderMenuItem(0);
    this._strengthMenuItem.setValue(this.filter_strength / 100);
    this._strengthMenuItem.connect('value-changed',
                                   Lang.bind(this, this._updateSlider));

    let correctionsExpander =
        new PopupMenu.PopupSubMenuMenuItem(_('Color Blindness - Corrections'));

    let protanItem =
        new PopupMenu.PopupMenuItem(_('Protanopia Correction'), false);
    protanItem._effect = this.Effects.ProtanopiaCorrection;
    protanItem.connect('activate', Lang.bind(this, this._switchFilter));
    this._menuItems.set('ProtanopiaCorrection', protanItem);

    let protanTurboItem =
        new PopupMenu.PopupMenuItem(_('Protanopia High Contrast'), false);
    protanTurboItem._effect = this.Effects.ProtanopiaCorrectionHighContrast;
    protanTurboItem.connect('activate', Lang.bind(this, this._switchFilter));
    this._menuItems.set('ProtanopiaCorrectionHighContrast', protanTurboItem);

    let deuterItem =
        new PopupMenu.PopupMenuItem(_('Deuteranopia Correction'), false);
    deuterItem._effect = this.Effects.DeuteranopiaCorrection;
    deuterItem.connect('activate', Lang.bind(this, this._switchFilter));
    this._menuItems.set('DeuteranopiaCorrection', deuterItem);

    let deuterTurboItem =
        new PopupMenu.PopupMenuItem(_('Deuteranopia High Contrast'), false);
    deuterTurboItem._effect = this.Effects.DeuteranopiaCorrectionHighContrast;
    deuterTurboItem.connect('activate', Lang.bind(this, this._switchFilter));
    this._menuItems.set('DeuteranopiaCorrectionHighContrast', deuterTurboItem);

    let tritanItem =
        new PopupMenu.PopupMenuItem(_('Tritanopia Correction'), false);
    tritanItem._effect = this.Effects.TritanopiaCorrection;
    tritanItem.connect('activate', Lang.bind(this, this._switchFilter));
    this._menuItems.set('TritanopiaCorrection', tritanItem);

    let simulationsExpander =
        new PopupMenu.PopupSubMenuMenuItem(_('Color Blindness - Simulations'));

    let protanSimulItem =
        new PopupMenu.PopupMenuItem(_('Protanopia Simulation'), false);
    protanSimulItem._effect = this.Effects.ProtanopiaSimulation;
    protanSimulItem.connect('activate', Lang.bind(this, this._switchFilter));
    this._menuItems.set('ProtanopiaSimulation', protanSimulItem);

    let deuterSimulItem =
        new PopupMenu.PopupMenuItem(_('Deuteranopia Simulation'), false);
    deuterSimulItem._effect = this.Effects.DeuteranopiaSimulation;
    deuterSimulItem.connect('activate', Lang.bind(this, this._switchFilter));
    this._menuItems.set('DeuteranopiaSimulation', deuterSimulItem);

    let tritanSimulItem =
        new PopupMenu.PopupMenuItem(_('Tritanopia Simulation'), false);
    tritanSimulItem._effect = this.Effects.TritanopiaSimulation;
    tritanSimulItem.connect('activate', Lang.bind(this, this._switchFilter));
    this._menuItems.set('TritanopiaSimulation', tritanSimulItem);

    let inversionsExpander =
        new PopupMenu.PopupSubMenuMenuItem(_('Inversions'));

    let lightnessInversionItem =
        new PopupMenu.PopupMenuItem(_('Lightness Inversion'), false);
    lightnessInversionItem._effect = this.Effects.LightnessInversion;
    lightnessInversionItem.connect('activate',
                                   Lang.bind(this, this._switchFilter));
    this._menuItems.set('LightnessInversion', lightnessInversionItem);

    let colorInversionItem =
        new PopupMenu.PopupMenuItem(_('Color Inversion'), false);
    colorInversionItem._effect = this.Effects.ColorInversion;
    colorInversionItem.connect('activate', Lang.bind(this, this._switchFilter));
    this._menuItems.set('ColorInversion', colorInversionItem);

    let otherExpander = new PopupMenu.PopupSubMenuMenuItem(_('Other Effects'));

    let desaturateItem = new PopupMenu.PopupMenuItem(_('Desaturation'), false);
    desaturateItem._effect = this.Effects.Desaturation;
    desaturateItem.connect('activate', Lang.bind(this, this._switchFilter));
    this._menuItems.set('Desaturation', desaturateItem);

    let gbrItem = new PopupMenu.PopupMenuItem(_('Channel Mixer - GBR'), false);
    gbrItem._effect = this.Effects.ColorMixerGBR;
    gbrItem.connect('activate', Lang.bind(this, this._switchFilter));
    this._menuItems.set('ColorMixerGBR', gbrItem);

    let brgItem = new PopupMenu.PopupMenuItem(_('Channel Mixer - BRG'), false);
    brgItem._effect = this.Effects.ColorMixerBRG;
    brgItem.connect('activate', Lang.bind(this, this._switchFilter));
    this._menuItems.set('ColorMixerBRG', brgItem);

    this.popupMenu.addMenuItem(this._switch);
    this.popupMenu.addMenuItem(this._strengthMenuItem);
    if (this.category == 'inversions')
      this._strengthMenuItem.actor.hide();

    // saturation of the unified filters (slider 0..1 -> 50..150 %, 100 % = default)
    this._satLabelItem = new PopupMenu.PopupMenuItem(
        _('Saturation (Unified filters)'), {reactive : false});
    this._satMenuItem = new PopupMenu.PopupSliderMenuItem(0);
    this._satMenuItem.setValue((this.filter_saturation - 50) / 100);
    this._satMenuItem.connect('value-changed',
                              Lang.bind(this, this._updateSaturation));
    this.popupMenu.addMenuItem(this._satLabelItem);
    this.popupMenu.addMenuItem(this._satMenuItem);

    this.popupMenu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    correctionsExpander.menu.addMenuItem(protanItem);
    correctionsExpander.menu.addMenuItem(protanTurboItem);
    correctionsExpander.menu.addMenuItem(deuterItem);
    correctionsExpander.menu.addMenuItem(deuterTurboItem);
    correctionsExpander.menu.addMenuItem(tritanItem);
    this.popupMenu.addMenuItem(correctionsExpander);
    this.popupMenu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    simulationsExpander.menu.addMenuItem(protanSimulItem);
    simulationsExpander.menu.addMenuItem(deuterSimulItem);
    simulationsExpander.menu.addMenuItem(tritanSimulItem);
    this.popupMenu.addMenuItem(simulationsExpander);
    this.popupMenu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    inversionsExpander.menu.addMenuItem(lightnessInversionItem);
    inversionsExpander.menu.addMenuItem(colorInversionItem);
    this.popupMenu.addMenuItem(inversionsExpander);
    this.popupMenu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    otherExpander.menu.addMenuItem(desaturateItem);
    otherExpander.menu.addMenuItem(gbrItem);
    otherExpander.menu.addMenuItem(brgItem);
    this.popupMenu.addMenuItem(otherExpander);

    // Unified-matrix filters (shared core: CvdCore.js)
    let unifiedItems = [
      [ 'UnifiedProtanopiaCorrection', 'Unified Protanopia Correction', correctionsExpander ],
      [ 'UnifiedDeuteranopiaCorrection', 'Unified Deuteranopia Correction', correctionsExpander ],
      [ 'UnifiedTritanopiaCorrection', 'Unified Tritanopia Correction', correctionsExpander ],
      [ 'UnifiedProtanopiaSimulation', 'Unified Protanopia Simulation', simulationsExpander ],
      [ 'UnifiedDeuteranopiaSimulation', 'Unified Deuteranopia Simulation', simulationsExpander ],
      [ 'UnifiedTritanopiaSimulation', 'Unified Tritanopia Simulation', simulationsExpander ],
      [ 'UnifiedTestRGSwap', 'Unified Test RG Swap', otherExpander ],
      [ 'UnifiedTestIdentity', 'Unified Test Identity', otherExpander ],
      [ 'UnifiedTestGray', 'Unified Test Gray', otherExpander ],
    ];
    for (let [name, label, expander] of unifiedItems) {
      let item = new PopupMenu.PopupMenuItem(_(label), false);
      item._effect = this.Effects[name];
      item.connect('activate', Lang.bind(this, this._switchFilter));
      this._menuItems.set(name, item);
      expander.menu.addMenuItem(item);
    }

  }

  _switchToggled(value) {
    if (value)
      this._addEffect(this._activeEffect);
    else
      this._removeEffect();

    if (this._switch && this._switch.state !== value)
      this._switch.setToggleState(value);
    if (this.popupMenu.isOpen)
      this.popupMenu.toggle();
    this._updatePanel();
  }

  on_applet_clicked(event) { this.popupMenu.toggle(); }

  on_applet_removed_from_panel() {
    this._removeEffect();
    this.settings.finalize();
  }

  // The settings changed from outside (the settings window).
  _onSettingChanged() {
    if (this._switching)
      return;
    this._resolveActive();
    this._refreshUI();
    this._applyEffect();
  }

  _setActive(item) {
    this._activeItem = item;
    this._activeData = item._effect;
    this._syncSettings();  // remember the choice (category and filter name)
  }

  _switchFilter(item) {
    if (this._switching)
      return;
    this._switching = true;
    try {
      if (this.popupMenu.isOpen)
        this.popupMenu.toggle();
      this._setActive(item);
      this._refreshUI();
      this._applyEffect();
    } finally {
      this._switching = false;
    }
  }

  _setOrnament() {
    for (let [key, item] of this._menuItems) {
      item.setOrnament(PopupMenu.OrnamentType.NONE);
      item.setActive(true);
      item.setSensitive(true);
      item.focusOnHover = true;
    }

    this._activeItem.setOrnament(PopupMenu.OrnamentType.DOT);
    this._activeItem.setActive(false);
    this._activeItem.setSensitive(false);
    this._activeItem.focusOnHover = false;

    if (this._activeItem._effect.sliderEnabled)
      this._strengthMenuItem.visible = true;
    else
      this._strengthMenuItem.visible = false;

    let satVisible = !!this._activeItem._effect.satEnabled;
    this._satLabelItem.actor.visible = satVisible;
    this._satMenuItem.actor.visible = satVisible;
  }

  _getProperties() {
    let properties = this._activeData.properties;
    if (properties.factor !== undefined)
      properties.factor = this._strengthMenuItem.value;
    if (properties.sat !== undefined)
      properties.sat = 0.5 + this._satMenuItem.value;
    return properties;
  }

  // Create (or update) the effect of the active filter and, if the filter is
  // switched on, attach it.
  _applyEffect() {
    let properties = this._getProperties();
    this._activeEffect = this._activeData.effect(properties);
    if (this.filter_active)
      this._addEffect(this._activeEffect);
  }

  _updateSlider(slider, value) {
    if (value) {
      this.filter_strength = Math.round(value * 100);
      if (this.filter_strength == 0 || this.filter_strength == 100) {
        this.filter_strength = Math.abs(1 - this.filter_strength);
        if (this._strengthMenuItem.value !== this.filter_strength / 100)
          this._strengthMenuItem.setValue(this.filter_strength / 100);
      }
    } else {
      this._strengthMenuItem.setValue(this.filter_strength / 100);
    }

    if (this._activeEffect)
      this._activeEffect.updateEffect(this._getProperties());
    this._updatePanel();
  }

  _updateSaturation(slider, value) {
    if (value !== undefined)
      this.filter_saturation = Math.round(50 + value * 100);
    else
      this._satMenuItem.setValue((this.filter_saturation - 50) / 100);

    if (this._activeEffect && this._activeData.satEnabled)
      this._activeEffect.updateEffect(this._getProperties());
    this._updatePanel();
  }

  _addEffect(effect) {
    let current = Main.uiGroup.get_effect(this._filterName);
    if (current === effect) {
      this._activeEffect = effect;
      effect.queue_repaint();
      return;
    }
    if (current)
      this._removeEffect();
    Main.uiGroup.add_effect_with_name(this._filterName, effect);
    this._activeEffect = effect;
  }

  _removeEffect() { Main.uiGroup.remove_effect_by_name(this._filterName); }

  _syncSettings() {
    this.category = this._activeData.category;
    switch (this.category) {
    case 'corrections':
      this.color_corrections = this._activeData.name;
      break;
    case 'simulations':
      this.color_simulations = this._activeData.name;
      break;
    case 'inversions':
      this.inversions = this._activeData.name;
      break;
    case 'other':
      this.other = this._activeData.name;
      break;
    }
  }

  _updatePanel() {
    if (this.filter_active) {
      let detail = '';
      if (this._activeData.sliderEnabled) {
        detail = ` (${_('strength')} ${this.filter_strength}%`;
        if (this._activeData.satEnabled)
          detail += `, ${_('saturation')} ${this.filter_saturation}%`;
        detail += ')';
      }
      this.set_applet_tooltip(
          _('Current filter:') +
          ` ${
              this._activeData.name.replace(/([a-z])([A-Z])/g, '$1 $2')
                  .trim()}${detail}`);
    } else
      this.set_applet_tooltip(_('Filters disabled.'));

    this.set_applet_icon_path(`${this.metadata.path}/icons/eye-${
        this.filter_active ? '' : 'disabled-'}symbolic.svg`);
  }

  _getDaltonismEffect(properties) {
    if (!this._daltonismEffect)
      this._daltonismEffect = new Shaders.DaltonismEffect(properties);
    else
      this._daltonismEffect.updateEffect(properties);

    return this._daltonismEffect;
  }

  _getInversionEffect(properties) {
    if (!this._inversionEffect)
      this._inversionEffect = new Shaders.InversionEffect(properties);
    else
      this._inversionEffect.updateEffect(properties);

    return this._inversionEffect;
  }

  _getDesaturateEffect(properties) {
    if (!this._desaturateEffect)
      this._desaturateEffect = new Shaders.DesaturateEffect(properties);
    else
      this._desaturateEffect.updateEffect(properties);

    return this._desaturateEffect;
  }

  _getChannelMixerEffect(properties) {
    if (!this._channelMixerEffect)
      this._channelMixerEffect = new Shaders.ColorMixerEffect(properties);
    else
      this._channelMixerEffect.updateEffect(properties);

    return this._channelMixerEffect;
  }

  _getCvdEffect(properties) {
    if (!this._cvdEffect)
      this._cvdEffect = new Shaders.CvdMatrixEffect(properties, CvdCore);
    else
      this._cvdEffect.updateEffect(properties);

    return this._cvdEffect;
  }

  _getEffects() {
    this.Effects = {
      ProtanopiaCorrection : {
        name : 'ProtanopiaCorrection',
        category : 'corrections',
        properties : {mode : 0, factor : 1},
        effect : this._getDaltonismEffect,
        effectName : '_getDaltonismEffect',
        sliderEnabled : true
      },
      ProtanopiaCorrectionHighContrast : {
        name : 'ProtanopiaCorrectionHighContrast',
        category : 'corrections',
        properties : {mode : 1, factor : 1},
        effect : this._getDaltonismEffect,
        effectName : '_getDaltonismEffect',
        sliderEnabled : true
      },
      DeuteranopiaCorrection : {
        name : 'DeuteranopiaCorrection',
        category : 'corrections',
        properties : {mode : 2, factor : 1},
        effect : this._getDaltonismEffect,
        effectName : '_getDaltonismEffect',
        sliderEnabled : true
      },
      DeuteranopiaCorrectionHighContrast : {
        name : 'DeuteranopiaCorrectionHighContrast',
        category : 'corrections',
        properties : {mode : 3, factor : 1},
        effect : this._getDaltonismEffect,
        effectName : '_getDaltonismEffect',
        sliderEnabled : true
      },
      TritanopiaCorrection : {
        name : 'TritanopiaCorrection',
        category : 'corrections',
        properties : {mode : 4, factor : 1},
        effect : this._getDaltonismEffect,
        effectName : '_getDaltonismEffect',
        sliderEnabled : true
      },
      ProtanopiaSimulation : {
        name : 'ProtanopiaSimulation',
        category : 'simulations',
        properties : {mode : 5, factor : 1},
        effect : this._getDaltonismEffect,
        effectName : '_getDaltonismEffect',
        sliderEnabled : true
      },
      DeuteranopiaSimulation : {
        name : 'DeuteranopiaSimulation',
        category : 'simulations',
        properties : {mode : 6, factor : 1},
        effect : this._getDaltonismEffect,
        effectName : '_getDaltonismEffect',
        sliderEnabled : true
      },
      TritanopiaSimulation : {
        name : 'TritanopiaSimulation',
        category : 'simulations',
        properties : {mode : 7, factor : 1},
        effect : this._getDaltonismEffect,
        effectName : '_getDaltonismEffect',
        sliderEnabled : true
      },
      LightnessInversion : {
        name : 'LightnessInversion',
        category : 'inversions',
        properties : {mode : 0},
        effect : this._getInversionEffect,
        effectName : '_getInversionEffect',
        sliderEnabled : false
      },
      ColorInversion : {
        name : 'ColorInversion',
        category : 'inversions',
        properties : {mode : 2},
        effect : this._getInversionEffect,
        effectName : '_getInversionEffect',
        sliderEnabled : false
      },
      Desaturation : {
        name : 'Desaturation',
        category : 'other',
        properties : {factor : 1},
        effect : this._getDesaturateEffect,
        effectName : '_getDesaturateEffect',
        sliderEnabled : true
      },
      UnifiedProtanopiaCorrection : {
        name : 'UnifiedProtanopiaCorrection',
        category : 'corrections',
        properties : {preset : 'protan', cvdMode : 'correct', method : 'axis', autoChroma : true, factor : 1, sat : 1},
        effect : this._getCvdEffect,
        effectName : '_getCvdEffect',
        sliderEnabled : true,
        satEnabled : true
      },
      UnifiedDeuteranopiaCorrection : {
        name : 'UnifiedDeuteranopiaCorrection',
        category : 'corrections',
        properties : {preset : 'deutan', cvdMode : 'correct', method : 'axis', autoChroma : true, factor : 1, sat : 1},
        effect : this._getCvdEffect,
        effectName : '_getCvdEffect',
        sliderEnabled : true,
        satEnabled : true
      },
      UnifiedTritanopiaCorrection : {
        name : 'UnifiedTritanopiaCorrection',
        category : 'corrections',
        properties : {preset : 'tritan', cvdMode : 'correct', method : 'axis', autoChroma : true, factor : 1, sat : 1},
        effect : this._getCvdEffect,
        effectName : '_getCvdEffect',
        sliderEnabled : true,
        satEnabled : true
      },
      UnifiedProtanopiaSimulation : {
        name : 'UnifiedProtanopiaSimulation',
        category : 'simulations',
        properties : {preset : 'protan', cvdMode : 'simulate', factor : 1},
        effect : this._getCvdEffect,
        effectName : '_getCvdEffect',
        sliderEnabled : true,
        satEnabled : false
      },
      UnifiedDeuteranopiaSimulation : {
        name : 'UnifiedDeuteranopiaSimulation',
        category : 'simulations',
        properties : {preset : 'deutan', cvdMode : 'simulate', factor : 1},
        effect : this._getCvdEffect,
        effectName : '_getCvdEffect',
        sliderEnabled : true,
        satEnabled : false
      },
      UnifiedTritanopiaSimulation : {
        name : 'UnifiedTritanopiaSimulation',
        category : 'simulations',
        properties : {preset : 'tritan', cvdMode : 'simulate', factor : 1},
        effect : this._getCvdEffect,
        effectName : '_getCvdEffect',
        sliderEnabled : true,
        satEnabled : false
      },
      UnifiedTestRGSwap : {
        name : 'UnifiedTestRGSwap',
        category : 'other',
        properties : {preset : 'swap-rg', cvdMode : 'correct'},
        effect : this._getCvdEffect,
        effectName : '_getCvdEffect',
        sliderEnabled : false,
        satEnabled : false
      },
      UnifiedTestIdentity : {
        name : 'UnifiedTestIdentity',
        category : 'other',
        properties : {preset : 'identity', cvdMode : 'correct'},
        effect : this._getCvdEffect,
        effectName : '_getCvdEffect',
        sliderEnabled : false,
        satEnabled : false
      },
      UnifiedTestGray : {
        name : 'UnifiedTestGray',
        category : 'other',
        properties : {preset : 'gray', cvdMode : 'correct'},
        effect : this._getCvdEffect,
        effectName : '_getCvdEffect',
        sliderEnabled : false,
        satEnabled : false
      },
      ColorMixerGBR : {
        name : 'ColorMixerGBR',
        category : 'other',
        properties : {mode : 0, factor : 1},
        effect : this._getChannelMixerEffect,
        effectName : '_getChannelMixerEffect',
        sliderEnabled : true
      },
      ColorMixerBRG : {
        name : 'ColorMixerBRG',
        category : 'other',
        properties : {mode : 1, factor : 1},
        effect : this._getChannelMixerEffect,
        effectName : '_getChannelMixerEffect',
        sliderEnabled : true
      }
    }
  }
}

function main(metadata, orientation, panel_height, instance_id) {
  return new CBApplet(metadata, orientation, panel_height, instance_id);
}
