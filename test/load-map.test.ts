/*
 * load-map.test.ts -- aiming and sizing the map's lights so Shade's sky and shadows agree.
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
 * Shade's `DirectionalLight` shines along its transform's local +Z (`forward`).
 * Three consumers read that orientation in different forms:
 *
 *   - `resolve_atmosphere_sun` reads the quaternion off `Transform64` and takes
 *     `-forward` as the sky's solar direction;
 *   - `GPUSceneRows` uploads `Transform64`'s 4x4 matrix, from which
 *     `shader_refresh_light_poses` reads `(xf * vec4(0, 0, 1, 0)).xyz` every
 *     frame to attenuate `color_above_atmosphere` by Hillaire atmospheric
 *     transmittance at `-direction.y`;
 *   - `DirectionalLightShadowmap` fits orthographic shadow cascades along
 *     `transform.forward` over the camera frustum slices.
 *
 * Leaving the transform at identity aims +Z along the horizon (`-direction.y = 0`),
 * where ~35 air masses wipe out ~96% of sun luminance and nearly all blue light.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { EntityComponentDataset } from '@woosh/meep-engine/src/engine/ecs/EntityComponentDataset.js';
import { EntityManager } from '@woosh/meep-engine/src/engine/ecs/EntityManager.js';
import { Transform64 } from '@woosh/meep-engine/src/engine/ecs/transform/Transform64.js';
import { LightType } from '@woosh/meep-engine/src/engine/graphics/ecs/light/LightType.js';
import { LightSystem } from '@woosh/meep-engine/src/engine/graphics3/LightSystem.js';
import type { GraphicsEngine } from '@woosh/meep-engine/src/engine/graphics3/GraphicsEngine.js';
import { Scene } from '@woosh/meep-engine/src/shade/renderer/scene/Scene.js';
import { DirectionalLight } from '@woosh/meep-engine/src/shade/renderer/light/model/DirectionalLight.js';
import { PointLight } from '@woosh/meep-engine/src/shade/renderer/light/model/PointLight.js';
import { resolve_atmosphere_sun } from '@woosh/meep-engine/src/shade/renderer/atmosphere/resolve_atmosphere_sun.js';

import { loadMap } from '../src/client/map/loadMap.ts';
import { applyLightVolumes, SUN_ANGULAR_RADIUS } from '../src/client/map/lightVolume.ts';
import type { BundleLight, BundleSun, SceneBundle } from '../src/client/map/SceneBundle.ts';
import { Shadows } from '../src/client/Shadows.ts';

const BUILT = join(process.cwd(), 'assets', 'built');

const startedManagers: EntityManager[] = [];

function minimalBundle(sun: BundleSun | null, lights: readonly BundleLight[] = []): SceneBundle {
    return {
        name: 'test_map',
        generator: 'test',
        coordinateSystem: 'meep',
        worldScale: 1 / 32,
        vertexStride: 10,
        vertexLayout: ['position:3', 'normal:3', 'uv0:2', 'uv1:2'],
        vertexBytes: 0,
        indexBytes: 0,
        materials: [],
        textures: {},
        meshes: [],
        lights,
        sun,
        entities: [],
        stats: {},
    };
}

function stubBundleFetch(bundle: SceneBundle): void {
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/scene.json')) {
            return new Response(JSON.stringify(bundle), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            });
        }
        if (url.endsWith('/geometry.bin')) {
            return new Response(new ArrayBuffer(0), { status: 200 });
        }
        return new Response(null, { status: 404 });
    });
}

async function loadIntoScene(
    sun: BundleSun | null,
    lights: readonly BundleLight[] = []
): Promise<{
    ecd: EntityComponentDataset;
    scene: Scene;
    loaded: Awaited<ReturnType<typeof loadMap>>;
}> {
    stubBundleFetch(minimalBundle(sun, lights));

    const scene = new Scene();
    const graphicsStub = { set_scene() {} } as unknown as GraphicsEngine;
    const em = new EntityManager();
    const ecd = new EntityComponentDataset();
    em.attachDataSet(ecd);
    // Corrective cast for GAP-001: `System.d.ts` declares `link` as unary.
    const registry = em as unknown as { addSystem(system: unknown): Promise<unknown> };
    await registry.addSystem(new LightSystem(graphicsStub, scene));
    await em.startup();
    startedManagers.push(em);

    const loaded = await loadMap(ecd, 'http://test.local/assets/built/test_map');
    return { ecd, scene, loaded };
}

afterEach(async () => {
    vi.unstubAllGlobals();
    while (startedManagers.length > 0) {
        const em = startedManagers.pop()!;
        await em.shutdown();
    }
});

describe('loadMap sun orientation and light extents', () => {
    it('orients both quaternion and composed matrix +Z along an angled bundle sun', async () => {
        // aggressor's converted sun direction in meep axes.
        const dir: [number, number, number] = [-0.4330127, -0.8660254, 0.25];
        const len = Math.hypot(dir[0], dir[1], dir[2]);
        const expected = [dir[0] / len, dir[1] / len, dir[2] / len] as const;

        const { ecd, scene, loaded } = await loadIntoScene({
            color: [1, 0.95, 0.9],
            intensity: 3.2,
            direction: dir,
        });

        expect(loaded.sun).not.toBeNull();
        expect(loaded.sun!.type.getValue()).toBe(LightType.DIRECTION);
        expect(loaded.sun!.intensity.getValue()).toBeCloseTo(3.2, 6);
        expect(loaded.sun!.radius.getValue()).toBe(SUN_ANGULAR_RADIUS);
        expect(loaded.sun!.castShadow.getValue()).toBe(true);
        expect(loaded.lightEntities).toHaveLength(1);

        const transform = ecd.getComponent(loaded.lightEntities[0]!, Transform64)!;
        expect(transform.translation_x).toBe(0);
        expect(transform.translation_y).toBe(2048);
        expect(transform.translation_z).toBe(0);

        // Quaternion forward (read by `resolve_atmosphere_sun` and `light_record_directional`).
        const forward = transform.forward;
        expect(forward[0]).toBeCloseTo(expected[0], 6);
        expect(forward[1]).toBeCloseTo(expected[1], 6);
        expect(forward[2]).toBeCloseTo(expected[2], 6);

        // Composed 4x4 matrix +Z column (uploaded to GPUSceneRows and read by
        // `shader_refresh_light_poses` for atmospheric transmittance).
        expect(transform[8]).toBeCloseTo(expected[0], 6);
        expect(transform[9]).toBeCloseTo(expected[1], 6);
        expect(transform[10]).toBeCloseTo(expected[2], 6);

        // Procedural sky sun points *toward* the solar disc (`-forward`) and enables the disc.
        const sky = resolve_atmosphere_sun(scene);
        expect(sky.sun_direction[0]).toBeCloseTo(-expected[0], 6);
        expect(sky.sun_direction[1]).toBeCloseTo(-expected[1], 6);
        expect(sky.sun_direction[2]).toBeCloseTo(-expected[2], 6);
        expect(sky.sun_disk_radius).toBe(SUN_ANGULAR_RADIUS);
        expect(sky.sun_has_disc).toBe(1);
    });

    it('hits exact nadir (0, -1, 0) and antiparallel (0, 0, -1) cleanly', async () => {
        // oa_dm4, oa_dm7 and am_thornish have vertical suns (`[0, -1, 0]`).
        const nadir = await loadIntoScene({
            color: [1, 1, 1],
            intensity: 2.5,
            direction: [0, -1, 0],
        });

        const tNadir = nadir.ecd.getComponent(nadir.loaded.lightEntities[0]!, Transform64)!;
        expect(tNadir.forward[0]).toBeCloseTo(0, 12);
        expect(tNadir.forward[1]).toBeCloseTo(-1, 12);
        expect(tNadir.forward[2]).toBeCloseTo(0, 12);
        expect(tNadir[8]).toBeCloseTo(0, 12);
        expect(tNadir[9]).toBeCloseTo(-1, 12);
        expect(tNadir[10]).toBeCloseTo(0, 12);
        expect(resolve_atmosphere_sun(nadir.scene).sun_direction[1]).toBeCloseTo(1, 6);

        // Antiparallel to `Vector3.forward = (0, 0, 1)` exercises `fromUnitVectors`'s
        // `uv_dot < -0.9999999` reversal quaternion branch.
        const anti = await loadIntoScene({
            color: [1, 1, 1],
            intensity: 2.5,
            direction: [0, 0, -1],
        });
        const tAnti = anti.ecd.getComponent(anti.loaded.lightEntities[0]!, Transform64)!;
        expect(tAnti.forward[0]).toBeCloseTo(0, 12);
        expect(tAnti.forward[1]).toBeCloseTo(0, 12);
        expect(tAnti.forward[2]).toBeCloseTo(-1, 12);
        expect(tAnti[10]).toBeCloseTo(-1, 12);
    });

    it('normalizes unnormalized directions and falls back cleanly on degenerate ones', async () => {
        for (const bad of [
            [0, 0, 0],
            [Number.NaN, 0, 0],
            [0, -10, 0],
        ] as [number, number, number][]) {
            const { ecd, loaded } = await loadIntoScene({
                color: [1, 1, 1],
                intensity: 2,
                direction: bad,
            });
            const transform = ecd.getComponent(loaded.lightEntities[0]!, Transform64)!;
            expect(transform.forward[0]).toBeCloseTo(0, 6);
            expect(transform.forward[1]).toBeCloseTo(-1, 6);
            expect(transform.forward[2]).toBeCloseTo(0, 6);
            expect(transform[9]).toBeCloseTo(-1, 6);
        }
    });

    it('preserves sphere radii and the sky solar disc across shadow mode switches', async () => {
        const sun: BundleSun = { color: [1, 1, 1], intensity: 3, direction: [0, -1, 0] };
        const point: BundleLight = { x: 4, y: 2, z: -6, lumens: 800, radius: 10, sourceRadius: 0.45 };

        const { scene, loaded } = await loadIntoScene(sun, [point]);
        applyLightVolumes(scene.lights, [point], sun);

        const shadows = new Shadows(null, 'sun');
        shadows.followAll(loaded.lights, 'world');
        shadows.follow(loaded.sun!, 'sun');

        // Switching `'sun' -> 'all' -> 'off' -> 'sun'` triggers `LightSystem`'s
        // `castShadow` listener (`apply_light_properties`), which re-copies
        // `component.radius` onto Shade's lights.
        shadows.setMode('all');
        shadows.setMode('off');
        shadows.setMode('sun');

        const shadePoint = scene.lights.elements.find((l) => l instanceof PointLight)!;
        const shadeSun = scene.lights.elements.find((l) => l instanceof DirectionalLight)!;

        expect(shadePoint.radius).toBe(0.45);
        expect(shadeSun.radius).toBe(SUN_ANGULAR_RADIUS);
        expect(resolve_atmosphere_sun(scene).sun_has_disc).toBe(1);
    });

    it('creates no directional light when bundle.sun is null', async () => {
        const { scene, loaded } = await loadIntoScene(null);
        expect(loaded.sun).toBeNull();
        expect(loaded.lightEntities).toHaveLength(0);
        expect(scene.lights.elements).toHaveLength(0);
    });

    it('aims every built sun-lit map downward above the horizon', async () => {
        const maps = readdirSync(BUILT).filter((name) =>
            existsSync(join(BUILT, name, 'scene.json'))
        );

        let sunMaps = 0;
        for (const map of maps) {
            const raw = JSON.parse(
                readFileSync(join(BUILT, map, 'scene.json'), 'utf8')
            ) as { sun: BundleSun | null };
            if (raw.sun === null) continue;

            sunMaps += 1;
            const { ecd, loaded } = await loadIntoScene(raw.sun);
            const transform = ecd.getComponent(loaded.lightEntities[0]!, Transform64)!;

            // `-direction.y` is cos(theta_sun) in `shader_refresh_light_poses`;
            // positive means above the horizon rather than horizon-extinguished.
            expect(-transform[9]!, `${map} matrix +Z should point downward`).toBeGreaterThan(0.5);
            expect(-transform.forward[1]!, `${map} forward should point downward`).toBeGreaterThan(0.5);
        }

        expect(sunMaps).toBeGreaterThan(0);
    });
});
