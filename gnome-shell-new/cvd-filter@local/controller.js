// SPDX-License-Identifier: GPL-2.0-or-later
//
// The state of the filter and everything that follows from it. No user interface in here:
//
//   state (enabled, kind, mode, strength, saturation, severity)
//     -> core.buildMatrixAuto() -> 3x3 matrix -> CvdShaderEffect -> FilterTarget (on screen)
//     -> subscribers (the panel menu)
//     -> GSettings, a little after the last change
//
// The state lives in one place (`state`). Everything else is drawn from it again whenever it changes.

import GLib from 'gi://GLib';

import * as core from './cvd-core.js';
import {CvdShaderEffect} from './effect.js';
import {FilterTarget} from './target.js';

export const KINDS = [
    ['protan', 'Protanopia / Protanomaly (red)'],
    ['deutan', 'Deuteranopia / Deuteranomaly (green)'],
    ['tritan', 'Tritanopia / Tritanomaly (blue)'],
];

const KEYS = ['enabled', 'kind', 'mode', 'strength', 'saturation', 'severity'];
const SAVE_DELAY_MS = 300;      // settings are written this long after the last change

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export class CvdController {
    constructor(settings) {
        this._settings = settings;
        this._listeners = new Set();
        this._saveTimer = 0;
        this._writing = false;
        this._effect = null;
        this._target = new FilterTarget();

        this._state = this._readSettings();
        this._persisted = {...this._state};
        this._applyEffect();

        // 'changed' also reports our own writes; _onSettingsChanged tells them apart from outside changes
        // (dconf-editor, gsettings, another tool).
        this._changedId = settings.connect('changed', () => this._onSettingsChanged());
    }

    get state() {
        return {...this._state};
    }

    // Be told when the state changes (from the menu or from outside). Returns the function that stops it.
    subscribe(listener) {
        this._listeners.add(listener);
        return () => this._listeners.delete(listener);
    }

    update(patch) {
        const next = {...this._state, ...patch};
        if (this._same(next, this._state))
            return;
        this._state = next;
        this._changed();
        this._scheduleSave();
    }

    // Write what is still waiting, take the filter off the screen, stop listening.
    destroy() {
        if (this._changedId) {
            this._settings.disconnect(this._changedId);
            this._changedId = 0;
        }
        if (this._saveTimer) {
            GLib.source_remove(this._saveTimer);
            this._saveTimer = 0;
            this._writeSettings();      // a change made just before disabling must not be lost
        }
        this._target.destroy();
        this._effect = null;
        this._listeners.clear();
    }

    // ---- settings -------------------------------------------------------------------------------

    // The stored values, made safe: anything unexpected falls back to the default.
    _readSettings() {
        const s = this._settings;
        const kind = s.get_string('kind');
        const severity = Math.round(s.get_int('severity'));
        return {
            enabled: s.get_boolean('enabled') === true,
            kind: KINDS.some(([id]) => id === kind) ? kind : 'deutan',
            mode: s.get_string('mode') === 'simulate' ? 'simulate' : 'correct',
            strength: clamp(Math.round(s.get_int('strength')) || 0, 0, 100),
            saturation: clamp(Math.round(s.get_int('saturation')) || 100, 50, 150),
            severity: Number.isFinite(severity) ? clamp(severity, 0, 100) : 100,
        };
    }

    // Called for every change of the settings, including the echo of our own writes. Our own writes leave
    // the stored values equal to what we last wrote, so only a change from outside differs from it, and
    // only then is the state replaced.
    _onSettingsChanged() {
        if (this._writing)      // our own write is in progress: the stored values are only partly updated
            return;
        const stored = this._readSettings();
        if (this._same(stored, this._persisted))
            return;
        this._state = stored;
        this._persisted = {...stored};
        this._changed();
    }

    _scheduleSave() {
        if (this._saveTimer)
            GLib.source_remove(this._saveTimer);
        this._saveTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SAVE_DELAY_MS, () => {
            this._saveTimer = 0;
            this._writeSettings();
            return GLib.SOURCE_REMOVE;
        });
    }

    _writeSettings() {
        const s = this._settings;
        const state = this._state;
        this._persisted = {...state};   // before writing, so that the echo is recognised
        this._writing = true;
        try {
            s.set_boolean('enabled', state.enabled);
            s.set_string('kind', state.kind);
            s.set_string('mode', state.mode);
            s.set_int('strength', state.strength);
            s.set_int('saturation', state.saturation);
            s.set_int('severity', state.severity);
        } finally {
            this._writing = false;
        }
    }

    // ---- the effect -----------------------------------------------------------------------------

    _matrix() {
        const state = this._state;
        if (state.mode === 'simulate') {        // preview: how this color vision sees the screen
            return core.buildMatrixAuto({
                preset: state.kind,
                mode: 'simulate',
                strength: state.severity / 100,
                sat: 1,
            });
        }
        return core.buildMatrixAuto({           // the correction itself
            preset: state.kind,
            mode: 'correct',
            strength: state.strength / 100,
            sat: state.saturation / 100,
            method: 'axis',
        });
    }

    _applyEffect() {
        if (!this._state.enabled) {
            this._target.apply(null);
            return;
        }
        if (!this._effect)
            this._effect = new CvdShaderEffect();
        this._effect.setMatrix(this._matrix());
        this._target.apply(this._effect);
    }

    _changed() {
        this._applyEffect();
        for (const listener of [...this._listeners])
            listener(this.state);
    }

    _same(a, b) {
        return KEYS.every(key => a[key] === b[key]);
    }
}
