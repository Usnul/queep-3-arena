/*
 * ModelCaches.ts -- pre-baked per-mesh SDFs and material surface caches for
 * ScreenProbes global illumination and GPU acoustics.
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
 * ScreenProbes GI and GPU acoustics both trace the scene's brick clipmap,
 * which is built from per-geometry signed distance fields (Model SDFs) and
 * per-(geometry, material) surface material voxel caches (Model Surface
 * Caches). Without a pre-baked bundle, Shade computes both on the GPU across
 * the first several seconds after a map loads.
 *
 * `ModelCacheBundle` packages both caches for a level's SDF-world meshes into
 * a single binary (`model-caches.mcbn`), deduplicating identical SDF bricks
 * across fields and sorting bricks/blocks in Morton order for GPU locality.
 * At load time the bundle is uploaded directly into `GPUGeometrySDFManager`
 * before the map's entities enter the scene so the world is resident without
 * live baking.
 */

import { MESH_SDF_BAKE_BUDGET_MAX } from '@woosh/meep-engine/src/shade/renderer/geometry/sdf/GPUGeometrySDFManager.js';
import { MeshSDFState } from '@woosh/meep-engine/src/shade/renderer/geometry/sdf/MESH_SDF.js';
import { ModelCacheBundle } from '@woosh/meep-engine/src/shade/renderer/geometry/sdf/bundle/ModelCacheBundle.js';
import { model_cache_bundle_read } from '@woosh/meep-engine/src/shade/renderer/geometry/sdf/bundle/model_cache_bundle_read.js';
import { model_cache_bundle_write } from '@woosh/meep-engine/src/shade/renderer/geometry/sdf/bundle/model_cache_bundle_write.js';
import type { GPUGeometryManager } from '@woosh/meep-engine/src/shade/renderer/geometry/GPUGeometryManager.js';
import type { GPUGeometryMetadata } from '@woosh/meep-engine/src/shade/renderer/geometry/GPUGeometryMetadata.js';
import type { MeshletGeometry } from '@woosh/meep-engine/src/shade/renderer/geometry/MeshletGeometry.js';
import type { ShadeMaterial } from '@woosh/meep-engine/src/shade/renderer/material/ShadeMaterial.js';
import type { GPUSceneContext } from '@woosh/meep-engine/src/shade/renderer/scene/GPUSceneContext.js';
import type { Scene } from '@woosh/meep-engine/src/shade/renderer/scene/Scene.js';

import { fetchOptionalBinary } from './optionalAsset.ts';

/** Filename written next to `scene.json` by `?bake=gi`. */
export const MODEL_CACHES_FILE = 'model-caches.mcbn';

/** Elevated per-frame GPU budgets used while running an explicit `?bake=gi`. */
const BAKE_SDF_BUDGET = Math.min(256, MESH_SDF_BAKE_BUDGET_MAX);
const BAKE_SURFACE_BUDGET = 1024;

/** Maximum time to wait for a map's GPU SDF + surface-cache bake before aborting. */
const BAKE_TIMEOUT_MS = 180_000;

/** One map mesh that enters the SDF world: its geometry and bound material. */
export interface MapSdfMesh {
    readonly geometry: MeshletGeometry;
    readonly material: ShadeMaterial;
}

/** Unique geometry records and (geometry, material) pairs in deterministic map order. */
export interface ModelCacheTargets {
    readonly records: readonly GPUGeometryMetadata[];
    readonly pairs: readonly {
        readonly record: GPUGeometryMetadata;
        readonly material: ShadeMaterial;
    }[];
}

export type ModelCacheUploadResult =
    | {
          readonly status: 'uploaded';
          readonly uploaded: number;
          readonly fields: number;
          readonly caches: number;
          readonly bricks: number;
          readonly bytes: number;
      }
    | {
          readonly status: 'mismatch';
          readonly reason: string;
      };

export interface ModelCacheBake {
    readonly bytes: Uint8Array;
    readonly fields: number;
    readonly caches: number;
    readonly bricks: number;
    readonly milliseconds: number;
}

/** Minimal surface of `GraphicsEngine` needed to upload or bake model caches. */
export interface ModelCacheHost {
    readonly renderer: {
        readonly probe_clipmap: {
            mesh_sdf_voxel_size: number;
            mesh_sdf_max_bricks: number;
            mesh_sdf_bake_budget: number;
            surface_bake_budget: number;
        };
        readonly scenes: {
            obtain(scene: Scene): GPUSceneContext;
        };
    } | null;
}

