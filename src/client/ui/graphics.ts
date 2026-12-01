/*
 * graphics.ts -- the graphics page, and what in the engine each row reaches.
 *
 * Copyright (C) 2026 queep-3-arena contributors
 *
 * This program is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation; either version 2 of the License, or (at your option) any later
 * version. See LICENSE.
 *
 * ---
 *
 * Every row here writes a setting exposed by `GraphicsEngine` / `Renderer` or
 * owned by this port:
 *
 *   `dynamic_resolution`   adaptive resolution, its target, and the render scale
 *   `Shadows`              which lights cast, over the renderer's master switch
 *   `renderer`             ambient occlusion (GTAO), screen-space reflections,
 *                          and bloom -- three `feature_*` booleans
 *
 * Quality presets (shadow atlas size, GTAO/SSR internal resolution, bloom mip
 * count) are controlled internally by Shade rather than exposed as knobs, so
 * this page presents individual feature toggles instead of Low / Medium / High
 * labels. Motion blur is intentionally omitted so it stays off at the
 * renderer's default (`false`).
 *
 * The render scale writes `Renderer.internal_resolution_scale` through
 * `dynamic_resolution`'s `get_scale` / `set_scale` hooks (rather than
 * `GraphicsEngine.pixelRatio`, which scales the canvas output instead of
 * internal upscaled resolution). Manual scale and adaptive resolution control
 * the same quantity, so each disables the other's row.
 */

import { SHADOW_MODE_DEFAULT, type ShadowMode } from '../Shadows.ts';
import type { Setting, SettingsPage } from './Settings.ts';
import type { View } from './meep.ts';

/**
 * The renderer's post-processing feature switches.
 *
 * Screen-space reflections work independently of the indirect-lighting mode
 * (`ScreenProbes` or `IBL`), so this page toggles `feature_ssr_enabled`
 * directly without inspecting `indirect_lighting_mode`.
 *
 * `feature_motion_blur_enabled` is intentionally omitted so motion blur stays
 * off at the renderer's default (`false`).
 *
 * `feature_ssao_enabled` controls Shade's GTAO pass.
 */
export interface RendererFeatures {
    /** Controls Shade's GTAO pass. */
    feature_ssao_enabled: boolean;
    feature_ssr_enabled: boolean;
    feature_bloom_enabled: boolean;
}

/**
 * The parts of `GraphicsEngine3` this page writes.
 *
 * Structural rather than the class itself, so the page can be built and tested
 * against a stand-in. Nothing here is optional in the engine; the narrowing is
 * for the caller's benefit, not the engine's.
 */
export interface GraphicsHost {
    /**
     * Shade's renderer, or null.
     *
     * Null is what the getter's own docblock promises -- "`null` before a
     * successful start and again after stop" -- while the `.d.ts` beside it
     * declares `Renderer` with no null and is wrong. Same declaration `Shadows`
     * writes around, and read on each write rather than held for the same
     * reason: a renderer replaced by a `stop()`/`start()` is the one the next
     * write has to land on.
     */
    readonly renderer: RendererFeatures | null;
    readonly dynamic_resolution: {
        enabled: boolean;
        target_frame_rate: number;
        /** Reads `Renderer.internal_resolution_scale`. See the file header. */
        get_scale: () => number;
        /** Writes it. Only meaningful while `enabled` is false. */
        set_scale: (value: number) => void;
        reset(): void;
    };
}

/** The part of `Shadows` this page writes. See `Shadows.ts` for what it does. */
export interface ShadowHost {
    readonly mode: ShadowMode;
    setMode(raw: unknown): boolean;
}

export interface GraphicsPageHosts {
    readonly graphics: GraphicsHost;
    /** The `stats.js` panel, if one was built -- see `frameRateCounter.ts`. */
    readonly frameRateCounter: View | null;
    readonly shadows: ShadowHost;
}

/**
 * The engine targets 30 and says so deliberately -- "the game's target is the
 * game's decision (D39)". This is the game making it: a 30 Hz floor-holder in a
 * shooter lets the resolution controller sit still through the whole range where
 * a Quake player can feel the difference.
 */
export const FRAME_RATE_TARGET_DEFAULT = 60;

