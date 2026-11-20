/*
 * Acoustics.ts -- what the level is made of, as far as sound is concerned.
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
 * Since meep 3.75 the acoustic simulation is traced on the GPU, live, through
 * the scene's brick clipmap -- the same voxelised world the probe clipmap GI
 * traces, built from the *drawn meshes* (`GPUAcousticSystem`). Nothing is baked
 * and no second copy of the level exists: the map's render geometry is the
 * acoustic scene, and the only thing this port adds to it is what a surface is
 * made of, an `AcousticBody` on each map mesh.
 *
 * Before 3.75 this file also built a CPU occluder scene from the brush hulls and
 * carried an offline-baked probe field (`tools/bake-audio.ts`,
 * `audio-probes.bin`). meep removed both halves; see D-208.
 */

import { AcousticBody } from '@woosh/meep-engine/src/engine/sound/simulation/ecs/AcousticBody.js';
import { AcousticMaterial } from '@woosh/meep-engine/src/engine/sound/simulation/definition/AcousticMaterial.js';

/**
 * What a Quake III surface sounds like.
 *
 * Q3 has no acoustic material model at all -- a surface carries a texture and a
 * `surfaceparm`, and the sound code reads neither -- so there is nothing to
 * port here and this is a choice rather than a conversion. Two things decide
 * it.
 *
 * **Absorption rises with frequency**, because every real hard surface does,
 * and an arena of metal and stone is a live room.
 *
 * **Transmission is deliberately not zero.** A fully blocking wall silences
 * whatever is behind it, and in Quake III hearing an enemy through a wall is
 * not a defect -- it is the game's positional-audio channel, since Q3 models no
 * occlusion whatsoever. The GPU acoustics darken a path through a wall by the
 * wall's transmission per band, so this curve makes a sound behind a wall
 * *muffled* rather than gone: the lows carry, the top end does not.
 *
 * One instance, shared by every map mesh. Nothing writes to an
 * `AcousticMaterial` after it is attached -- `GPUAcousticSystem` copies its
 * bands into the scene database and `AcousticBody.fromJSON` replaces the object
 * rather than mutating it -- and a map is hundreds of meshes, so a copy each
 * would be hundreds of identical objects to no end.
 */
export const Q3_SURFACE: AcousticMaterial = AcousticMaterial.from({
    absorption: [0.06, 0.1, 0.16],
    scattering: 0.5,
    transmission: [0.5, 0.25, 0.08],
});

/** Entity builders require the full dataset contract in Meep 3.25. */
type EcsDataset = import('@woosh/meep-engine/src/engine/ecs/EntityComponentDataset.js').EntityComponentDataset;

/**
 * Give a map mesh entity Quake III's acoustic material.
 *
 * A mesh with no `AcousticBody` is still traced -- it is meep's default
 * `AcousticMaterial` -- so this decides how the level sounds, not whether it
 * blocks sound.
 *
 * @returns whether the component was added.
 */
export function addAcousticBody(ecd: EcsDataset, entity: number): boolean {
    /*
     Whether anything is listening, asked of the dataset rather than passed down
     from the caller. `EntityManager.addSystem` registers a system's dependency
     component types, so `AcousticBody` is a registered type exactly when
     `GPUAcousticSystem` is running -- and when it is not, this component would
     be inert. The browser registers the acoustic systems long before the map is
     loaded (`configureAcoustics`), and a run with no `AudioContext` at all, or a
     headless harness, registers neither and pays nothing.
    */
    if (!ecd.isComponentTypeRegistered(AcousticBody)) return false;

    ecd.addComponentToEntity(entity, AcousticBody.from(Q3_SURFACE));

    return true;
}