/**
 * Minimal geometry manager interface used by {@link collectModelCacheTargets}.
 * Structural so unit tests can verify deterministic deduplication without a GPU device.
 */
export interface GeometryRegistry {
    add(geometry: MeshletGeometry): boolean;
    get_metadata(geometry: MeshletGeometry): GPUGeometryMetadata | undefined;
}

/**
 * Resolve each SDF-world map mesh to its unique GPU geometry record and
 * unique `(geometry, material)` surface-cache pair, preserving first-seen
 * bundle order.
 *
 * Both {@link uploadModelCaches} and {@link bakeModelCaches} call this helper
 * so field and cache indices in `model-caches.mcbn` always match on load.
 */
export function collectModelCacheTargets(
    geometries: GeometryRegistry,
    meshes: readonly MapSdfMesh[]
): ModelCacheTargets {
    const records: GPUGeometryMetadata[] = [];
    const seenRecord = new Set<number>();

    const pairs: { readonly record: GPUGeometryMetadata; readonly material: ShadeMaterial }[] = [];
    const seenPair = new Set<string>();

    for (const mesh of meshes) {
        geometries.add(mesh.geometry);
        const record = geometries.get_metadata(mesh.geometry);
        if (record === undefined) continue;

        if (!seenRecord.has(record.index)) {
            seenRecord.add(record.index);
            records.push(record);
        }

        const pairKey = `${record.index}:${mesh.material.id}`;
        if (!seenPair.has(pairKey)) {
            seenPair.add(pairKey);
            pairs.push({ record, material: mesh.material });
        }
    }

    return { records, pairs };
}

/**
 * Fetch and parse a map's pre-baked `model-caches.mcbn`, or return null if it
 * is absent or unreadable.
 *
 * A missing or incompatible bundle is non-fatal: Shade falls back to baking
 * each mesh's SDF and surface cache on the GPU as frames run.
 */
export async function loadModelCaches(
    baseUrl: string
): Promise<{ readonly bundle: ModelCacheBundle; readonly bytes: number } | null> {
    try {
        const data = await fetchOptionalBinary(`${baseUrl}/${MODEL_CACHES_FILE}`);
        if (data === null) return null;

        const bundle = model_cache_bundle_read(new Uint8Array(data));
        return { bundle, bytes: data.byteLength };
    } catch (e: unknown) {
        console.warn(
            `[queep] ignoring unreadable ${baseUrl}/${MODEL_CACHES_FILE}: ` +
            (e instanceof Error ? e.message : String(e))
        );
        return null;
    }
}

/**
 * Upload a pre-baked `ModelCacheBundle` for a map's SDF-world meshes.
 *
 * Call before the map's entities are attached to the scene so every geometry
 * is still in `HOST_NONE` and takes its pre-baked field and surface cache
 * without queueing a live GPU bake.
 */
export function uploadModelCaches(
    graphics: ModelCacheHost,
    scene: Scene,
    loaded: { readonly bundle: ModelCacheBundle; readonly bytes: number },
    meshes: readonly MapSdfMesh[]
): ModelCacheUploadResult {
    const renderer = graphics.renderer;
    if (renderer === null) {
        return { status: 'mismatch', reason: 'renderer is not running' };
    }

    const sceneContext = renderer.scenes.obtain(scene);
    const sdf = sceneContext.geometries.sdf;
    const settings = renderer.probe_clipmap;

    sdf.configure(settings.mesh_sdf_voxel_size, settings.mesh_sdf_max_bricks);

    const { bundle } = loaded;
    const expectedVoxel = Math.fround(sdf.voxel_size);

    if (bundle.voxel_size !== expectedVoxel || bundle.max_bricks !== sdf.max_bricks) {
        return {
            status: 'mismatch',
            reason:
                `bundle baked at voxel=${bundle.voxel_size}, max_bricks=${bundle.max_bricks}; ` +
                `renderer expects voxel=${expectedVoxel}, max_bricks=${sdf.max_bricks}`,
        };
    }

    const targets = collectModelCacheTargets(
        sceneContext.geometries as GPUGeometryManager,
        meshes
    );

    if (bundle.fields.length !== targets.records.length) {
        return {
            status: 'mismatch',
            reason:
                `bundle has ${bundle.fields.length} SDF fields for ${targets.records.length} map geometries`,
        };
    }

    if (bundle.caches.length !== targets.pairs.length) {
        return {
            status: 'mismatch',
            reason:
                `bundle has ${bundle.caches.length} surface caches for ${targets.pairs.length} map material pairs`,
        };
    }

    const fieldIndexByRecord = new Map<number, number>();
    for (let i = 0; i < targets.records.length; i++) {
        fieldIndexByRecord.set(targets.records[i]!.index, i);
    }

    for (let c = 0; c < bundle.caches.length; c++) {
        const expectedField = fieldIndexByRecord.get(targets.pairs[c]!.record.index);
        if (bundle.caches[c]!.field !== expectedField) {
            return {
                status: 'mismatch',
                reason:
                    `bundle cache ${c} references field ${bundle.caches[c]!.field}, ` +
                    `expected ${String(expectedField)}`,
            };
        }
    }

    const uploaded = sdf.upload_bundle(
        bundle,
        [...targets.records],
        targets.pairs.map((p) => p.material),
        false
    );

    if (uploaded === 0 && targets.records.length > 0) {
        return {
            status: 'mismatch',
            reason: 'no SDF fields matched the current map geometry layouts',
        };
    }

    return {
        status: 'uploaded',
        uploaded,
        fields: targets.records.length,
        caches: targets.pairs.length,
        bricks: bundle.brick_count,
        bytes: loaded.bytes,
    };
}

