// SPDX-License-Identifier: GPL-2.0-or-later
//
// The shader effect: one fixed fragment shader, nine float uniforms (the 3x3 matrix).
//
// GNOME Shell changed how a shader is handed to Clutter.ShaderEffect, so the effect picks the way when
// this module loads:
//   - GNOME 45-50: set_shader_source() with a complete fragment shader (a main() function), and
//                  vfunc_get_static_shader_source().
//   - GNOME 51+:   that API is gone; vfunc_get_static_snippet() returns a Cogl.Snippet (declarations plus
//                  the body that replaces the fragment processing).
// Defining a vfunc the running Shell does not have makes the class registration fail, so only the base
// class that fits is ever created.

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';

import * as core from './cvd-core.js';

const LEGACY_SHADER_SOURCE =
    typeof Clutter.ShaderEffect.prototype.set_shader_source === 'function';

export const shaderApi = LEGACY_SHADER_SOURCE ? 'set_shader_source (GNOME 45-50)' : 'Cogl.Snippet (GNOME 51+)';

const BaseEffect = LEGACY_SHADER_SOURCE
    ? GObject.registerClass(
    class CvdBaseEffect extends Clutter.ShaderEffect {
        _init() {
            super._init();
            this._source = core.glslFullSource();
            this.set_shader_source(this._source);
        }

        vfunc_get_static_shader_source() {
            return this._source;
        }
    })
    : GObject.registerClass(
    class CvdBaseEffect extends Clutter.ShaderEffect {
        vfunc_get_static_snippet() {
            const {declarations, body} = core.glslSnippet();
            const snippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, declarations, null);
            snippet.set_replace(body);
            return snippet;
        }
    });

export const CvdShaderEffect = GObject.registerClass(
class CvdShaderEffect extends BaseEffect {
    _init() {
        super._init();
        // start as the identity so that the very first frame is never black
        this._uniforms = core.matrixUniforms(core.buildMatrix({preset: 'identity'}));
    }

    setMatrix(matrix) {
        this._uniforms = core.matrixUniforms(matrix);
        this.queue_repaint();
    }

    vfunc_paint_target(...args) {
        this.set_uniform_value('tex', 0);
        for (const name in this._uniforms)
            this.set_uniform_value(name, this._uniforms[name]);
        super.vfunc_paint_target(...args);
    }
});
