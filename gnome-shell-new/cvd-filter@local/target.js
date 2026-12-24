// SPDX-License-Identifier: GPL-2.0-or-later
//
// Where the effect is shown. A shader effect is never put on Main.uiGroup itself: GNOME Shell's
// developers ask extensions to filter a Clutter.Clone of it instead (see mutter merge request 2269).
// The clone is added on top of the stage, is hidden from picking (so clicks pass through to the real
// windows below), and is removed again as soon as no effect is wanted.
//
// Not covered: the screen magnifier draws a copy of uiGroup of its own, which this clone does not filter.

import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class FilterTarget {
    constructor() {
        this._clone = null;
        this._effect = null;
    }

    // Show `effect` over the screen; `null` removes the filter.
    apply(effect) {
        if (!effect) {
            this.clear();
            return;
        }
        if (effect === this._effect)
            return;

        if (!this._clone) {
            this._clone = new Clutter.Clone({source: Main.uiGroup, clip_to_allocation: true});
            Shell.util_set_hidden_from_pick(this._clone, true);
            Shell.Global.get().stage.add_child(this._clone);
        }
        if (this._effect)
            this._clone.remove_effect(this._effect);
        this._clone.add_effect(effect);
        this._effect = effect;
    }

    clear() {
        if (!this._clone)
            return;
        if (this._effect)
            this._clone.remove_effect(this._effect);
        Shell.Global.get().stage.remove_child(this._clone);
        this._clone.destroy();
        this._clone = null;
        this._effect = null;
    }

    destroy() {
        this.clear();
    }
}
