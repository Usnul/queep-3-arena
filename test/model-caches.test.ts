/*
 * model-caches.test.ts -- unit tests for pre-baked GI model SDF and surface
 * cache target resolution, bundle loading, and upload validation.
 *
 * Copyright (C) 2026 queep-3-arena contributors
 *
 * This program is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation; either version 2 of the License, or (at your option) any later
 * version. See LICENSE.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MESH_SDF_EMPTY }
    from '@woosh/meep-engine/src/shade/renderer/geometry/sdf/MESH_SDF.js';
import { ModelCacheBundle, ModelCacheBundleCache, ModelCacheBundleField }
    from '@woosh/meep-engine/src/shade/renderer/geometry/sdf/bundle/ModelCacheBundle.js';
import { model_cache_bundle_read }
    from '@woosh/meep-engine/src/shade/renderer/geometry/sdf/bundle/model_cache_bundle_read.js';
import { model_cache_bundle_write }
    from '@woosh/meep-engine/src/shade/renderer/geometry/sdf/bundle/model_cache_bundle_write.js';
import { ProbeClipmapSettings }
    from '@woosh/meep-engine/src/shade/renderer/global_illumination/probe_clipmap/ProbeClipmapSettings.js';
import type { GPUGeometryMetadata }
    from '@woosh/meep-engine/src/shade/renderer/geometry/GPUGeometryMetadata.js';
import type { MeshletGeometry }
    from '@woosh/meep-engine/src/shade/renderer/geometry/MeshletGeometry.js';
import type { ShadeMaterial }
    from '@woosh/meep-engine/src/shade/renderer/material/ShadeMaterial.js';
import type { Scene } from '@woosh/meep-engine/src/shade/renderer/scene/Scene.js';

import {
    collectModelCacheTargets,
    loadModelCaches,
    uploadModelCaches,
    type GeometryRegistry,
    type MapSdfMesh,
    type ModelCacheHost,
} from '../src/client/ModelCaches.ts';

function fakeGeometry(tag: string): MeshletGeometry {
    return { tag } as unknown as MeshletGeometry;
}

function fakeMaterial(id: number): ShadeMaterial {
    return { id } as unknown as ShadeMaterial;
}

function fakeRegistry(mapping: Map<MeshletGeometry, GPUGeometryMetadata>): GeometryRegistry {
    const added = new Set<MeshletGeometry>();
    return {
        add(geometry) {
            const fresh = !added.has(geometry);
            added.add(geometry);
            return fresh;
        },
        get_metadata(geometry) {
            return added.has(geometry) ? mapping.get(geometry) : undefined;
        },
    };
}

function minimalBundle(voxelSize: number, maxBricks: number, fieldCount: number, cacheCount: number): ModelCacheBundle {
    const bundle = new ModelCacheBundle();
    bundle.voxel_size = Math.fround(voxelSize);
    bundle.max_bricks = maxBricks;

    for (let f = 0; f < fieldCount; f++) {
        const field = new ModelCacheBundleField();
        field.voxel = Math.fround(voxelSize);
        field.bricks.set([2, 2, 2]);
        field.level_count = 1;
        field.entries = new Uint32Array(8).fill(MESH_SDF_EMPTY);
        bundle.fields.push(field);
    }

    for (let c = 0; c < cacheCount; c++) {
        const cache = new ModelCacheBundleCache();
        cache.field = Math.min(c, Math.max(0, fieldCount - 1));
        bundle.caches.push(cache);
    }

    return bundle;
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('collectModelCacheTargets', () => {
    it('deduplicates shared geometry records and (geometry, material) pairs in first-seen order', () => {
        const g0 = fakeGeometry('wall');
        const g1 = fakeGeometry('door-a');
        const g2 = fakeGeometry('door-b');

        const r0 = { index: 10 } as GPUGeometryMetadata;
        const r1 = { index: 11 } as GPUGeometryMetadata;

        // g1 and g2 resolve to the same GPU record (content-deduplicated geometry)
        const registry = fakeRegistry(new Map([
            [g0, r0],
            [g1, r1],
            [g2, r1],
        ]));

        const m0 = fakeMaterial(1);
        const m1 = fakeMaterial(2);
        const m2 = fakeMaterial(3);

        const meshes: MapSdfMesh[] = [
            { geometry: g0, material: m0 },
            { geometry: g1, material: m1 },
            { geometry: g2, material: m1 }, // duplicate (r1, m1)
            { geometry: g2, material: m2 }, // distinct (r1, m2)
        ];

        const targets = collectModelCacheTargets(registry, meshes);

        expect(targets.records).toEqual([r0, r1]);
        expect(targets.pairs).toEqual([
            { record: r0, material: m0 },
            { record: r1, material: m1 },
            { record: r1, material: m2 },
        ]);
    });
});

describe('uploadModelCaches', () => {
    function makeHost(meshes: readonly MapSdfMesh[]) {
        const mapping = new Map<MeshletGeometry, GPUGeometryMetadata>();
        meshes.forEach((m, idx) => {
            if (!mapping.has(m.geometry)) {
                mapping.set(m.geometry, { index: idx } as GPUGeometryMetadata);
            }
        });
        const registry = fakeRegistry(mapping);

        let voxel = 0.125;
        let maxBricks = 18;
        const uploadSpy = vi.fn().mockReturnValue(mapping.size);
        const configureSpy = vi.fn((v: number, m: number) => {
            voxel = v;
            maxBricks = m;
        });

        const host: ModelCacheHost = {
            renderer: {
                probe_clipmap: {
                    mesh_sdf_voxel_size: 0.125,
                    mesh_sdf_max_bricks: 18,
                    mesh_sdf_bake_budget: 23,
                    surface_bake_budget: 512,
                },
                scenes: {
                    obtain: () => ({
                        geometries: {
                            add: registry.add,
                            get_metadata: registry.get_metadata,
                            sdf: {
                                get voxel_size() {
                                    return voxel;
                                },
                                get max_bricks() {
                                    return maxBricks;
                                },
                                configure: configureSpy,
                                upload_bundle: uploadSpy,
                            },
                        },
                    }) as unknown as import('@woosh/meep-engine/src/shade/renderer/scene/GPUSceneContext.js').GPUSceneContext,
                },
            },
        };

        return { host, uploadSpy, configureSpy };
    }

    it('configures SDF settings and uploads a matching bundle without deduplicating against resident slots', () => {
        const meshes: MapSdfMesh[] = [
            { geometry: fakeGeometry('a'), material: fakeMaterial(1) },
            { geometry: fakeGeometry('b'), material: fakeMaterial(2) },
        ];
        const { host, uploadSpy, configureSpy } = makeHost(meshes);
        const bundle = minimalBundle(0.125, 18, 2, 2);

        const result = uploadModelCaches(host, {} as Scene, { bundle, bytes: 2048 }, meshes);

        expect(configureSpy).toHaveBeenCalledWith(0.125, 18);
        expect(uploadSpy).toHaveBeenCalledTimes(1);
        expect(uploadSpy.mock.calls[0]![3]).toBe(false);
        expect(result).toEqual({
            status: 'uploaded',
            uploaded: 2,
            fields: 2,
            caches: 2,
            bricks: 0,
            bytes: 2048,
        });
    });

    it('rejects a bundle baked with different voxel size or max_bricks without calling upload_bundle', () => {
        const meshes: MapSdfMesh[] = [{ geometry: fakeGeometry('a'), material: fakeMaterial(1) }];
        const { host, uploadSpy } = makeHost(meshes);

        const badVoxel = uploadModelCaches(
            host,
            {} as Scene,
            { bundle: minimalBundle(0.25, 18, 1, 1), bytes: 128 },
            meshes
        );
        expect(badVoxel.status).toBe('mismatch');

        const badCap = uploadModelCaches(
            host,
            {} as Scene,
            { bundle: minimalBundle(0.125, 16, 1, 1), bytes: 128 },
            meshes
        );
        expect(badCap.status).toBe('mismatch');
        expect(uploadSpy).not.toHaveBeenCalled();
    });

    it('rejects a bundle whose field or cache counts do not match the loaded map', () => {
        const meshes: MapSdfMesh[] = [
            { geometry: fakeGeometry('a'), material: fakeMaterial(1) },
            { geometry: fakeGeometry('b'), material: fakeMaterial(2) },
        ];
        const { host, uploadSpy } = makeHost(meshes);

        const wrongFields = uploadModelCaches(
            host,
            {} as Scene,
            { bundle: minimalBundle(0.125, 18, 1, 2), bytes: 128 },
            meshes
        );
        expect(wrongFields.status).toBe('mismatch');

        const wrongCaches = uploadModelCaches(
            host,
            {} as Scene,
            { bundle: minimalBundle(0.125, 18, 2, 1), bytes: 128 },
            meshes
        );
        expect(wrongCaches.status).toBe('mismatch');
        expect(uploadSpy).not.toHaveBeenCalled();
    });

    it('rejects a bundle whose surface cache references a different field than the pair', () => {
        const meshes: MapSdfMesh[] = [
            { geometry: fakeGeometry('a'), material: fakeMaterial(1) },
            { geometry: fakeGeometry('b'), material: fakeMaterial(2) },
        ];
        const { host, uploadSpy } = makeHost(meshes);
        const bundle = minimalBundle(0.125, 18, 2, 2);
        bundle.caches[0]!.field = 1;
        bundle.caches[1]!.field = 0;

        const result = uploadModelCaches(host, {} as Scene, { bundle, bytes: 128 }, meshes);
        expect(result.status).toBe('mismatch');
        expect(uploadSpy).not.toHaveBeenCalled();
    });

    it('reports mismatch when upload_bundle accepts zero fields due to layout drift', () => {
        const meshes: MapSdfMesh[] = [
            { geometry: fakeGeometry('a'), material: fakeMaterial(1) },
        ];
        const { host, uploadSpy } = makeHost(meshes);
        uploadSpy.mockReturnValue(0);

        const result = uploadModelCaches(
            host,
            {} as Scene,
            { bundle: minimalBundle(0.125, 18, 1, 1), bytes: 128 },
            meshes
        );
        expect(result.status).toBe('mismatch');
    });
});

describe('loadModelCaches', () => {
    it('round-trips a serialized ModelCacheBundle', async () => {
        const written = model_cache_bundle_write(minimalBundle(0.125, 18, 2, 2));
        const body = written.buffer.slice(written.byteOffset, written.byteOffset + written.byteLength) as ArrayBuffer;
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
            new Response(body, {
                status: 200,
                headers: { 'content-type': 'application/octet-stream' },
            })
        ));

        const loaded = await loadModelCaches('/assets/built/oa_dm1');

        expect(loaded).not.toBeNull();
        expect(loaded!.bytes).toBe(written.byteLength);
        expect(loaded!.bundle.fields.length).toBe(2);
        expect(loaded!.bundle.caches.length).toBe(2);
        expect(loaded!.bundle.voxel_size).toBe(Math.fround(0.125));
        expect(loaded!.bundle.max_bricks).toBe(18);
    });

    it('returns null when the dev server answers with an HTML fallback', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
            new Response('<!doctype html>', {
                status: 200,
                headers: { 'content-type': 'text/html; charset=utf-8' },
            })
        ));

        expect(await loadModelCaches('/assets/built/oa_dm1')).toBeNull();
    });

    it('returns null and warns on corrupt binary data', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
            new Response(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), {
                status: 200,
                headers: { 'content-type': 'application/octet-stream' },
            })
        ));

        expect(await loadModelCaches('/assets/built/oa_dm1')).toBeNull();
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    it('returns null and warns when the network fetch rejects', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network down')));

        expect(await loadModelCaches('/assets/built/oa_dm1')).toBeNull();
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });
});

const BUILT_MAPS = ['aggressor', 'am_thornish', 'oa_dm1', 'oa_dm4', 'oa_dm5', 'oa_dm7'] as const;

describe('committed level model-caches.mcbn artefacts', () => {
    const defaults = new ProbeClipmapSettings();

    for (const map of BUILT_MAPS) {
        it(`${map} ships a valid ModelCacheBundle matching its scene meshes and renderer defaults`, () => {
            const dir = resolve(import.meta.dirname, '..', 'assets', 'built', map);
            const cachePath = resolve(dir, 'model-caches.mcbn');
            const scenePath = resolve(dir, 'scene.json');

            expect(existsSync(cachePath)).toBe(true);

            const scene = JSON.parse(readFileSync(scenePath, 'utf8')) as {
                materials: { transparency?: string }[];
                meshes: { material: number }[];
            };
            const expectedSdfMeshes = scene.meshes.filter(
                (m) => scene.materials[m.material]?.transparency !== 'blend'
            ).length;

            const raw = readFileSync(cachePath);
            const bundle = model_cache_bundle_read(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));

            expect(bundle.voxel_size).toBe(Math.fround(defaults.mesh_sdf_voxel_size));
            expect(bundle.max_bricks).toBe(defaults.mesh_sdf_max_bricks);
            expect(bundle.fields.length).toBe(expectedSdfMeshes);
            expect(bundle.caches.length).toBe(expectedSdfMeshes);
            expect(bundle.brick_count).toBeGreaterThan(0);
        });
    }
});
