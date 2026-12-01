/*
 * loadMap.ts -- instantiate a converted Q3 map as meep ECS entities.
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
 * One `ShadedGeometry` entity per material group, one `Light` entity per
 * reconstructed emitter. Nothing here is Q3-specific beyond the bundle format --
 * it is the smallest amount of code that turns the pipeline's output into
 * something meep draws.
 */

import Entity from '@woosh/meep-engine/src/engine/ecs/Entity.js';
import Quaternion from '@woosh/meep-engine/src/core/geom/Quaternion.js';
import Vector3 from '@woosh/meep-engine/src/core/geom/Vector3.js';
import { Transform64 } from '@woosh/meep-engine/src/engine/ecs/transform/Transform64.js';
import { ShadedGeometry } from '@woosh/meep-engine/src/engine/graphics/ecs/mesh-v2/ShadedGeometry.js';
import { ShadedGeometryFlags } from '@woosh/meep-engine/src/engine/graphics/ecs/mesh-v2/ShadedGeometryFlags.js';
import { Light } from '@woosh/meep-engine/src/engine/graphics/ecs/light/Light.js';
import { LightType } from '@woosh/meep-engine/src/engine/graphics/ecs/light/LightType.js';
import { TransparencyMode } from '@woosh/meep-engine/src/shade/renderer/material/TransparencyMode.js';

import { meshlet_geometry_build_from_geometry } from '@woosh/meep-engine/src/shade/renderer/geometry/meshlet_geometry_build_from_geometry.js';

import type { MapSdfMesh } from '../ModelCaches.ts';
import type { SceneBundle } from './SceneBundle.ts';
import { buildMaterials, buildGeometry } from './bundle.ts';
import { SUN_ANGULAR_RADIUS, volumeOf } from './lightVolume.ts';

/** One drawn mesh of a moving submodel: the pose, and the entity carrying it. */
export interface PlacedMesh {
    readonly transform: Transform64;
    readonly entity: number;
}

export interface LoadMapOptions {
    /**
     * Invoked after all map geometries and materials are constructed, before
     * their ECS entities are built. Used to upload pre-baked model SDFs and
     * surface caches before `ShadedGeometrySystem` queues live GPU bakes.
     */
    readonly beforeAttach?: (sdfMeshes: readonly MapSdfMesh[]) => Promise<void> | void;
}

export interface LoadedMap {
    readonly bundle: SceneBundle;
    readonly meshEntities: readonly number[];
    /** Non-transparent map meshes that participate in the SDF world, in bundle order. */
    readonly sdfMeshes: readonly MapSdfMesh[];
    /**
     * BSP model index -> the drawn meshes of that submodel. Model 0 is absent.
     *
     * Transform and entity together rather than in two parallel maps, which is
     * what this was until meep 3.16.0. Both halves now have a caller: the
     * transform is what a mover's pose is written into, and the entity is what
     * that write is announced against (`t64_announce_change`) as well as what an
     * `Interpolated` is hung on. Two maps documented as being "in the same order"
     * is one more thing that can stop being true.
     */
    readonly submodelMeshes: ReadonlyMap<number, readonly PlacedMesh[]>;
    readonly lightEntities: readonly number[];
    /**
     * The point lights this map put in the world, in `bundle.lights` order.
     *
     * Handed back rather than left inside, because whether they cast shadows is
     * a setting rather than a property of the map -- and the alternative to
     * returning the components is looking them back up off the entities. See
     * `Shadows`, which is what `main.ts` hands them to.
     */
    readonly lights: readonly Light[];
    /** The map's directional light, or null for a map with no `q3map_sun`. */
    readonly sun: Light | null;
    readonly timings: Readonly<Record<string, number>>;
}

/** Entity builders require the full dataset contract in Meep 3.25. */
type EcsDataset = import('@woosh/meep-engine/src/engine/ecs/EntityComponentDataset.js').EntityComponentDataset;

