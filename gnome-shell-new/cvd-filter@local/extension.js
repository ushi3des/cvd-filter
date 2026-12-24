// SPDX-License-Identifier: GPL-2.0-or-later
//
// CVD Filter -- a color vision deficiency filter for the whole screen.
//
// The color math is in cvd-core.js (shared with the Cinnamon applet and the KDE tool of the same
// package). This extension is the GNOME Shell side:
//   controller.js  state, settings, the effect       effect.js  the shader (GNOME 45-51)
//   target.js      where the effect is shown         panel.js   the panel button and its menu
//
// Written from the GNOME Shell extension documentation and its own design. It does not use code from the
// "Colorblind Filters" extension of G-dH.

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {CvdController} from './controller.js';
import {CvdButton} from './panel.js';

// The fields have their own prefix: the Extension base class keeps state of its own, and a generic name
// such as _settings could collide with it.
export default class CvdFilterExtension extends Extension {
    enable() {
        this._cvdSettings = this.getSettings();
        this._cvdController = new CvdController(this._cvdSettings);
        this._cvdButton = new CvdButton(this._cvdController, `${this.path}/icons/cvd-filter-symbolic.svg`);
        Main.panel.addToStatusArea(this.uuid, this._cvdButton);
    }

    disable() {
        // the button listens to the controller, so it goes first
        this._cvdButton?.destroy();
        this._cvdButton = null;
        this._cvdController?.destroy();    // writes a pending change, takes the filter off the screen
        this._cvdController = null;
        this._cvdSettings = null;
    }
}