function nextAnimationFrame(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Wait for every SDF-world map mesh to finish baking its Model SDF and Model
 * Surface Cache on the GPU, then export them as a Morton-sorted
 * `ModelCacheBundle`.
 */
export async function bakeModelCaches(
    graphics: ModelCacheHost,
    scene: Scene,
    meshes: readonly MapSdfMesh[]
): Promise<ModelCacheBake> {
    const renderer = graphics.renderer;
    if (renderer === null) {
        throw new Error('renderer is not running');
    }

    const t0 = performance.now();
    const sceneContext = renderer.scenes.obtain(scene);
    const sdf = sceneContext.geometries.sdf;
    const settings = renderer.probe_clipmap;

    const prevSdfBudget = settings.mesh_sdf_bake_budget;
    const prevSurfaceBudget = settings.surface_bake_budget;
    settings.mesh_sdf_bake_budget = BAKE_SDF_BUDGET;
    settings.surface_bake_budget = BAKE_SURFACE_BUDGET;

    try {
        const targets = collectModelCacheTargets(
            sceneContext.geometries as GPUGeometryManager,
            meshes
        );

        let cacheIds: number[] = [];

        for (;;) {
            await nextAnimationFrame();

            if (graphics.renderer !== renderer) {
                throw new Error('renderer stopped or restarted during model cache bake');
            }

            if (performance.now() - t0 > BAKE_TIMEOUT_MS) {
                throw new Error(`model cache bake timed out after ${BAKE_TIMEOUT_MS / 1000} s`);
            }

            const holds = sceneContext.brick_clipmap.holds;
            if (holds === undefined) continue;

            if (sdf.baking_count > 0 || sdf.queued_count > 0 || sdf.surfaces.has_pending_bake) {
                continue;
            }

            let allResident = true;
            for (const record of targets.records) {
                if (sdf.state_of(record) !== MeshSDFState.Resident) {
                    allResident = false;
                    break;
                }
            }
            if (!allResident) continue;

            cacheIds = [];
            for (const pair of targets.pairs) {
                const cacheId = holds.surface_cache_of(pair.record, pair.material);
                if (cacheId === undefined || !sdf.surfaces.is_resident(cacheId)) {
                    allResident = false;
                    break;
                }
                cacheIds.push(cacheId);
            }
            if (!allResident) continue;

            break;
        }

        const bundle = await sdf.export_bundle([...targets.records], cacheIds, true);
        const bytes = model_cache_bundle_write(bundle);

        return {
            bytes,
            fields: bundle.fields.length,
            caches: bundle.caches.length,
            bricks: bundle.brick_count,
            milliseconds: performance.now() - t0,
        };
    } finally {
        settings.mesh_sdf_bake_budget = prevSdfBudget;
        settings.surface_bake_budget = prevSurfaceBudget;
    }
}

/**
 * Write baked model-cache bytes to `assets/built/<map>/model-caches.mcbn` via
 * the Vite dev server's `/__bake/` sink.
 */
export async function postModelCaches(mapName: string, bytes: Uint8Array): Promise<string> {
    const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const response = await fetch(`/__bake/${mapName}/${MODEL_CACHES_FILE}`, {
        method: 'POST',
        body,
    });

    if (!response.ok) {
        throw new Error(`/__bake/${mapName}/${MODEL_CACHES_FILE}: HTTP ${response.status}`);
    }

    return response.text();
}