/**
 * Load a converted map into the given ECS dataset.
 *
 * @param baseUrl e.g. `/assets/built/oa_dm1`
 */
export async function loadMap(
    ecd: EcsDataset,
    baseUrl: string,
    options?: LoadMapOptions
): Promise<LoadedMap> {
    const t0 = performance.now();

    const [bundle, geometryBuffer] = await Promise.all([
        fetch(`${baseUrl}/scene.json`).then((r) => {
            if (!r.ok) throw new Error(`${baseUrl}/scene.json: HTTP ${r.status}`);
            return r.json() as Promise<SceneBundle>;
        }),
        fetch(`${baseUrl}/geometry.bin`).then((r) => {
            if (!r.ok) throw new Error(`${baseUrl}/geometry.bin: HTTP ${r.status}`);
            return r.arrayBuffer();
        }),
    ]);

    const tFetched = performance.now();

    const vertices = new Float32Array(geometryBuffer, 0, bundle.vertexBytes / 4);
    const indices = new Uint32Array(geometryBuffer, bundle.vertexBytes, bundle.indexBytes / 4);

    if (!ecd.isComponentTypeRegistered(ShadedGeometry)) ecd.registerComponentType(ShadedGeometry);
    if (!ecd.isComponentTypeRegistered(Transform64)) ecd.registerComponentType(Transform64);
    if (!ecd.isComponentTypeRegistered(Light)) ecd.registerComponentType(Light);

    const materials = await buildMaterials(bundle, baseUrl);
    const tMaterials = performance.now();

    const meshEntities: number[] = [];
    const sdfMeshes: MapSdfMesh[] = [];

    /*
     Which meshes belong to a *moving* BSP model, so they can be given their own
     transform. Older bundles have no `submodels` table, in which case every
     mesh is world geometry.
    */
    const movingMesh = new Map<number, number>();
    for (const submodel of bundle.submodels ?? []) {
        if (submodel.model === 0) continue;
        for (const mesh of submodel.meshes) movingMesh.set(mesh, submodel.model);
    }

    const pendingMeshes: {
        readonly shaded: ShadedGeometry;
        readonly transform: Transform64;
        readonly model: number | undefined;
    }[] = [];

    for (let i = 0; i < bundle.meshes.length; i++) {
        const mesh = bundle.meshes[i]!;
        const material = materials[mesh.material];
        if (material === undefined) continue;

        const geometry = buildGeometry(
            vertices,
            indices,
            bundle.vertexStride,
            mesh,
            `${bundle.name}:${material.name}`
        );

        const meshlet = meshlet_geometry_build_from_geometry(geometry);
        const shaded = ShadedGeometry.from(meshlet, material);

        if (material.transparency_mode !== TransparencyMode.Transparent) {
            sdfMeshes.push({ geometry: meshlet, material });
        }

        const transform = new Transform64();
        const model = movingMesh.get(i);

        if (model !== undefined) {
            shaded.setFlag(ShadedGeometryFlags.DeferredBoundsUpdate);
        }

        pendingMeshes.push({ shaded, transform, model });
    }

    if (options?.beforeAttach !== undefined) {
        await options.beforeAttach(sdfMeshes);
    }

    const submodelMeshes = new Map<number, PlacedMesh[]>();

    for (const { shaded, transform, model } of pendingMeshes) {
        const builder = new Entity();
        builder.add(transform).add(shaded).build(ecd);

        if (model !== undefined) {
            const list = submodelMeshes.get(model) ?? [];
            list.push({ transform, entity: builder.id });
            submodelMeshes.set(model, list);
        }

        meshEntities.push(builder.id);
    }

    const tGeometry = performance.now();

    const lightEntities: number[] = [];
    const lights: Light[] = [];

    for (const l of bundle.lights) {
        const light = new Light();
        light.type.set(LightType.POINT);
        /*
         Tungsten unless the light carries its own. The default is what a
         `q3map_surfacelight` gets: the directive is a scalar and the shader has
         no colour to give. A lightgrid light does carry one -- q3map2 baked the
         colour arriving at each cell -- so a red room stays red.
        */
        const c = l.color;
        if (c === undefined) light.color.setRGB(1, 0.94, 0.85);
        else light.color.setRGB(c[0]!, c[1]!, c[2]!);
        /*
         `PointLight.intensity` is candela and `intensity_lumens` is lumens, with
         `cd = lm / 4pi` for an isotropic source. The ECS `Light` component
         exposes only the candela field, so the conversion is done here rather
         than reaching past the component to Shade's own light object.
        */
        light.intensity.set(l.lumens / (4 * Math.PI));
        light.distance.set(l.radius);
        /*
         Source extent (`Light.radius`, added for GAP-030). Setting it on the
         ECS component ensures `LightSystem`'s `refresh` preserves the sphere
         radius whenever `Shadows` flips `castShadow`; `applyLightVolumes`
         still checks and counts the mirrored `Scene.lights` collection.
        */
        light.radius.set(volumeOf(l));
        /*
         Shadow-casting point lights are the expensive kind and a Q3 arena has
         dozens; the static shadowing q3map2 baked is already in the lightmaps.
         So `false` is what a light is *born* with, and whether it stays that way
         is the graphics menu's business rather than the loader's -- see
         `Shadows`, which is handed `lights` below and writes the flag its mode
         calls for.
        */
        light.castShadow.set(false);

        const transform = new Transform64();
        transform.setTranslation(l.x, l.y, l.z);

        const builder = new Entity();
        builder.add(transform).add(light).build(ecd);

        lightEntities.push(builder.id);
        lights.push(light);
    }

    let sun: Light | null = null;

    if (bundle.sun !== null) {
        sun = new Light();
        sun.type.set(LightType.DIRECTION);
        sun.color.setRGB(
            bundle.sun.color[0] ?? 1,
            bundle.sun.color[1] ?? 1,
            bundle.sun.color[2] ?? 1
        );
        sun.intensity.set(bundle.sun.intensity);
        sun.radius.set(SUN_ANGULAR_RADIUS);
        /*
         The one light that cast before there was a setting, and the reason an
         arena reads as lit at all. `Shadows` may still switch it off, which is
         what the menu's `off` means.
        */
        sun.castShadow.set(true);

        const transform = new Transform64();
        /*
         A directional light shines along its transform's forward (+Z): shadow
         cascade fitting, `resolve_atmosphere_sun`, and per-frame Hillaire
         atmospheric transmittance (`shader_refresh_light_poses`) all read that
         axis. An unoriented transform points at the horizon, where 35 air
         masses extinguish the sun.
        */
        const dx = bundle.sun.direction[0] ?? 0;
        const dy = bundle.sun.direction[1] ?? -1;
        const dz = bundle.sun.direction[2] ?? 0;
        const lenSq = dx * dx + dy * dy + dz * dz;
        const direction = Number.isFinite(lenSq) && lenSq > 1e-12
            ? new Vector3(dx, dy, dz).normalize()
            : new Vector3(0, -1, 0);
        const rotation = new Quaternion();
        rotation.fromUnitVectors(Vector3.forward, direction);
        rotation.normalize();

        transform.setTranslation(0, 2048, 0);
        transform.setRotation(rotation.x, rotation.y, rotation.z, rotation.w);
        transform.updateMatrix();

        const builder = new Entity();
        builder.add(transform).add(sun).build(ecd);
        lightEntities.push(builder.id);
    }

    const tLights = performance.now();

    return {
        bundle,
        meshEntities,
        sdfMeshes,
        submodelMeshes,
        lightEntities,
        lights,
        sun,
        timings: {
            fetch: tFetched - t0,
            materials: tMaterials - tFetched,
            geometry: tGeometry - tMaterials,
            lights: tLights - tGeometry,
            total: tLights - t0,
        },
    };
}
