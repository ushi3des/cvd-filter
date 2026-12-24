// SPDX-License-Identifier: GPL-2.0-or-later
//
// The panel button and its menu. Two parts, divided by a separator:
//   the correction  -- Filter on/off, type of color vision, Strength, Saturation
//   the preview     -- "Simulate this color vision" with its own Severity slider
// While previewing, the correction sliders are dimmed: the correction is not on screen.
//
// The button holds no state of its own. It shows what the controller says (`_sync`) and tells the
// controller what the user did.

import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Slider from 'resource:///org/gnome/shell/ui/slider.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {KINDS} from './controller.js';

export const CvdButton = GObject.registerClass(
class CvdButton extends PanelMenu.Button {
    _init(controller, iconPath) {
        super._init(0.5, _('CVD Filter'));
        this._controller = controller;
        this._syncing = false;      // true while the menu is being set from the state

        this._icon = new St.Icon({
            gicon: Gio.icon_new_for_string(iconPath),
            style_class: 'system-status-icon',
        });
        this.add_child(this._icon);

        this._buildMenu();
        this._unsubscribe = controller.subscribe(state => this._sync(state));
        this.connect('destroy', () => this._unsubscribe());
        this._sync(controller.state);
    }

    _buildMenu() {
        const update = patch => this._controller.update(patch);

        // -- the correction --
        this._enabledItem = new PopupMenu.PopupSwitchMenuItem(_('Filter'), false);
        this._enabledItem.connect('toggled', (item, active) => {
            if (!this._syncing)
                update({enabled: active});
        });
        this.menu.addMenuItem(this._enabledItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._kindItems = KINDS.map(([id, title]) => {
            const item = new PopupMenu.PopupMenuItem(_(title));
            item.connect('activate', () => update({kind: id}));
            this.menu.addMenuItem(item);
            return {id, item};
        });

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._strengthRow = this._addSliderRow(fraction => update({strength: Math.round(fraction * 100)}));
        this._saturationRow = this._addSliderRow(fraction => update({saturation: 50 + Math.round(fraction * 100)}));

        // -- the preview --
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._previewHeader = new PopupMenu.PopupMenuItem(_('Preview'), {reactive: false});
        this.menu.addMenuItem(this._previewHeader);

        this._modeItem = new PopupMenu.PopupSwitchMenuItem(_('Simulate this color vision'), false);
        this._modeItem.connect('toggled', (item, active) => {
            if (!this._syncing)
                update({mode: active ? 'simulate' : 'correct'});
        });
        this.menu.addMenuItem(this._modeItem);

        this._severityRow = this._addSliderRow(fraction => update({severity: Math.round(fraction * 100)}));
    }

    // A caption above a slider. The caption is a menu item that can't be clicked.
    _addSliderRow(onMove) {
        const caption = new PopupMenu.PopupMenuItem('', {reactive: false});
        const item = new PopupMenu.PopupBaseMenuItem({activate: false});
        const slider = new Slider.Slider(0);
        slider.x_expand = true;
        item.add_child(slider);
        slider.connect('notify::value', () => {
            if (!this._syncing)
                onMove(slider.value);
        });
        this.menu.addMenuItem(caption);
        this.menu.addMenuItem(item);
        return {caption, item, slider};
    }

    // Bring every part of the menu in line with the state. Setting a switch or a slider from here
    // emits the same signals as the user does, so _syncing keeps those from being taken as input.
    _sync(state) {
        const previewing = state.mode === 'simulate';
        this._syncing = true;
        try {
            this._enabledItem.setToggleState(state.enabled);
            this._modeItem.setToggleState(previewing);

            for (const {id, item} of this._kindItems)
                item.setOrnament(id === state.kind ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NONE);

            this._setRow(this._strengthRow, `${_('Strength')}: ${state.strength}%`, state.strength / 100);
            this._setRow(this._saturationRow, `${_('Saturation')}: ${state.saturation}%`, (state.saturation - 50) / 100);
            this._setRow(this._severityRow, `${_('Severity')}: ${state.severity}%`, state.severity / 100);

            // while previewing, the correction is not on screen: its sliders are dimmed
            for (const row of [this._strengthRow, this._saturationRow]) {
                row.item.setSensitive(!previewing);
                row.slider.reactive = !previewing;
            }
            // the preview's own slider is only there while previewing
            this._severityRow.caption.visible = previewing;
            this._severityRow.item.visible = previewing;

            this._icon.opacity = state.enabled ? 255 : 120;
        } finally {
            this._syncing = false;
        }
    }

    _setRow(row, text, fraction) {
        row.caption.label.text = text;
        row.slider.value = fraction;
    }
});
