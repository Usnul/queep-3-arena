/*
 * acoustics.test.ts -- the claims the acoustic wiring rests on that nothing
 * else would notice going wrong.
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
 * These fail *quietly*, which is the whole reason they are here. An acoustic
 * simulation has no correct output to compare against -- a room that is wrong
 * just sounds like a different room -- so the failures worth catching are the
 * ones that leave a running game with plausible sound and the wrong model
 * behind it.
 *
 * **What a surface is made of.** meep 3.75 traces the drawn meshes on the GPU,
 * so the only acoustic input this port authors is `Q3_SURFACE`, and the one
 * property it was chosen to hold -- a wall muffles rather than silences -- is
 * pinned below.
 *
 * **That a headless run pays nothing.** `addAcousticBody` adds a component per
 * map mesh only when the acoustic system has registered the type.
 */

import { describe, expect, it } from 'vitest';

import { AcousticBody } from '@woosh/meep-engine/src/engine/sound/simulation/ecs/AcousticBody.js';
import { EntityComponentDataset }
    from '@woosh/meep-engine/src/engine/ecs/EntityComponentDataset.js';
import { Transform64 } from '@woosh/meep-engine/src/engine/ecs/transform/Transform64.js';
import Entity from '@woosh/meep-engine/src/engine/ecs/Entity.js';

import { Q3_SURFACE, addAcousticBody } from '../src/client/Acoustics.ts';

describe('the acoustic material a Q3 surface gets', () => {
    /*
     Not a taste check -- the number itself is a judgement and the docblock
     argues for it. What is testable is the property the judgement was made to
     hold: a fully occluded source keeps *some* level, because the GPU
     acoustics darken a path through a wall by its transmission, and Quake III
     has no occlusion at all to lose the information to.
    */
    it('lets a fully occluded sound through, rather than silencing it', () => {
        for (let band = 0; band < 3; band++) {
            expect(Q3_SURFACE.transmission[band]).toBeGreaterThan(0);
        }
    });

    it('lets less of it through the higher the band, so a wall muffles', () => {
        expect(Q3_SURFACE.transmission[0]!).toBeGreaterThan(Q3_SURFACE.transmission[1]!);
        expect(Q3_SURFACE.transmission[1]!).toBeGreaterThan(Q3_SURFACE.transmission[2]!);
    });

    it('absorbs more the higher the band, as a hard surface does', () => {
        expect(Q3_SURFACE.absorption[0]!).toBeLessThan(Q3_SURFACE.absorption[1]!);
        expect(Q3_SURFACE.absorption[1]!).toBeLessThan(Q3_SURFACE.absorption[2]!);
    });
});

describe('putting the material on a map mesh', () => {
    function meshEntity(ecd: EntityComponentDataset): number {
        const builder = new Entity();
        builder.add(new Transform64()).build(ecd);
        return builder.id;
    }

    it('adds nothing when no acoustic system registered the component', () => {
        const ecd = new EntityComponentDataset();
        ecd.registerComponentType(Transform64);

        const entity = meshEntity(ecd);

        expect(addAcousticBody(ecd, entity)).toBe(false);
        expect(ecd.isComponentTypeRegistered(AcousticBody)).toBe(false);
    });

    it('gives the mesh Q3_SURFACE when it did', () => {
        const ecd = new EntityComponentDataset();
        ecd.registerComponentType(Transform64);
        ecd.registerComponentType(AcousticBody);

        const entity = meshEntity(ecd);

        expect(addAcousticBody(ecd, entity)).toBe(true);

        const body = ecd.getComponent(entity, AcousticBody);
        expect(body).toBeDefined();
        expect(body!.material).toBe(Q3_SURFACE);
    });
});