/**
 * Render scale, as a fraction of the output resolution.
 *
 * The renderer accepts any positive number and the engine's own playground
 * offers 0.1 to 1. The floor here is 0.5 because below that a 1080p arena is
 * being upscaled from under 540 lines and the port would be showing off the
 * upscaler rather than the renderer; the ceiling is 1 because above it the
 * quantity stops being "internal resolution" and becomes supersampling, which is
 * `pixelRatio`'s job and `pixelRatio` throws (BUG-11).
 *
 * `DynamicResolutionScaling`'s own bounds for comparison: `min_scale` 0.43,
 * `max_scale` 1.0.
 */
const RENDER_SCALE_MIN = 0.5;
const RENDER_SCALE_MAX = 1;

/**
 * Build the graphics page.
 *
 * The settings are values, and the page is a value: nothing here subclasses
 * anything, so the map picker and the match setup this menu is going to grow
 * are another function of this shape and no change to the shell.
 */
export function graphicsPage(hosts: GraphicsPageHosts): SettingsPage {
    const { graphics, frameRateCounter, shadows } = hosts;

    /*
     Mirrored in closures rather than read back off the engine, so that a row
     greys out on the value the menu wrote rather than on whatever the
     resolution controller has done with it since -- which, once adaptive
     resolution is running, is a different number every few seconds.
    */
    let adaptive = graphics.dynamic_resolution.enabled;
    let renderScale = graphics.dynamic_resolution.get_scale();

    /**
     * Pin the render scale, unless the controller owns it.
     *
     * Writing it while `enabled` is true would be overwritten by the controller
     * on its next decision, which is worse than not writing it: the setting
     * would appear to work and then drift.
     */
    const pinRenderScale = (): void => {
        if (!adaptive) graphics.dynamic_resolution.set_scale(renderScale);
    };

    /**
     * Write one of the renderer's feature flags, if there is a renderer.
     *
     * Through the facade on every call rather than off a held reference, for the
     * reason `GraphicsHost.renderer` gives. The null case is not defensive
     * padding: `applyAll` runs at startup and the tests run in Node, and both
     * are entitled to a page with nothing behind it.
     */
    const feature = (write: (renderer: RendererFeatures) => void): void => {
        const renderer = graphics.renderer;
        if (renderer !== null) write(renderer);
    };

    const settings: Setting[] = [
        /*
         Which lights cast, rather than a shadow *quality*, because which lights
         cast is what an application can set and quality is not: the local
         shadowmap resolution is a module-private constant in the renderer's
         shadow context, and the atlas size is another beside it.

         The three values are cheapest first and the labels say which lights
         rather than "low / medium / high", because the axis really is which
         lights -- a player choosing between them is choosing whether the room's
         own lamps throw anything, which is a picture they can imagine, and not
         a number of texels they cannot.
        */
        {
            kind: 'choice',
            id: 'shadows',
            section: 'Lighting',
            label: 'Shadows',
            note: 'Every light on a Q3 arena is a fixture; all of them casting is the expensive one.',
            initial: SHADOW_MODE_DEFAULT,
            options: [
                { value: 'off', label: 'Off' },
                { value: 'sun', label: 'Sunlight only' },
                { value: 'all', label: 'All lights' },
            ],
            apply: (v) => {
                shadows.setMode(v);
            },
        },
        /*
         Ambient occlusion under the shadows, because the two are the same
         question asked at two scales and a player reads them together: the
         shadow row decides whether the room's fixtures throw anything across
         the room, and this one decides whether two surfaces go dark where they
         meet.

         It is also the one of these three the arenas need most. A Q3 map's
         static shading is in its lightmaps at luxel resolution, which is coarse
         and, more to the point, is a property of the *level*: a player, a weapon
         model, an item spinning on its pedestal and a rocket in flight are all
         outside the bake entirely. GTAO is the only thing in this renderer that
         shades where those meet the floor.
        */
        {
            kind: 'toggle',
            id: 'ambient-occlusion',
            section: 'Lighting',
            label: 'Ambient occlusion',
            note: 'The lightmaps shade the level; this shades everything moving through it.',
            initial: true,
            apply: (v) => {
                /*
                 Off is not only "no darkening". The pass also produces the bent
                 normals the indirect lighting is then sampled along, and with it
                 off the renderer falls back to the shading normals -- so this
                 row moves the whole indirect term a little, not just the
                 creases. The engine's own default is on, and so is this.
                */
                feature((renderer) => {
                    renderer.feature_ssao_enabled = v;
                });
            },
        },
        {
            kind: 'toggle',
            id: 'reflections',
            section: 'Lighting',
            label: 'Screen-space reflections',
            note: 'Traced against what is already on screen, so it reflects only what is.',
            // Keep the engine's off default; reflections add a screen-space trace.
            initial: false,
            enabled: () => graphics.renderer !== null,
            apply: (v) => {
                feature((renderer) => {
                    renderer.feature_ssr_enabled = v;
                });
            },
        },
        {
            kind: 'toggle',
            id: 'bloom',
            section: 'Effects',
            label: 'Bloom',
            note: 'Automatic exposure needs the same bright pass, so off saves the composite only.',
            initial: true,
            apply: (v) => {
                feature((renderer) => {
                    renderer.feature_bloom_enabled = v;
                });
            },
        },
        /*
         The controller and the manual scale write the same number, so the three
         rows are ordered cause-then-effect: the toggle that owns the quantity
         first, and the two rows it governs beneath it -- one greying out when it
         is on, the other when it is off. A disabled control directly under the
         switch that disabled it explains itself; the same control in another
         section reads as broken.
        */
        {
            kind: 'toggle',
            id: 'adaptive-resolution',
            section: 'Performance',
            label: 'Adaptive resolution',
            note: 'Sets the render scale itself, to hold the target below.',
            initial: adaptive,
            apply: (v) => {
                adaptive = v;
                graphics.dynamic_resolution.enabled = v;

                if (v) {
                    /*
                     The controller's estimator is a pair of EMAs over frame
                     time, and its own documentation says to `reset()` after
                     "anything that would otherwise pollute the estimators with
                     pre-event samples". Handing it the wheel is exactly that.
                    */
                    graphics.dynamic_resolution.reset();
                } else {
                    // Take the scale back from wherever the controller left it.
                    pinRenderScale();
                }
            },
        },
        {
            kind: 'slider',
            id: 'render-scale',
            section: 'Performance',
            label: 'Render scale',
            note: 'What the arena is drawn at before the renderer upscales it.',
            initial: 1,
            min: RENDER_SCALE_MIN,
            max: RENDER_SCALE_MAX,
            step: 0.05,
            format: (v) => `${Math.round(v * 100)}%`,
            enabled: () => !adaptive,
            apply: (v) => {
                renderScale = v;
                pinRenderScale();
            },
        },
        {
            kind: 'choice',
            id: 'frame-rate-target',
            section: 'Performance',
            label: 'Frame-rate target',
            note: 'What adaptive resolution aims to hold.',
            initial: FRAME_RATE_TARGET_DEFAULT,
            options: [30, 60, 72, 90, 120, 144].map((rate) => ({
                value: rate,
                label: `${rate} fps`,
            })),
            enabled: () => adaptive,
            apply: (v) => {
                graphics.dynamic_resolution.target_frame_rate = Number(v);
            },
        },
        /*
         Off, and off is a change from what this shipped with -- the row used to
         start at `frameRateCounter !== null`, which is to say "on wherever there
         is a panel to show", because the panel had been the port's own
         instrumentation before it was a setting.

         It is a HUD element, and the arena is what the player came to look at.
         `cg_drawFPS` is 0 in Q3 too. The counter stays one click away for
         anyone tuning the two rows above it, which is what it is for.
        */
        {
            kind: 'toggle',
            id: 'frame-rate-counter',
            section: 'Performance',
            label: 'Frame-rate counter',
            initial: false,
            enabled: () => frameRateCounter !== null,
            apply: (v) => {
                if (frameRateCounter !== null) frameRateCounter.visible = v;
            },
        },
    ];

    return {
        id: 'graphics',
        title: 'Graphics',
        settings,
        note:
            'Effects can be toggled individually. Disable adaptive resolution to choose a ' +
            'fixed render scale.',
    };
}
