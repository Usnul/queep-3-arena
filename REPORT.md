# Engineering report: porting Quake III / OpenArena onto meep

**Audience:** meep's maintainer. Everything here is meant to become a backlog item or be
consciously rejected.

**Method:** this document was appended to as the work happened rather than reconstructed
afterwards, and where something cost real time the time is stated. Entries say which phase they
were written in, so a claim that has since been overtaken can be dated — and several have been.
Where a later phase contradicted an earlier entry, the earlier one is kept with the correction
attached rather than quietly edited, because how a wrong conclusion was reached is usually the
part a maintainer can act on. GAP-006, GAP-007 and GAP-016 are the three worth reading for that
reason alone.

Two parts of this report were *not* written continuously and were re-derived from scratch in
phase 6: the executive summary, because two findings arrived late that outranked everything above
them, and the `trap_` coverage matrix, because auditing it against the shipping code showed that
maintaining it by editing notes had let it describe a plan rather than a build. Section 2 lists
what moved and D-067 explains why the check that was supposed to prevent that did not.

**Engine under test:** `@woosh/meep-engine`, consumed from npm as a peer dependency, unmodified.
Phases 0-6 ran against **3.0.2**; the port moved to **3.2.0** when BUG-7 was fixed there, and
every measurement that changed as a result has been re-taken and labelled with its version. No patching, no forking, no monkey-patching — where the engine did not do what
the port needed, the port worked around it and the workaround is written down here.

---

## 1. Executive summary

Ranked by how much they would cost the next person, not by how much they cost me.

**Re-ranked from scratch in phase 6, corrected after review, and then overtaken by a change of
direction.** Both corrections are worth stating before the list rather than after it.

The phase 6 ranking put "building a character controller on `shape_cast`" first, on the strength
of GAP-019 and GAP-020. That was wrong: meep ships `KinematicMover`, a kinematic character solver
with a `skin` standoff, a public `compute_penetration` depenetration step, Quake-lineage crease
handling and a 365-line design document — and I never opened it, because in phase 2 I had
evaluated the *controller* it sits beside, correctly rejected that, and let the rejection cover
the directory. GAP-020 is withdrawn; GAP-019 shrank to a Q3-fidelity constraint. GAP-021 is the
correction.

The maintainer then reversed the brief's central constraint: **port Q3 in spirit, not in body**,
and where Q3's exact movement semantics cannot be had inside the physics engine, change the
semantics to meep's. So the port's movement now runs Q3's *motor* -- `PM_Accelerate` and the
friction and command-scale functions around it, which is where strafe jumping actually lives -- on
`KinematicMover`, and `PM_SlideMove`, `PM_StepSlideMove` and `PM_GroundTrace` are retired
(D-071). GAP-012 and GAP-019 are no longer things this port needs; they are recorded as what it
cost to have believed otherwise. Item 4 below is what that change found in half an hour, and it is
the strongest argument in this report for the maintainer's instinct over mine.

1. **Getting from `npm install` to a rendered frame took about 2.5 hours, and none of it was
   spent on graphics.** The cheapest item on this list to fix and the only one that hits 100% of
   consumers on day one. The engine itself came up cleanly and rendered at 230 FPS on the first frame it drew. The time
   went to integration defects a consumer hits in a fixed order and cannot skip: an optional peer
   dependency that is a mandatory top-level import in the de-facto entry point (BUG-2), worker
   bundles addressed at a web-root path no application has and with no parameter to correct it
   (BUG-4), and a missing `./package.json` export that breaks the standard way of locating a
   package root (BUG-3). Each is individually a one-line fix. Together they are the entire
   first-run experience.

2. **A whole layer can be missed because of a decision about the layer next to it, and the
   package's own naming makes that easy.** This one cost this port about six hours and two wrong
   fixes, and most of the blame is mine — but the part that is not is cheap to fix and would stop
   it happening to the next person. meep ships `KinematicMover`: 635 lines of kinematic character
   solver, controller-agnostic by its own docblock and by its imports, with a `skin` standoff, a
   `compute_penetration` recover step, Quake-lineage crease handling (`MAX_CLIP_PLANES = 5`,
   `numbumps 4`, `MIN_WALK_NORMAL 0.7`), and a 365-line `DESIGN_COLLISION.md` beside it setting
   out the whole recover → slide → stairs → ground → settle sequence with a referenced constants
   table.

   It lives at `engine/control/first-person/collision/`. In phase 2 I evaluated
   `FirstPersonPlayerController`, correctly concluded a feel-first opinionated controller cannot
   host `bg_pmove` (GAP-009), wrote that up — *naming `KinematicMover` in the same paragraph* —
   and treated the directory as decided. Two phases later I filed its capabilities as absent from
   the engine, in what became GAP-019 and GAP-020. GAP-020 is now withdrawn outright; GAP-019 is
   a Q3-fidelity constraint rather than an engine gap.

   The engine-facing ask is one directory move plus a re-export: a solver that depends on nothing
   in the controller should not be namespaced inside it, and the most useful collision document
   in the package should not be filed under the one component a reader may already have ruled
   out. `engine/physics/character/` would have been found. See GAP-021.


3. **Five APIs accept a wrong-but-plausible call, do nothing, and report success at every
   diagnostic you reach for.** Roughly four hours in total, spread so thinly that none of them
   ever looked like the same problem twice — which is exactly why they belong together. The fifth
   was added in phase 7 and had been live and unnoticed since phase 3, which is the pattern
   demonstrating itself.

   - `PhysicsSystem` links `(RigidBody, Transform)`; attaching the *collider* is a separate
     `ColliderObserverSystem` the consumer must also register. Register only the first and every
     body is real, present in the broadphase, and completely intangible — 537 static bodies at
     the time it was measured, 529 in the current build — and
     `fraction === 1` for a sweep from a metre above a floor to 128 m below it, with nothing in
     the console (GAP-014).
   - `new Animation({ clips })` documents `List<AnimationClip>`, forwards to `fromJSON`, and
     rebuilds each entry by reading `json.name` only `if (typeof json.name === "string")` — which
     an `ObservedString` is not. The model loads, both skins are there, the list is the right
     length, every clip is an `AnimationClip`, every name is `""`, and nothing ever plays (BUG-1).
   - meep builds its pointer and keyboard devices on `viewStack.el` and starts them — but that
     element and everything under it are `pointer-events: none`, so no pointer event reaches the
     device, and although it carries `tabindex="0"` nothing focuses it, so key events go to
     `<body>`. The application renders at 160 FPS and cannot be played, which looks exactly like
     an application with no input code at all (GAP-017).
   - A scene with no environment map renders black. `make_default_environment` documents this
     well, but you only read that docblock if you already suspect the environment, and
     `EngineHarness.buildBasics` sets one up for you — so it bites at the moment you stop using
     the all-or-nothing helper, which is the moment you stop being a beginner.
   - A decal projects along its own **+Z**, into the surface, so a projector built by looking
     along the surface normal points exactly backwards and the composite's angle fade rejects it.
     The entity exists, the component is right, the texture loads, the atlas patch is acquired,
     the GPU record is packed, `record_count` is non-zero — and nothing is painted, ever
     (GAP-023). This one is the engine's least fault of the five: the convention *is* documented,
     precisely, in the shader chunk that implements it. It is not on `Decal`, and it is not on
     `DecalSystem3`.

   Every one of these is a first-use warning or a `@see`. The pattern is worth naming as a class:
   *the engine is very good at loud, specific failures* (section 7) *and has no story at all for
   silent ones.*

4. **Four real engine bugs, found by adopting the engine's own solvers rather than
   reimplementing around them -- one in phase 7 and three in phase 9, every one fixed upstream and
   confirmed here.** The first: `raycast` reported an immediate hit for
   a ray starting inside a convex hull's bounding box but outside the hull, where `overlap` at the
   same point correctly returned nothing. Twenty lines to reproduce, no map data, in BUG-7.

   `KinematicMover._categorizeGround` decides "am I standing on something walkable" with a centre
   raycast from `stepHeight` above the feet, and treats a steep normal there as a slope to slide
   down. Above any brush that does not fill its bounding box -- in a Quake III level, every wedge,
   ramp and cut corner -- that probe answered "inside, facing down", so the player rested on the
   surface and was never grounded, and jump, animation, footsteps and ground-stick were all wrong
   downstream. On `aggressor` it left bots grounded 51.6% of a match and stuck 23.3% of it, firing
   10 shots against the ported path's 420. On 3.2.0 the same match is 89.4% grounded, 4.4% stuck
   and 220 shots, and the false-hit rate across three levels is 0.0% where it was up to 10.4%.

   It is ranked here because of *how* it was found, which is the most useful methodological point
   in this report. Three sessions of building character movement directly on `shape_cast` and
   `overlap_shape` found no engine bug at all -- the workaround was carefully routing around the
   code path the bug lives in. Half an hour of running the engine's own solver found it. **A
   consumer who reimplements rather than adopts stops being able to find your bugs**, and the
   value of a port as a bug-finding exercise collapses at exactly the moment it decides to do
   things its own way.

   The upgrade also settled a question this report had left open. D-072 recorded the link between
   the probe failure and the bots' behaviour as a *correlation* and explicitly declined to call it
   a cause. One changed line in the engine moved every number in that table, which is the
   experiment that decides it. Worth noting as a method: when a correlation cannot be untangled
   locally, an upstream fix is a controlled trial, and waiting for one beats guessing.

   The finding it displaced -- `shape_cast` returning the minimum-penetration normal where a
   slide-move wants the plane it entered last (GAP-012) -- is still factual and is still in the
   register, but this port no longer depends on it (D-071) and `KinematicMover` approaches the
   corner case from the other end.

   **Phase 9 ran the same experiment larger, and it produced three more.** Moving the game onto the
   engine's fixed step made missiles CCD bodies that detonate on `PhysicsEvents.ContactBegin`
   (D-110), which is the first time this port had been on the contact path at all. Inside four
   releases it turned up a sphere-versus-`ConvexHullShape3D` contact dispatched across a centimetre
   of clear air, with the gap handed over as a positive penetration depth (BUG-14, fixed in 3.6.0);
   a `KinematicMover` regression that pinned a body against geometry with its velocity zeroed and
   `grounded === false`, costing 246 units per second off a strafe jump (BUG-15, fixed in 3.7.0);
   and a CCD stop against a hull's *corner* that raised no contact event at all where the same stop
   against a *face* raised one (BUG-16, fixed in 3.8.0). All three are minimal repros against a bare
   `EntityManager` with two bodies in it and no map data.

   The methodological point compounds rather than repeats. Each bug lived in a code path this port
   had spent five phases carefully not using, and each was found within days of starting to use it.
   The corollary for a maintainer is a ranking: the paths your consumers *adopt* are the ones that
   get tested, so an evaluation port that reimplements is worth much less to you than one that
   integrates, and the gap between those two numbers is the size of this item. D-111 records the
   other half -- how the workarounds were written so that the upgrades could take them back out
   again.


5. **Photometric lighting is the right design and has no guidance, and world scale is silently
   load-bearing.** `PointLight.intensity` is candela and falloff is inverse-square in scene units.
   The consequence is undocumented: content authored in any unit other than metres renders black,
   with no diagnostic. Diagnosing it cost about 90 minutes and was actively misleading — raising
   every light's intensity by 10,000× moved mean frame luminance from 14.7 to 25.7, which reads as
   "lights are disconnected", not "your distances are 32× too large" (GAP-005). It then cost a
   further ten minutes at the other end when a physically-plausible 60,000-lumen explosion whited
   out a corridor (GAP-011). A five-row table of reference values — candle, bulb, office ceiling,
   overcast, direct sun — in the lighting docs would have prevented both, and would also be the
   only place that tells a consumer world scale matters.

6. **Generated `.d.ts` files do not typecheck, and it is systematic rather than incidental.**
   664 errors across 152 declaration files on this project's own import surface with
   `skipLibCheck: false`. 533 of them are one mechanical fault — a JSDoc type referenced without
   a matching import in the emitted `.d.ts`, plus JSDoc pseudo-types (`int`, `Class`, bare `T`)
   emitted verbatim as TypeScript identifiers. The consequence is not cosmetic: consumers are
   forced into `skipLibCheck: true`, which is not scoped to one package and disables declaration
   checking for **every** other dependency they have. Two cases go further and reject working
   code: `LabelView` rejects a call its own implementation explicitly supports, and `Collider.shape`
   is typed such that no concrete shape is assignable to it (BUG-5, GAP-001, GAP-013).

7. **Baked lightmaps cannot be imported, only baked — and the workaround failed on two of six
   maps, unpredictably, until the *other* baked product turned out to be readable.** The vertex
   channel exists, the attribute is literally named "used for light map", and there is a whole
   `shade/renderer/lightmap/` subsystem — but it is a *baker*, and no material has a lightmap slot
   (GAP-006). Every level format that predates real-time GI ships baked lighting and none of it
   can come in. This port's answer was to reconstruct the lighting as dynamic lights, which worked
   well enough that it read as a success for five phases. Phase 6 measured it: illuminance at
   every spawn point and pickup on every shipped map, and `oa_dm5` — 107,414 triangles — had
   **zero** reconstructed lights, while `oa_dm7` left 70 of 79 player positions under 1 lux. The
   reconstruction read `q3map_surfacelight` and `q3map_sun`; where a map's lighting came from
   `light` entities, q3map2 has already deleted them (measured: zero across all six maps).

   Phase 7 fixed the cliff without any engine change: q3map2 bakes a *second* product, the
   lightgrid, it does survive compilation, and the pipeline now fits point lights to it — 39 on
   `oa_dm5` where there were none, and 0 of 37 player positions dark where all 36 measured were
   (D-078). **The gap itself is unchanged.** A lightgrid cell is 64×64×128 units, so what comes
   back is which room is lit, how brightly and what colour; the spatial detail that makes baked
   lighting worth having was in the lightmap and the lightmap still cannot be imported. Two things
   are worth taking from the episode. A workaround that fails *unpredictably* is worse than one
   that fails uniformly, because nothing tells you which content it will fail on. And the fix
   existed the whole time in a lump the port had already parsed the header of — the reason it took
   until phase 7 is that the entry said "no path exists" when what was true was "no path exists
   for the lightmap".

8. **Clustered lighting is as good as advertised, and this port is alive because of it.** 147
   dynamic point lights on a 198k-triangle level cost 7.28 ms of CPU per frame; light count did
   not register against geometry count. That matters more than a benchmark: with lightmaps
   unavailable and every `light` entity stripped at compile time, reconstructing the lighting as
   real dynamic lights was not a showcase choice — it was the only remaining route to a lit level,
   and there was no fallback plan. It worked with no tuning, no batching and no budget management.
   Ranked this high because a maintainer needs to know which properties are load-bearing before
   optimising near them.

9. **The physics engine runs headless, and that property is worth more than any single feature in
   the package.** `PhysicsSystem`, `shape_cast` and `overlap_shape` need no graphics device, no
   `Engine`, no entity manager and no DOM. That is what made a three-way differential harness
   against a WASM oracle possible, and it is why "a real match is playable" is a test — six bots
   for thirty simulated seconds against the shipping collision backend, in Node, in under a second
   — rather than an opinion. Most physics engines cannot be driven this way. Every one of the four
   player-reported bugs in this project's record was, in principle, catchable in CI because of it;
   that they were not is this port's failure and is item 13.

10. **A navmesh needs a surface and a Quake III map is a pile of interpenetrating solids — and the
   engine has more tooling for this than I first credited.** `NavigationMesh` is real and good:
   agent radius, height, step and climb angle in, exact any-angle geodesics out. My first
   conclusion — that nothing in the package could repair arbitrary geometry into something it
   would accept — was **wrong**, and the corrected entry keeps the mistake because it is the
   instructive part. `core/geom/3d/topology` is a full mesh-repair toolkit, and
   `bt_mesh_resolve_t_junctions` documents both this exact failure and the order to call things
   in. What was actually missing was upstream: I was feeding it *volumes*. Extracting the walkable
   *surface* first — using Q3's own `MIN_WALK_NORMAL` and `pointContents`, about forty lines —
   takes spawn-pair routability from 5% to 48% and yields a manifold mesh. The remaining gap is
   real but narrow: welding cannot union overlapping coplanar patches, so the surface stays ~100
   islands, and that needs a boolean union or Recast-style voxelisation, which the package does
   not have. The number worth remembering is the baseline: a waypoint graph built by *tracing*
   routes 100% of the same pairs, because a trace does not care how many surfaces the world is
   made of (GAP-016).

11. **Two features 3.3.0 shipped for applications cannot be turned on by one.** Added in phase 8
    and placed here because it is narrow — one consumer shape, two settings — and because it is
    the cheapest thing on this list to fix after item 1. `feature_ssr_enabled` and
    `indirect_lighting_mode` are properties of `Renderer`, which `GraphicsEngine3` constructs
    privately and never hands out. That refusal is deliberate, argued in one of the best docblocks
    in the package, and right. The cost is that 3.3.0 then added `VolumetricLightMap` — a
    *component*, in the ECS layer, whose whole purpose is to let an application carry a baked
    brick4 lightmap — and its own system's docblock has to say that uploading one is "necessary
    for Brick4 lighting and not sufficient for it", because the setting that makes the renderer
    read it is on the other side of that line. `brick4_bake_for_scene` takes a renderer as an
    argument and is unreachable for the same reason. Two forwarded properties in the shape
    `set_environment_map` already has would close it. This port cut its entire lighting phase here
    (GAP-024). **Closed since, in 3.14.3, by a public `renderer` getter on the facade** — a wider
    door than the two properties asked for, and the docblock says so in as many words. The cut
    phase is not restored here; the obstacle is.

12. **Nothing runnable ships, and no document says which systems you have to register.** The
    published package contains `samples/generation/**` and nothing else — no sample boots the
    engine, loads a model or draws a frame, and `exports` has no `./samples/*` entry so the folder
    cannot be imported even though it is shipped (GAP-002). `EngineHarness` turns out to be the
    real worked example; finding that took reading a directory listing. The higher-value missing
    page is narrower and would fit on one screen: **system → what it needs registered alongside it
    → what breaks silently if you forget.** That table is derivable from the existing constructors
    and would have prevented items 3a and part of 3b outright.

13. **Meshlet construction is synchronous and is 92% of level load time.** 1,246 ms of unbroken
    main-thread work for a 198k-triangle level, in an engine that has an asset streamer, a
    concurrent executor and a worker pool. A real level is several times that size (GAP-008).

14. **Two thirds of Q3's engine surface is netcode, bot AI and 1999 platform plumbing that meep
    correctly does not have — and the honest count of what the engine actually carried is smaller
    than this report used to claim.** Of 309 distinct `trap_*` syscalls, 227 belong to subsystems
    this port deletes outright. Of the rest: **31 map onto a meep facility the port actually
    calls**, 18 map onto one that exists and was never needed (no menus, so no fonts; no 2D HUD
    art, so no image drawing; four settings, so no cvar system), 4 are hybrids where meep does part
    of the job and ported Q3 code does the rest, 7 are ported outright, 22 are worked around, and
    none is left as a bare syscall-level gap.

    Those numbers replace `mapped 77 / ported 19 / workaround 9 / GAP 1 / not needed 203`, and
    every one of the old ones was wrong in the same direction for the same reason: a note is free
    to describe an *intended* design and reads exactly like one describing a shipped one. The
    matrix now requires every disposition claiming shipped code to cite `path::token` in this
    repository, and `--check` fails if the file or the token is gone. Section 2 lists what moved.

15. **Replacing something that maintained state as a side effect drops the bookkeeping, not the
    behaviour -- twice, and the second one was player-reported.** Swapping `PmoveSingle` for a
    meep-native mover took the movement across and left two `playerState_t` fields behind:
    `ps.groundEntityNum`, written with Q3's two sentinels inverted so that everything asking "am I
    on the ground" received the opposite of the truth; and `ps.viewangles`, never written at all,
    because `PM_UpdateViewAngles` is the first thing `PmoveSingle` does and the replacement did
    not do it. The second froze the camera, the aim and the direction of travel at once -- the
    player could not aim with the mouse, and holding forward always walked the same way through
    the world however you turned.

    Neither was caught, for the same reason both times: the tests drove the *solver* and read the
    solver's own state, and the bots read their own yaw rather than the player's, so bots aimed
    correctly while the player could not. The seam between solver and game had no test, and a seam
    is exactly where a replacement drops things.

    The fix in both cases was structural rather than a restored line -- move the responsibility
    into the bridge instead of leaving it split across callers, which is why the two callers had
    diverged and why one of them was wrong -- plus a parity suite comparing the two paths on the
    `playerState_t` **fields** rather than on behaviour, which is deliberately different now. That
    suite is only possible because the ported `bg_pmove` is still in the tree; retiring it
    entirely would have removed the only oracle for this class of bug. It compares the two paths
    against each other rather than against the C, so D-174 dropping bit-exactness does not reach
    it.
    Verified to catch it: removing the fix fails three of the five new tests. D-072, D-074.


16. **The measurement was good and the summary statistic was wrong, which is a lesson about
    verification rather than about meep.** The physics backend was signed off at 88% sweep
    agreement with a bit-exact control, and a player was frozen in an open corridor. The
    disagreements were rare and every single one of them was catastrophic rather than small —
    a distribution where the mean and the median tell you nothing useful. Meanwhile phases 4 and 5
    were signed off by *looking at the running application*, which produced two wrong fixes in a
    row from screenshots. Both criteria now run headlessly in Node (`test/presentation.test.ts`,
    `test/match.test.ts`), and writing them immediately found a defect nobody had noticed:
    `am_thornish`, the largest map in the build, has no `info_player_deathmatch` at all, so it had
    been running with zero bots and respawning the player at the world origin.

    The same review that produced this report found the sharper version of the lesson, and it is
    not about measurement at all: **a conclusion about one component was allowed to cover its
    neighbours, three times.** A stale docblock cost double-sided surfaces (GAP-007). A wrong
    reading of `NavigationMesh` cost two rounds of analysis before the corrected entry (GAP-016).
    Rejecting `FirstPersonPlayerController` cost the six hours in item 2, because the directory it
    lives in also contains the solver (GAP-021). Every one of those was a decision to stop reading,
    and none of them was flagged by any test, because they are failures to look rather than
    failures to check.

17. **Smaller things that each cost under an hour and would each cost the next person the same.**
    The camera uses the object convention (+Z forward), documented inside the docblock of a
    function consumers never call — a hand-built view quaternion assuming −Z points the camera
    exactly backwards, which in a closed level presents as *a dark scene* rather than a reversed
    one, and was diagnosed as a lighting problem first. Particle parameter names are string-typed
    and case-trapped (GAP-010), though the error message is excellent. `ShadeMaterial.draw_side`'s
    docblock describes a limitation that no longer exists, and cost this port double-sided
    surfaces for its entire duration because a careful reader believed it (BUG-6). The engine's
    own per-second FPS report goes to `console.warn`, which buried real warnings during the
    diagnosis of item 2.

18. **Three ways for a *correct-looking* application to be silently one frame, one step or one
    axis wrong — added in phase 10, and it would rank around 3 if the list were re-derived.**
    Grouped because they were found together, by a player describing three symptoms that all
    turned out to be the camera, and because they share a shape: every one of them typechecks,
    runs, produces a plausible picture, and is invisible to any test that reads a final value.

    - **`Camera.fov` is vertical and does not say so** (D-135). Every game field-of-view cvar the
      author had met is horizontal, so `cg_fov 90` went straight onto the component and the port
      drew 121.7 degrees across where Q3 draws 90 — everything at 60% of its proper size, for
      nine phases, on a project whose entire business is comparing pictures. It surfaced as a
      complaint about the *weapon model*, because the gun is the only object whose distance a
      player already knows. One line of JSDoc closes it.
    - **A body created after the physics step blends from one snapshot and freezes for a step**
      (GAP-036). `__interp_record` walks the awake set at the end of `PhysicsSystem.fixedUpdate`,
      and game code — which spawns projectiles — correctly runs after it. The log then holds one
      of the two ticks a blend needs, `InterpolationLog.interpolate` degrades gracefully to the
      newer one, and the result is a rocket that leaps a whole step out of the barrel and hangs
      there for another.
    - **The only lever on execution order is a score that can be zero exactly where it matters**
      (GAP-037). Declaring a component for `Write` weighs it at twice its *incoming* edge count,
      and a system that reads one component and writes another gives the written one an in-degree
      of zero from its own declaration. So "writers go before readers" quietly becomes a tie
      broken by registration order — and in this application it came out right anyway, because
      `PhysicsSystem`'s unrelated declaration happened to lend `Transform` the edge. A correct
      ordering resting on another system's access spec is not one anybody can maintain.

    What made the group findable at all was the fourth symptom in the same report: *projectiles
    move with jerks*. They did not. They were the only thing on screen that moved smoothly, and
    they were being watched through a camera that stepped at 60 Hz (D-132). A smooth object
    against a stepping world is the most legible judder there is, which is why the one part of
    the frame that was right is the part that got reported.

### What this port did not use, and why

Two meep subsystems were evaluated and not used, for opposite reasons, and a maintainer reading
the gap register should not mistake either for a complaint.

- **`FirstPersonPlayerController`**, for player movement. Its own `DESIGN.md` states its goals as
  "feel alive" and "be configurable"; Q3's movement is neither tuned nor configurable -- it is a
  fixed set of float operations players spent 25 years learning to exploit. This is a
  *positioning* finding, not a defect (GAP-009).
- **`NavigationMesh`**, for bots -- and this one I got wrong twice before getting it right.
  It is the better tool, it is reachable from a Q3 level with a surface-extraction pass the
  engine does not provide, and even then it routes 48% of spawn pairs where a trace-built
  waypoint graph routes 100%, because the extracted surface is still fragmented (GAP-016). The
  decision to ship the waypoint graph stands; the reasoning behind it is now measured rather than
  assumed, and `npm run navmesh-probe` reproduces every number in it.

The physics engine *is* used, for player movement, on the maintainer's instruction and against
an initial recommendation not to. That reversal is documented in D-029 and its results are in
section 5. The short version is that it works -- divergence from the C oracle is zero at the
median on all four input patterns across both measured maps, and the ported control reads
exactly zero in the same run -- and that getting there cost three findings, GAP-012, GAP-019
and GAP-020 — of which GAP-020 has since been withdrawn and GAP-019 substantially reduced, after
review established that the engine ships a kinematic character solver this port never opened
(GAP-021). It also did not let the ported collision code be deleted:
`PhysicsTrace` runs Q3's own per-brush test on the brushes meep finds, so the shipping
configuration is meep's broadphase and sweep in front of Q3's narrowphase rule. That is the
finding, not a footnote to it.

### State of the work

| phase | status | exit criterion, and how it is checked |
|---|---|---|
| 0 — setup | complete | `tsc --noEmit` clean; engine rendering |
| 1 — asset pipeline | complete | 6 maps, 76 props, 15 characters, 97 sound names; `npm run check` |
| 2 — collision and movement | complete | ported `cm_trace` measured against a WASM oracle — bit-exact until D-174, and since then exact on every discrete answer over 100,000 sweeps with `fraction` inside 1e-5; shipping backend is meep physics measured against it, median divergence now exactly zero (`npm run divergence`) |
| 3 — game simulation | complete | weapons, damage, items, movers, triggers, jump pads, teleporters; 27 unit tests against the OA gamecode's own numbers |
| 4 — presentation | complete | particles, decals, lights, HUD, characters, positional audio; `test/presentation.test.ts` (40 tests) and `test/first-person.test.ts` (30). Signed off twice on things that were not true, and both are now tests: the lighting reconstruction failed outright on 2 of 6 maps until the BSP lightgrid closed it (item 7, GAP-006, D-078), and **the decals had never once been drawn** — rejected on the GPU by an inverted projection axis, with every CPU-side observable reporting success (GAP-023, D-079). The crosshair and the first-person weapon did not exist at all until they were asked for (D-080) |
| 5 — bots | complete, with the cuts in D-055 | behaviour trees on a floor-sampled navigation graph; `test/match.test.ts` runs a 30-second six-bot match headlessly on the shipping backend |
| 6 — report | complete | this document, written continuously; matrix re-derived and exit criteria re-verified in that phase |
| 7 — after the report | ongoing, maintainer-directed | the browser build verified on every map and mode since the movement rewrite (D-077); the seam between the new solver and the game covered end to end, which found D-075; the lightgrid route that closes the phase-4 shortfall (D-078); the three things the player looks at and could not see — impact decals, a reticle, and the gun in their hands (D-079, D-080), and then the two reasons the gun shook once it was there (D-081) and the gait counter both of them should have been reading (D-082) |

**Phases 4 and 5 were re-verified in phase 6**, because both had originally been signed off by
looking at the running application and this project's record with that method is poor (item 13).
Both now have headless tests, both pass, and writing them found two things that were not known:
the lighting shortfall above — since fixed — and a defect where `am_thornish` — the largest map in the build and
the one every performance number is quoted from — had been running with zero bots, because it is a
Team Arena map with no `info_player_deathmatch` entity for the spawn filter to find.

What is *not* done is listed per phase in `DECISIONS.md` rather than summarised away: patch
collision in the *ported* trace (D-017 — the physics backend collides against curved surfaces
since D-125, `boxTrace` still does not), capsule traces (D-018), the weapon state machine
(D-022), mover crush and
shootable doors (D-041), smooth skin weights and character LOD (D-045), the bots' missing half —
no jumping to reach anything, no aim prediction, no bot-versus-bot target selection (D-055, now
asserted directly by a test so the claim cannot drift). The lightgrid importer that was on this
list is done (D-078); what remains of that gap is the lightmap itself, which is the part meep
cannot take.

The brief said a half-finished demo with an excellent report is a success and the reverse is a
failure. Effort went to the report throughout, and to phase 2, which is the one place the brief
called fidelity non-negotiable.

---

## 2. `trap_` coverage matrix

Q3's gameplay layer reaches the engine only through `trap_*` syscalls, so grepping them
yields a complete, mechanically-derived inventory of what a Q3 port demands from a host
engine. That makes it a decent proxy for "what does a 3D action game actually need".

Regenerate and verify completeness with:

```bash
node tools/trap-matrix.mjs --out REPORT.md
```

The generator fails if the gamecode uses a syscall that
`tools/trap-classification.json` does not classify, so the matrix cannot silently drift out
of date.

**This matrix was re-derived from scratch in phase 6, and it moved a lot.** The version that
stood through phases 1–5 said `mapped 77 / ported 19 / workaround 9 / GAP 1 / not needed 203`.
Every one of those numbers was wrong, in the same direction, for the same reason: a note is
free to describe an *intended* design, and reads exactly like one describing a shipped one.
That was caught first in phase 5, when four sound syscalls turned out to be mapped onto a
component the port had never constructed (D-066), and the rule adopted then — a `mapped` note
must name a call site, because a call site can be checked — is now enforced by the generator
rather than by good intentions. Every disposition that claims something was built cites
`path::token` in this repository, and `--check` fails if the file or the token is gone. The
`where it lives` column is those citations.

The corrections were not cosmetic. `trap_Trace` and `trap_CM_BoxTrace` were `ported`, written
before the physics swap and never revisited; they are now `hybrid`, because the shipping
backend is meep's broadphase and sweep with Q3's per-brush rule behind it and *both* halves are
load-bearing (GAP-019; GAP-020 has since been withdrawn). `trap_R_LightForPoint` was the matrix's only `GAP` and pointed
at a gap-register entry that does not exist; it is not a gap at all, and why is worth reading.
`trap_R_RegisterSkin` and `trap_R_RegisterShader` were `mapped` and are `workaround`s — both
are resolved offline, and runtime skin switching is a capability this port simply does not
have. Nine `trap_Cvar_*` entries claimed `engine/options`, which the port never imported.

**Reading the dispositions:**

- `mapped`, split into **exercised** and **not exercised**. The first means a meep facility
  does the job *and this port calls it*. The second means the facility exists, would plainly do
  the job, and nothing here needed it — no menus, so no fonts; no 2D HUD art, so no image
  drawing; four settings, so no cvar system. The split is the honest form of the claim: 31
  facilities carried this port, and another 18 were available and idle. Reporting them as one
  number of 49 would overstate what has actually been exercised, and reporting only the 31
  would understate what the engine has.
- `hybrid` — a meep facility does part of the job and ported Q3 code does the rest. All four
  are collision, and they are the most informative rows in the table.
- `ported` — reimplemented faithfully in TypeScript and *deliberately not* mapped onto meep.
  What is left here after the `hybrid` reclassification is clipmap *loading* and
  `pointContents`: contents flags are Q3 semantics that no rigid body has, which is why the
  clipmap is still loaded and still queried even on the physics backend.
- `workaround` — no direct facility, or one that did not fit; solved outside the engine, most
  often at asset-build time.
- `GAP` — no reasonable answer. Now empty: see section 3, which is where the real gaps live.
  A syscall-level gap register was always the wrong shape for them, because the expensive gaps
  are not "meep has no equivalent of call X" but "meep's equivalent answers a subtly different
  question".
- `not needed` — the subsystem is out of scope for this port (netcode, botlib/AAS, CD keys,
  cinematics, server browser, the console, capsule traces). Three quarters of the raw syscall
  count is this, which is worth knowing before anyone reads "309 syscalls" as "309 engine
  features".

<!-- BEGIN TRAP MATRIX -->

<!-- GENERATED BY tools/trap-matrix.mjs -- DO NOT EDIT BY HAND -->

Mechanically derived from the OpenArena gamecode at `.refs/oa-gamecode`. **309 distinct `trap_*` symbols** appear across `game/`, `cgame/`, `ui/` and `q3_ui/`. Occurrence counts include the prototype and the syscall-stub definition, so a syscall used once shows a count of 3.

| status | count | meaning |
|---|---:|---|
| `mapped`, exercised | 34 | a meep facility does the job, and this port calls it |
| `mapped`, not exercised | 18 | the facility exists and would do the job; this port never needed it |
| `hybrid` | 7 | a meep facility does part of the job and ported Q3 code does the rest |
| `ported` | 7 | reimplemented faithfully in TypeScript; deliberately *not* mapped onto meep |
| `workaround` | 21 | meep has no direct facility; solved outside the engine |
| `GAP` | 0 | no reasonable answer; see gap register |
| `not needed` | 222 | the whole subsystem is out of scope (netcode, botlib, CD keys, cinematics) |

| Q3 syscall | uses | modules | disposition | meep facility | where it lives | notes |
|---|---:|---|---|---|---|---|
| `trap_AAS_AlternativeRouteGoals` | 10 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_AreaInfo` | 5 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_AreaReachability` | 21 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_AreaTravelTimeToGoalArea` | 16 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_BBoxAreas` | 3 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_EnableRoutingArea` | 3 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_EntityInfo` | 3 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_FloatForBSPEpairKey` | 6 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_Initialized` | 10 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_IntForBSPEpairKey` | 3 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_NextBSPEntity` | 12 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_PointAreaNum` | 3 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_PointContents` | 8 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_PointReachabilityAreaIndex` | 4 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_PredictClientMovement` | 3 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_PredictRoute` | 3 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_PresenceTypeBoundingBox` | 5 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_Swimming` | 5 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_Time` | 3 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_TraceAreas` | 7 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_ValueForBSPEpairKey` | 16 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AAS_VectorForBSPEpairKey` | 4 | game | not needed | own trace-built waypoint graph | -- | AAS deleted wholesale, per the brief. Navigation is a floor-sampled waypoint graph built by tracing rather than meep NavigationMesh: reaching the navmesh needs a walkable-surface extraction the engine does not provide, and even with one it routes 48% of spawn pairs on oa_dm1 where the trace-built graph routes 100% (GAP-016). None of these individual AAS queries is answered by anything. _(classified by prefix `trap_AAS_`)_ |
| `trap_AddCommand` | 31 | cgame | not needed | - | -- | Q3's console is a command table plus a tokenizer, and everything from `give all` to `map oa_dm1` goes through it. Not shipped: no console, no commands, nothing to tokenize. |
| `trap_AdjustAreaPortalState` | 4 | game | not needed | - | -- | As above. |
| `trap_AreasConnected` | 2 | game | not needed | - | -- | Areaportal state only mattered for PVS-driven network scope. |
| `trap_Argc` | 34 | cgame, game, q3_ui, ui | not needed | - | -- | Q3's console is a command table plus a tokenizer, and everything from `give all` to `map oa_dm1` goes through it. Not shipped: no console, no commands, nothing to tokenize. |
| `trap_Args` | 7 | cgame, game | not needed | - | -- | Q3's console is a command table plus a tokenizer, and everything from `give all` to `map oa_dm1` goes through it. Not shipped: no console, no commands, nothing to tokenize. |
| `trap_Argv` | 51 | cgame, game, q3_ui, ui | not needed | - | -- | Q3's console is a command table plus a tokenizer, and everything from `give all` to `map oa_dm1` goes through it. Not shipped: no console, no commands, nothing to tokenize. |
| `trap_BotAddAvoidSpot` | 5 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotAllocChatState` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotAllocGoalState` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotAllocMoveState` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotAllocWeaponState` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotAllocateClient` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotAvoidGoalTime` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotChatLength` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotChooseBestFightWeapon` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotChooseLTGItem` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotChooseNBGItem` | 4 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotDumpAvoidGoals` | 4 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotDumpGoalStack` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotEmptyGoalStack` | 6 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotEnterChat` | 103 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotFindMatch` | 10 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotFreeCharacter` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotFreeChatState` | 4 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotFreeClient` | 5 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotFreeGoalState` | 6 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotFreeItemWeights` | 2 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotFreeMoveState` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotFreeWeaponState` | 5 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotGetChatMessage` | 4 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotGetLevelItemGoal` | 12 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotGetMapLocationGoal` | 2 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotGetNextCampSpotGoal` | 4 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotGetSecondGoal` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotGetServerCommand` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotGetSnapshotEntity` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotGetTopGoal` | 16 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotGetWeaponInfo` | 4 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotGoalName` | 24 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotInitLevelItems` | 2 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotInitMoveState` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotInitialChat` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotInterbreedGoalFuzzyLogic` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotItemGoalInVisButNotVisible` | 4 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotLibDefine` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotLibLoadMap` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotLibSetup` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotLibShutdown` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotLibStartFrame` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotLibTest` | 2 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotLibUpdateEntity` | 9 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotLibVarGet` | 2 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotLibVarSet` | 26 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotLoadCharacter` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotLoadChatFile` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotLoadItemWeights` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotLoadWeaponWeights` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotMatchVariable` | 60 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotMoveInDirection` | 10 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotMoveToGoal` | 9 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotMovementViewTarget` | 8 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotMutateGoalFuzzyLogic` | 4 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotNextConsoleMessage` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotNumConsoleMessages` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotNumInitialChats` | 32 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotPopGoal` | 6 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotPredictVisiblePosition` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotPushGoal` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotQueueConsoleMessage` | 6 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotReachabilityArea` | 2 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotRemoveConsoleMessage` | 7 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotRemoveFromAvoidGoals` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotReplaceSynonyms` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotReplyChat` | 4 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotResetAvoidGoals` | 6 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotResetAvoidReach` | 20 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotResetGoalState` | 4 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotResetLastAvoidReach` | 11 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotResetMoveState` | 4 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotResetWeaponState` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotSaveGoalFuzzyLogic` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotSetAvoidGoalTime` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotSetChatGender` | 8 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotSetChatName` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotTouchingGoal` | 18 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotUpdateEntityItems` | 3 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_BotUserCommand` | 4 | game | not needed | meep behaviour trees + blackboard | -- | botlib deleted; anti-goal in brief section 10. Bots run meep behaviour trees (SelectorBehavior / SequenceBehavior / ConditionBehavior) over a three-branch tree. _(classified by prefix `trap_Bot`)_ |
| `trap_CIN_DrawCinematic` | 7 | cgame, ui | not needed | - | -- | RoQ cinematic playback. Cut. _(classified by prefix `trap_CIN_`)_ |
| `trap_CIN_PlayCinematic` | 13 | cgame, ui | not needed | - | -- | RoQ cinematic playback. Cut. _(classified by prefix `trap_CIN_`)_ |
| `trap_CIN_RunCinematic` | 10 | cgame, ui | not needed | - | -- | RoQ cinematic playback. Cut. _(classified by prefix `trap_CIN_`)_ |
| `trap_CIN_SetExtents` | 7 | cgame, ui | not needed | - | -- | RoQ cinematic playback. Cut. _(classified by prefix `trap_CIN_`)_ |
| `trap_CIN_StopCinematic` | 14 | cgame, ui | not needed | - | -- | RoQ cinematic playback. Cut. _(classified by prefix `trap_CIN_`)_ |
| `trap_CL_UI_RankGetLeauges` | 1 | q3_ui | not needed | - | -- | As above. _(classified by prefix `trap_CL_UI_Rank`)_ |
| `trap_CL_UI_RankUserCreate` | 1 | q3_ui | not needed | - | -- | As above. _(classified by prefix `trap_CL_UI_Rank`)_ |
| `trap_CL_UI_RankUserLogin` | 1 | q3_ui | not needed | - | -- | As above. _(classified by prefix `trap_CL_UI_Rank`)_ |
| `trap_CL_UI_RankUserRequestLogout` | 1 | q3_ui | not needed | - | -- | As above. _(classified by prefix `trap_CL_UI_Rank`)_ |
| `trap_CM_BoxTrace` | 10 | cgame | hybrid | PhysicsSystem shape_cast + overlap_shape, in front of the ported CM_TraceThroughBrush | `src/client/PhysicsTrace.ts`<br>`src/q3/cm/trace.ts` | Same clipmap, client side; same hybrid as `trap_Trace`. |
| `trap_CM_CapsuleTrace` | 1 | cgame | not needed | - | -- | OpenArena traces the player as a bounding box -- `CM_BoxTrace` is called with `capsule = qfalse` everywhere in the movement path -- so the capsule branches are dead code for this port and were not ported. See D-018. |
| `trap_CM_InlineModel` | 5 | cgame | ported | - | `src/q3/cm/ClipMap.ts` | Submodel index into the clipmap; both `boxTrace` and `pointContents` take one. |
| `trap_CM_LerpTag` | 7 | q3_ui, ui | mapped | glTF node hierarchy + AnimationSystem3 clip player | `tools/convert-characters.ts` | Game-side spelling of the same call. |
| `trap_CM_LoadMap` | 3 | cgame | ported | - | `src/q3/cm/ClipMap.ts`<br>`src/q3/bsp/BspFile.ts` | cm_load.c ported: planes, nodes, leafs, brushes, brushsides, submodels. Read straight out of the BSP rather than from a converted format, so the runtime, the WASM oracle and the divergence harness all read the same bytes. Patch control meshes are loaded and decomposed into convex facets for the physics backend (D-125); `cm_patch.c`'s own grid walk is still *not* ported, so `boxTrace` passes through curves (D-017). |
| `trap_CM_MarkFragments` | 3 | cgame | not needed | DecalSystem3 (GPU decals) | -- | Q3 clips world triangles on the CPU to build mark polygons. Replaced by meep GPU decals per brief section 2. |
| `trap_CM_NumInlineModels` | 3 | cgame | ported | - | `src/q3/cm/ClipMap.ts` | As above. |
| `trap_CM_PointContents` | 5 | cgame | ported | - | `src/q3/cm/trace.ts` | Submodel form of the same call; `pointContents` takes the model index. |
| `trap_CM_TempBoxModel` | 3 | cgame | not needed | - | -- | Q3 wraps a bare AABB in a throwaway clip model so one trace path can handle it. The clipmap backend translates the sweep instead; the physics backend already has a body. |
| `trap_CM_TempCapsuleModel` | 1 | cgame | not needed | - | -- | OpenArena traces the player as a bounding box -- `CM_BoxTrace` is called with `capsule = qfalse` everywhere in the movement path -- so the capsule branches are dead code for this port and were not ported. See D-018. |
| `trap_CM_TransformedBoxTrace` | 3 | cgame | hybrid | kinematic RigidBody found by shape_cast; ported translation on the clipmap backend | `src/q3/cm/entityClip.ts`<br>`src/client/PhysicsWorld.ts` | Needed for moving brush models (doors, plats). On the physics backend the mover is a kinematic body and the world trace already finds it -- Q3's whole `SV_ClipMoveToEntities` loop collapses into the one query, which is the clearest single win of the swap. The clipmap backend keeps `entityClip.ts`, `SV_ClipMoveToEntities` reduced to translation, because every OA mover has zero angles. |
| `trap_CM_TransformedCapsuleTrace` | 1 | cgame | not needed | - | -- | OpenArena traces the player as a bounding box -- `CM_BoxTrace` is called with `capsule = qfalse` everywhere in the movement path -- so the capsule branches are dead code for this port and were not ported. See D-018. |
| `trap_CM_TransformedPointContents` | 3 | cgame | not needed | - | -- | Only reached for contents inside a *rotating* brush model. Every mover in the OA maps this port ships has zero angles, so the transform degenerates and the untransformed call answers it. |
| `trap_Characteristic_BFloat` | 50 | game | not needed | behaviour-tree blackboard | -- | Bot personality files not ported. _(classified by prefix `trap_Characteristic_`)_ |
| `trap_Characteristic_BInteger` | 2 | game | not needed | behaviour-tree blackboard | -- | Bot personality files not ported. _(classified by prefix `trap_Characteristic_`)_ |
| `trap_Characteristic_Float` | 2 | game | not needed | behaviour-tree blackboard | -- | Bot personality files not ported. _(classified by prefix `trap_Characteristic_`)_ |
| `trap_Characteristic_Integer` | 2 | game | not needed | behaviour-tree blackboard | -- | Bot personality files not ported. _(classified by prefix `trap_Characteristic_`)_ |
| `trap_Characteristic_String` | 8 | game | not needed | behaviour-tree blackboard | -- | Bot personality files not ported. _(classified by prefix `trap_Characteristic_`)_ |
| `trap_Cmd_ExecuteText` | 146 | cgame, q3_ui, ui | not needed | - | -- | Q3's console is a command table plus a tokenizer, and everything from `give all` to `map oa_dm1` goes through it. Not shipped: no console, no commands, nothing to tokenize. |
| `trap_Cvar_Create` | 3 | q3_ui, ui | workaround | URL query parameters | `src/app/main.ts` | Q3's entire settings surface, and by call count its most-used syscall family. meep has `engine/options` with reactive values and it was not used: this port has four knobs -- map, collision backend, fly camera, static targets -- and they are URL query parameters, which are shareable, survive a reload and cost nothing. A port that kept Q3's ~400 cvars would need the real thing. |
| `trap_Cvar_InfoStringBuffer` | 3 | q3_ui, ui | not needed | - | -- | Serialises cvars into the network userinfo string. |
| `trap_Cvar_Register` | 46 | cgame, game, q3_ui, ui | workaround | URL query parameters | `src/app/main.ts` | Q3's entire settings surface, and by call count its most-used syscall family. meep has `engine/options` with reactive values and it was not used: this port has four knobs -- map, collision backend, fly camera, static targets -- and they are URL query parameters, which are shareable, survive a reload and cost nothing. A port that kept Q3's ~400 cvars would need the real thing. |
| `trap_Cvar_Reset` | 8 | q3_ui, ui | workaround | URL query parameters | `src/app/main.ts` | Q3's entire settings surface, and by call count its most-used syscall family. meep has `engine/options` with reactive values and it was not used: this port has four knobs -- map, collision backend, fly camera, static targets -- and they are URL query parameters, which are shareable, survive a reload and cost nothing. A port that kept Q3's ~400 cvars would need the real thing. |
| `trap_Cvar_Set` | 357 | cgame, game, q3_ui, ui | workaround | URL query parameters | `src/app/main.ts` | Q3's entire settings surface, and by call count its most-used syscall family. meep has `engine/options` with reactive values and it was not used: this port has four knobs -- map, collision backend, fly camera, static targets -- and they are URL query parameters, which are shareable, survive a reload and cost nothing. A port that kept Q3's ~400 cvars would need the real thing. |
| `trap_Cvar_SetValue` | 256 | q3_ui, ui | workaround | URL query parameters | `src/app/main.ts` | Q3's entire settings surface, and by call count its most-used syscall family. meep has `engine/options` with reactive values and it was not used: this port has four knobs -- map, collision backend, fly camera, static targets -- and they are URL query parameters, which are shareable, survive a reload and cost nothing. A port that kept Q3's ~400 cvars would need the real thing. |
| `trap_Cvar_Update` | 33 | cgame, game, q3_ui, ui | workaround | URL query parameters | `src/app/main.ts` | Q3's entire settings surface, and by call count its most-used syscall family. meep has `engine/options` with reactive values and it was not used: this port has four knobs -- map, collision backend, fly camera, static targets -- and they are URL query parameters, which are shareable, survive a reload and cost nothing. A port that kept Q3's ~400 cvars would need the real thing. |
| `trap_Cvar_VariableIntegerValue` | 27 | game | workaround | URL query parameters | `src/app/main.ts` | Q3's entire settings surface, and by call count its most-used syscall family. meep has `engine/options` with reactive values and it was not used: this port has four knobs -- map, collision backend, fly camera, static targets -- and they are URL query parameters, which are shareable, survive a reload and cost nothing. A port that kept Q3's ~400 cvars would need the real thing. |
| `trap_Cvar_VariableStringBuffer` | 107 | cgame, game, q3_ui, ui | workaround | URL query parameters | `src/app/main.ts` | Q3's entire settings surface, and by call count its most-used syscall family. meep has `engine/options` with reactive values and it was not used: this port has four knobs -- map, collision backend, fly camera, static targets -- and they are URL query parameters, which are shareable, survive a reload and cost nothing. A port that kept Q3's ~400 cvars would need the real thing. |
| `trap_Cvar_VariableValue` | 219 | game, q3_ui, ui | workaround | URL query parameters | `src/app/main.ts` | Q3's entire settings surface, and by call count its most-used syscall family. meep has `engine/options` with reactive values and it was not used: this port has four knobs -- map, collision backend, fly camera, static targets -- and they are URL query parameters, which are shareable, survive a reload and cost nothing. A port that kept Q3's ~400 cvars would need the real thing. |
| `trap_DebugPolygonCreate` | 3 | game | mapped | DebugDrawSystem3 | *not exercised.* AAS is deleted, and the navigation graph was debugged with headless tools (`tools/navmesh-probe.ts`, `tools/trace-compare.ts`) rather than on screen -- a deliberate choice recorded in section 7, not an oversight. | Q3 uses it to visualise AAS areas. |
| `trap_DebugPolygonDelete` | 2 | game | mapped | DebugDrawSystem3 | *not exercised.* As above. | As above. |
| `trap_DropClient` | 12 | game | mapped | NetworkSession.drop_peer, beside the host's own slot bookkeeping | `src/server/Host.ts`<br>`src/server/Host.ts`<br>`src/server/wsHost.ts` | Two halves, because the engine owns one and the game owns the other. `session.drop_peer` tears down the peer, its channel and its action log; `Host.release` frees the slot, clears the name, hands ownership of the entity back to the host and lets `publishPresence` tell the other clients the slot is empty -- which it did not, until step 8 found that a leaver's character stood where they logged off for ever (D-185). There is no *kick*: this is the disconnect path, called from `WsHost` on `close` and `error`, and v1 has no operator to invoke it deliberately. |
| `trap_EA_Action` | 12 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_Attack` | 8 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_Command` | 12 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_Crouch` | 4 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_DelayedJump` | 2 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_EndRegular` | 2 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_Gesture` | 5 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_GetInput` | 3 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_Jump` | 2 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_Move` | 2 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_MoveBack` | 2 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_MoveDown` | 2 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_MoveForward` | 2 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_MoveLeft` | 2 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_MoveRight` | 2 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_MoveUp` | 2 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_ResetInput` | 3 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_Respawn` | 4 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_Say` | 4 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_SayTeam` | 7 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_SelectWeapon` | 5 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_Talk` | 4 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_Use` | 14 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EA_View` | 4 | game | not needed | bot writes usercmd_t directly | -- | Elementary Action layer is a botlib IPC shim; an in-process bot just fills a usercmd_t. _(classified by prefix `trap_EA_`)_ |
| `trap_EntitiesInBox` | 9 | game | hybrid | PhysicsSystem.overlap for damage; own AABB list for triggers and items | `src/client/DamageQueries.ts`<br>`src/game/Movers.ts`<br>`src/game/Items.ts` | Q3's areagrid, and the port now answers it two ways because its callers are two different problems. `G_RadiusDamage` asks which *clients* are in a blast, and clients have had bodies since phase 9, so that goes through `PhysicsSystem.overlap` with a sphere -- the row was `workaround` until there was anything damageable in the broadphase to find. Trigger and item touch still test AABBs directly: those entities have no bodies, giving each of the 31 items on `oa_dm1` one to be found by would cost more than the loop it replaced. `test/damage-queries.test.ts` runs both paths over the same blasts and requires the same people to be hurt. |
| `trap_EntityContact` | 3 | game | workaround | own AABB test | `src/game/Movers.ts` | Q3 tests a bounding box against an entity's *brushes*. The port tests the trigger's AABB, which is exact for the axis-aligned trigger brushes OA ships and would be wrong for a rotated or non-convex one. |
| `trap_EntityContactCapsule` | 1 | game | not needed | - | -- | OpenArena traces the player as a bounding box -- `CM_BoxTrace` is called with `capsule = qfalse` everywhere in the movement path -- so the capsule branches are dead code for this port and were not ported. See D-018. |
| `trap_Error` | 24 | cgame, game, q3_ui, ui | mapped | throw + a failure screen | `src/app/main.ts` | Q3's fatal error drops to the console with a message. Here it throws, and the top-level catch replaces the document with the stack -- because a WebGPU application that fails during boot otherwise shows a black canvas and nothing else. |
| `trap_FS_FCloseFile` | 69 | cgame, game, q3_ui, ui | not needed | GC | -- |  |
| `trap_FS_FOpenFile` | 56 | cgame, game, q3_ui, ui | mapped | AssetManager (async) | `src/app/main.ts`<br>`src/client/map/loadModels.ts` | Q3's filesystem is synchronous and returns a length; meep's assets are promises. Nothing in the gameplay code survives that change unaltered, which is why every load in this port is hoisted to startup and awaited together rather than pulled on demand. |
| `trap_FS_GetFileList` | 25 | game, q3_ui, ui | workaround | build-time manifest | `tools/convert-sounds.ts`<br>`src/client/Audio.ts` | There is no directory listing in a browser, and Q3 uses one to discover sounds, models and map lists. The asset pipeline emits a JSON manifest per asset kind, and the runtime treats a name the manifest does not have as a reportable miss rather than as silence -- which is how the two missing Q3-original music tracks are known about. |
| `trap_FS_Read` | 39 | cgame, game, q3_ui, ui | mapped | ArrayBufferLoader | *not exercised.* The port fetches BSP, glTF and audio by URL and hands whole `ArrayBuffer`s to its own readers. `AssetManager` is used for the formats meep itself parses -- glTF, images, sound -- and nothing else needed a loader. | Q3 reads its own formats out of pk3s at runtime. |
| `trap_FS_Seek` | 7 | cgame, game, q3_ui, ui | workaround | DataView offset | `src/q3/bsp/BspFile.ts` | Q3's file handles are streams. A browser has the whole buffer, so seeking is an offset into a `DataView` -- simpler, and the reason the BSP reader is 450 lines rather than a streaming parser. |
| `trap_FS_Write` | 54 | cgame, game, q3_ui, ui | not needed | - | -- | Demo recording, config writing and stat dumps. All cut: no netcode to record, no cvars to persist, no stats beyond the HUD. |
| `trap_GeneticParentsAndChildSelection` | 3 | game | not needed | - | -- | botlib fuzzy-logic genetic algorithm. |
| `trap_GetCDKey` | 5 | q3_ui, ui | not needed | - | -- |  |
| `trap_GetClientState` | 12 | q3_ui, ui | not needed | - | -- | Connection state machine. |
| `trap_GetClipboardData` | 4 | q3_ui, ui | mapped | core/clipboard | *not exercised.* Only Q3's console and chat entry paste; neither is ported. |  |
| `trap_GetConfigString` | 32 | q3_ui, ui | not needed | - | -- | Configstrings are a replication cache. With no replication the port reads the same worldspawn and entity keys directly -- `CS_MUSIC`, for instance, is `MapSound` reading the `music` key off worldspawn. |
| `trap_GetConfigstring` | 24 | game | not needed | - | -- | Configstrings are a replication cache. With no replication the port reads the same worldspawn and entity keys directly -- `CS_MUSIC`, for instance, is `MapSound` reading the `music` key off worldspawn. |
| `trap_GetCurrentCmdNumber` | 5 | cgame | not needed | - | -- |  |
| `trap_GetCurrentSnapshotNumber` | 3 | cgame | mapped | NetworkSession.current_frame | `src/client/net/NetClient.ts`<br>`src/server/wsHost.ts` | The frame number, which meep keeps on the session and hands out on every signal. Q3 needed the call because the snapshot ring was the client's only clock; here the frame is the clock, it is the key the prediction ring is indexed by, and it is what a joining client aligns to out of the hello. |
| `trap_GetEntityToken` | 7 | cgame, game | ported | - | `src/q3/bsp/Entities.ts` | Walks the BSP entity lump string. Ported as part of the BSP reader; the same parse feeds item spawning, movers, speakers and the navigation graph. |
| `trap_GetGameState` | 4 | cgame | not needed | - | -- |  |
| `trap_GetGlconfig` | 8 | cgame, q3_ui, ui | mapped | graphics device info | *not exercised.* The camera derives its own aspect and the HUD is laid out by CSS, so nothing asks. | Only used for screen dimensions and aspect. |
| `trap_GetServerCommand` | 3 | cgame | hybrid | SimAction event stream; NetworkPeer.send_reliable_command unused | `src/net/actions.ts`<br>`src/net/actions.ts`<br>`src/client/net/NetClient.ts` | Q3's reliable server-to-client command stream carried two different things and they are split here. Gameplay events -- a shot, an impact, a pickup -- are `SimAction`s with no affected components (`EffectEvent`, `HitEvent`, `PickupEvent`), so they ride the same ordered, redundant action stream as input and need no separate channel; GAP-043 is what happened when that stream lost them. Text commands (`print`, `cp`, `chat`, `scores`) are not shipped at all, because there is no console and no chat in v1. meep does offer a reliable side channel, `NetworkPeer.send_reliable_command`, and this port uses none of it -- it is not ordered, it caps around 1189 bytes with no fragmentation at that layer, and everything v1 needs is already in the action stream (D-173). |
| `trap_GetServerinfo` | 7 | game | not needed | - | -- | Userinfo is a string marshalled across a client/server boundary. Single process, no boundary, no string: the player's name, model and rate are ordinary fields. |
| `trap_GetSnapshot` | 4 | cgame | mapped | Replicator + AUTH_STATE, through NetworkSession | `src/net/registerProtocol.ts`<br>`src/client/net/NetClient.ts`<br>`src/app/netSystems.ts` | Q3's client pulls a snapshot per server frame and interpolates between the last two. meep pushes instead: `Replicator` sends every replicated component that changed, `AUTH_STATE` carries the owned entity's authoritative bytes once a tick, and `InterpolationLog` behind `AdaptiveRenderDelay` is what the render pass samples -- so there is no snapshot object to ask for and no `snap.ps` to read. The port's equivalent of `snap.entities` is the replicated pool (`NetPlayerState`, `NetMissile`, `NetItem`), which is a fixed set of slots rather than a per-frame list, and the difference is deliberate: a pool needs no spawn/despawn messages and no entity-number recycling. |
| `trap_GetUserCmd` | 7 | cgame | mapped | engine/input devices plus own usercmd_t builder | `src/client/PlayerController.ts` | cgame-side spelling of the same call. |
| `trap_GetUsercmd` | 4 | game | mapped | engine/input devices plus own usercmd_t builder | `src/client/PlayerController.ts`<br>`src/client/PlayerController.ts` | Q3's `usercmd_t` is kept exactly -- 16-bit angles, byte moves, button bits -- because pmove reads it. What meep supplies is the layer beneath: `keyboard.keys.<name>.is_down` is a live switch with no held-key bookkeeping, and `pointer.on.move` hands over the pointer-lock delta already extracted as its third argument. |
| `trap_GetUserinfo` | 21 | game | not needed | - | -- | Userinfo is a string marshalled across a client/server boundary. Single process, no boundary, no string: the player's name, model and rate are ordinary fields. |
| `trap_InPVS` | 13 | game | not needed | renderer culling | -- | PVS gated sound/event delivery per client. Single process, one player. |
| `trap_InPVSIgnorePortals` | 2 | game | not needed | - | -- | As above. |
| `trap_Key_ClearStates` | 11 | q3_ui, ui | mapped | engine/input context stack + own binding table | *not exercised.* Nothing swallows input, so nothing has to clear it. |  |
| `trap_Key_GetBindingBuf` | 6 | cgame, q3_ui, ui | mapped | engine/input context stack + own binding table | *not exercised.* Bindings are fixed WASD; no rebinding UI shipped. | Q3 bindings live in the engine; here they are game data. |
| `trap_Key_GetCatcher` | 17 | cgame, q3_ui, ui | mapped | engine/input context stack + own binding table | *not exercised.* No menus, so nothing competes for the keyboard. |  |
| `trap_Key_GetKey` | 3 | cgame | mapped | engine/input context stack + own binding table | *not exercised.* No binding UI. |  |
| `trap_Key_GetOverstrikeMode` | 12 | cgame, q3_ui, ui | not needed | DOM text input | -- | Console and chat text editing. |
| `trap_Key_IsDown` | 10 | cgame, q3_ui, ui | mapped | KeyboardDevice key state | `src/client/PlayerController.ts` | `keyboard.keys.<name>.is_down` is a live switch polled once a frame, which is exactly the shape Q3's input wants and is nicer than the DOM's event pair. |
| `trap_Key_KeynumToStringBuf` | 7 | cgame, q3_ui, ui | mapped | engine/input context stack + own binding table | *not exercised.* Bindings are fixed WASD; no rebinding UI shipped. |  |
| `trap_Key_SetBinding` | 11 | cgame, q3_ui, ui | mapped | engine/input context stack + own binding table | *not exercised.* Bindings are fixed WASD; no rebinding UI shipped. |  |
| `trap_Key_SetCatcher` | 32 | cgame, q3_ui, ui | mapped | engine/input context stack + own binding table | *not exercised.* No menus, so nothing competes for the keyboard. |  |
| `trap_Key_SetOverstrikeMode` | 6 | cgame, q3_ui, ui | not needed | DOM text input | -- |  |
| `trap_LAN_AddServer` | 5 | ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_ClearPing` | 5 | q3_ui, ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_CompareServers` | 4 | ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_GetPing` | 4 | q3_ui, ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_GetPingInfo` | 4 | q3_ui, ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_GetPingQueueCount` | 5 | q3_ui, ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_GetServerAddressString` | 9 | q3_ui, ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_GetServerCount` | 11 | q3_ui, ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_GetServerInfo` | 12 | q3_ui, ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_GetServerPing` | 3 | ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_LoadCachedServers` | 3 | ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_MarkServerVisible` | 10 | ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_RemoveServer` | 4 | ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_ResetPings` | 4 | ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_SaveCachedServers` | 3 | ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_ServerIsVisible` | 3 | ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_ServerStatus` | 7 | q3_ui, ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LAN_UpdateVisiblePings` | 3 | ui | not needed | - | -- | Server browser. Single process, no netcode. _(classified by prefix `trap_LAN_`)_ |
| `trap_LinkEntity` | 59 | game | mapped | ECS entity build + index residency | `src/client/ItemsView.ts`<br>`src/client/PhysicsWorld.ts` | Server-side spatial linking becomes ECS residency: building an entity with a `Transform` and a drawable or a body is what puts it into the relevant index, and nothing has to be told twice. |
| `trap_LocateGameData` | 4 | game | not needed | ECS dataset | -- | Shared-memory handshake between QVM and engine. Gone with the QVM. |
| `trap_MemoryRemaining` | 11 | cgame, q3_ui, ui | not needed | - | -- | QVM heap accounting. |
| `trap_Milliseconds` | 18 | cgame, game, q3_ui, ui | mapped | engine ticker + performance.now | `src/app/main.ts`<br>`src/game/PlayerSlot.ts`<br>`src/net/protocol.ts` | Q3's clock, used both for timing and as `usercmd_t.serverTime`. The ticker supplies the delta; `performance.now` supplies the instrumentation. The command time is now `StepClock.timeMs`, handed to `PlayerSlot.step` by whoever owns the clock -- an accumulator in single-player, `frameMsec` summed over the frame number on a networked peer, so that a replayed frame gets the millisecond it got the first time. |
| `trap_PC_AddGlobalDefine` | 3 | cgame, ui | workaround | offline tokenizer in the asset pipeline | `tools/pipeline/shader-script.ts` | Q3's C-preprocessor-flavoured token parser, used for `.menu` files, bot characters and `.shader`-adjacent data. The menus are not ported and botlib is deleted, so what is left is the `.shader` set, parsed offline by the asset pipeline's own tokenizer: 104 scripts, 2,226 entries, 1,960 unique names, 250 cross-file name collisions and 36 parse warnings, every one of them a line that puts a directive on a brace and loses it. |
| `trap_PC_FreeSource` | 7 | cgame, game, ui | workaround | offline tokenizer in the asset pipeline | `tools/pipeline/shader-script.ts` | Q3's C-preprocessor-flavoured token parser, used for `.menu` files, bot characters and `.shader`-adjacent data. The menus are not ported and botlib is deleted, so what is left is the `.shader` set, parsed offline by the asset pipeline's own tokenizer: 104 scripts, 2,226 entries, 1,960 unique names, 250 cross-file name collisions and 36 parse warnings, every one of them a line that puts a directive on a brace and loses it. |
| `trap_PC_LoadSource` | 9 | cgame, game, ui | workaround | offline tokenizer in the asset pipeline | `tools/pipeline/shader-script.ts` | Q3's C-preprocessor-flavoured token parser, used for `.menu` files, bot characters and `.shader`-adjacent data. The menus are not ported and botlib is deleted, so what is left is the `.shader` set, parsed offline by the asset pipeline's own tokenizer: 104 scripts, 2,226 entries, 1,960 unique names, 250 cross-file name collisions and 36 parse warnings, every one of them a line that puts a directive on a brace and loses it. |
| `trap_PC_ReadToken` | 32 | cgame, game, ui | workaround | offline tokenizer in the asset pipeline | `tools/pipeline/shader-script.ts` | Q3's C-preprocessor-flavoured token parser, used for `.menu` files, bot characters and `.shader`-adjacent data. The menus are not ported and botlib is deleted, so what is left is the `.shader` set, parsed offline by the asset pipeline's own tokenizer: 104 scripts, 2,226 entries, 1,960 unique names, 250 cross-file name collisions and 36 parse warnings, every one of them a line that puts a directive on a brace and loses it. |
| `trap_PC_SourceFileAndLine` | 5 | cgame, game, ui | workaround | offline tokenizer in the asset pipeline | `tools/pipeline/shader-script.ts` | Q3's C-preprocessor-flavoured token parser, used for `.menu` files, bot characters and `.shader`-adjacent data. The menus are not ported and botlib is deleted, so what is left is the `.shader` set, parsed offline by the asset pipeline's own tokenizer: 104 scripts, 2,226 entries, 1,960 unique names, 250 cross-file name collisions and 36 parse warnings, every one of them a line that puts a directive on a brace and loses it. |
| `trap_PointContents` | 12 | game | ported | - | `src/q3/cm/trace.ts`<br>`src/game/PmoveHost.ts` | Brush contents lookup, and the one collision call the physics swap did not touch. Contents are Q3 semantics -- lava, slime, water, playerclip, trigger, and the exact bitmask pmove tests -- and a rigid body has no concept of them, so the clipmap is still loaded and still queried on the physics backend. That is why `PhysicsTrace` takes a `ClipMap`. |
| `trap_Print` | 46 | cgame, q3_ui, ui | mapped | console | *not exercised.* The port logs with `console.log` directly. Worth noting the traffic in the other direction: meep's own per-second FPS report goes to `console.warn`, which is section 5's complaint. | Diagnostics. |
| `trap_Printf` | 16 | game | mapped | console | *not exercised.* As `trap_Print`. | As above. |
| `trap_R_AddAdditiveLightToScene` | 1 | cgame | mapped | Light | `src/client/Effects.ts` | The additive-vs-normal dlight distinction is a fixed-function artefact with no PBR analogue; folded into intensity. |
| `trap_R_AddLightToScene` | 40 | cgame, q3_ui, ui | mapped | Light + LightSystem3 (clustered) | `src/client/Effects.ts`<br>`src/client/map/loadMap.ts` | Q3 dlights were a fixed pool of 32 and had to be budgeted. Clustered lighting removes the cap, which this port depends on twice over: once for effects, and once because the level's static lighting had to be reconstructed as dynamic lights (GAP-006). |
| `trap_R_AddPolyToScene` | 15 | cgame, q3_ui, ui | workaround | GPU decals and particles instead of triangle soup | `src/client/Effects.ts`<br>`src/client/Effects.ts` | Immediate-mode triangle soup: bullet marks, blood, sprites, rail ribbons. Marks and blood become `Decal`s, the rest become particles. meep has a `Trail3D` that would do a rail ribbon and it was not needed -- a rocket trail is smoke, not a ribbon. No path in this port rebuilds a `Geometry` per frame. |
| `trap_R_AddPolysToScene` | 2 | cgame | workaround | as above | `src/client/Effects.ts` | As above. |
| `trap_R_AddRefEntityToScene` | 121 | cgame, q3_ui, ui | mapped | ShadedGeometry / SGMesh entities | `src/client/map/loadMap.ts`<br>`src/client/Characters.ts`<br>`src/client/ViewWeapon.ts` | Q3's immediate-mode scene list becomes retained ECS entities, which is the biggest structural change on the client side: nothing is re-submitted per frame, and an item that stops existing is an entity that stops existing. The view weapon is the case where that costs something -- Q3 re-submits it every frame with `RF_DEPTHHACK` and `RF_FIRST_PERSON`, and a retained entity has neither, so the gun clips into walls and is only kept out of the shadow pass (D-080). |
| `trap_R_ClearScene` | 17 | cgame, q3_ui, ui | not needed | retained scene | -- | Immediate-mode artifact. |
| `trap_R_DrawStretchPic` | 48 | cgame, q3_ui, ui | mapped | meep UI views | `src/client/Hud.ts`<br>`src/client/Hud.ts` | The entire Q3 HUD and menu draw model is this one call, and it becomes retained `View`s that update when their model changes. Both halves are used: text through `LabelView`, and the crosshair -- `CG_DrawCrosshair`'s single `trap_R_DrawStretchPic` -- as a masked element sized and tinted per frame (D-080). |
| `trap_R_GetViewPosition` | 3 | cgame | mapped | camera Transform | `src/app/main.ts`<br>`src/client/PlayerController.ts` | The camera entity's `Transform` is the view position, and the sound listener rides it. |
| `trap_R_LFX_ParticleEffect` | 24 | cgame | mapped | ParticleEmitterSystem3 / Particular | `src/client/Effects.ts` | OA's LFX particle extension, replaced outright per brief section 2. |
| `trap_R_LerpTag` | 6 | cgame | mapped | glTF node hierarchy + AnimationSystem3 clip player | `tools/convert-characters.ts`<br>`src/client/Characters.ts` | MD3 tags become animated nodes in the converted glTF: `tag_torso` is a node the legs clips drive, and the torso skin hangs off it. The lerp is the clip player, and the three-part model survives as a node hierarchy rather than as three models composed per frame (D-043). |
| `trap_R_LightForPoint` | 3 | cgame | mapped | clustered lighting, directly | `src/client/map/loadMap.ts`<br>`src/app/main.ts` | **Corrected during the phase 6 audit**: this was filed as a gap and is not one. Q3 needs `R_LightForPoint` because its models sit *outside* the lighting solution -- the world is lightmapped, so a moving model has to sample a separate lightgrid to be lit at all. meep has one lighting solution and characters, items and level geometry are all in it, so the call has no counterpart because the problem it solves does not exist. The gap it used to point at (GAP-006, baked lightmaps cannot be imported) is real and belongs to `trap_R_LoadWorldMap`. |
| `trap_R_LoadWorldMap` | 3 | cgame | mapped | offline BSP to scene bundle, then a runtime load | `src/client/map/loadMap.ts`<br>`tools/convert-map.ts` | One `ShadedGeometry` entity per material group and one `Light` per reconstructed light source. The lossy part is not the geometry, it is the lighting: q3map2 strips every `light` entity from a compiled BSP and meep cannot import the baked lightmap (GAP-006), so the lighting is reconstructed from the surface-light shaders and the entity lump. |
| `trap_R_ModelBounds` | 11 | cgame, ui | mapped | AABB3 from the scene bundle | *not exercised.* Item placement drops each pickup with a real trace instead, and there are no model previews because there are no menus. | Q3 uses it to size the item bob and the 2D model previews in the menus. |
| `trap_R_RegisterFont` | 10 | cgame, ui | mapped | engine/asset/loaders/font + UI text | *not exercised.* meep's `View` hierarchy renders as DOM, so HUD text is styled with CSS and the engine's font loader is never reached. A HUD that had to live inside the 3D scene would have needed it. | Q3 fonts are pre-rendered glyph atlases. |
| `trap_R_RegisterModel` | 124 | cgame, q3_ui, ui | mapped | AssetManager + GLTFSceneBundleAssetLoader | `src/app/main.ts`<br>`src/client/map/loadModels.ts` | Two paths, because two kinds of model. Characters go through `GLTFSceneBundleAssetLoader` and `load_model_scene_bundle`, after MD3 vertex-morph frames are decomposed into a skeleton offline (D-042) -- meep has no morph-target path. Item and weapon models skip the loader entirely: they are static, so the pipeline emits one packed vertex buffer for all 82 of them and the runtime builds `ShadedGeometry` from slices of it, which is one fetch instead of 82. Six of the 82 are the weapons' hands models, which carry no geometry and are converted for the `tag_weapon` that places a first-person weapon (D-080). |
| `trap_R_RegisterShader` | 117 | cgame | workaround | offline .shader to PBR conversion, then StandardShadeMaterial | `tools/pipeline/shader-to-pbr.ts`<br>`src/client/map/bundle.ts` | Per brief section 2, and lossy by design: 1,588 `tcMod`, 925 non-benign `rgbGen`, 786 `tcGen`, 410 `alphaGen`, 376 `deformVertexes` and 90 `animMap` directives are dropped across the OA shader set. Counted rather than estimated -- see section 5. What is *not* dropped is the blend equation: it decides the transparency mode and what each image's alpha channel means (D-083). |
| `trap_R_RegisterShaderNoMip` | 464 | cgame, q3_ui, ui | mapped | meep UI image view | *not exercised.* The HUD does draw Q3's own 2D art -- `gfx/2d/crosshair[a-j]` and the `iconw_*` weapon icons -- but as a CSS mask and a `background-image` on the DOM element a `View` already owns, so nothing registers a shader and no image view is constructed. The facility is bypassed rather than unwanted. | 464 call sites, almost all 2D HUD and menu icons. |
| `trap_R_RegisterSkin` | 22 | cgame, q3_ui, ui | workaround | offline .skin resolution into glTF materials | `tools/convert-characters.ts` | Q3's `.skin` maps a surface name to a shader and is chosen at runtime. There is no runtime material table here: `convert-characters.ts` reads the `.skin` file, resolves each surface to a converted PBR material and bakes it into the glTF. Switching skins at runtime is therefore not possible in this port -- a real capability lost, rather than a translation. |
| `trap_R_RemapShader` | 7 | cgame, ui | not needed | swap material reference | -- | Used for team colours and teleport effects; a material swap. |
| `trap_R_RenderScene` | 16 | cgame, q3_ui, ui | mapped | Engine graphics loop | `src/app/main.ts` | The harness owns the loop; the game is a tick handler on it. |
| `trap_R_SetColor` | 183 | cgame, q3_ui, ui | mapped | UI element tint | *not exercised.* No engine call corresponds: a meep UI element is a DOM node and its colour is CSS. Q3's own colouring rule is reproduced in one place -- `CG_GetColorForHealth` behind the crosshair's image mask, in `src/client/crosshair.ts` (D-080) -- and it reaches the element as a style write rather than through the engine. | 183 call sites, all 2D. |
| `trap_R_inPVS` | 1 | cgame | not needed | - | -- | As above. |
| `trap_RankActive` | 1 | game | not needed | - | -- | Q3 online rankings service, dead since 2002. _(classified by prefix `trap_Rank`)_ |
| `trap_RankBegin` | 1 | game | not needed | - | -- | Q3 online rankings service, dead since 2002. _(classified by prefix `trap_Rank`)_ |
| `trap_RankCheckInit` | 1 | game | not needed | - | -- | Q3 online rankings service, dead since 2002. _(classified by prefix `trap_Rank`)_ |
| `trap_RankPoll` | 1 | game | not needed | - | -- | Q3 online rankings service, dead since 2002. _(classified by prefix `trap_Rank`)_ |
| `trap_RankReportInt` | 139 | game | not needed | - | -- | Q3 online rankings service, dead since 2002. _(classified by prefix `trap_Rank`)_ |
| `trap_RankReportStr` | 5 | game | not needed | - | -- | Q3 online rankings service, dead since 2002. _(classified by prefix `trap_Rank`)_ |
| `trap_RankUserReset` | 1 | game | not needed | - | -- | Q3 online rankings service, dead since 2002. _(classified by prefix `trap_Rank`)_ |
| `trap_RankUserStatus` | 3 | game | not needed | - | -- | Q3 online rankings service, dead since 2002. _(classified by prefix `trap_Rank`)_ |
| `trap_RealTime` | 16 | cgame, game, ui | not needed | - | -- | Wall-clock date, for the scoreboard timestamp and demo filenames. Neither is ported. |
| `trap_RemoveCommand` | 1 | cgame | not needed | - | -- | Q3's console is a command table plus a tokenizer, and everything from `give all` to `map oa_dm1` goes through it. Not shipped: no console, no commands, nothing to tokenize. |
| `trap_S_AddLoopingSound` | 9 | cgame | mapped | AudioEmitter, looping 3D | `src/client/Audio.ts`<br>`src/client/ItemsView.ts` | Q3 rebuilds the loop set every frame and keeps the nearest; a looping 3D emitter is registered with AudioEmitterSystem's LiveEmitterSet, which promotes the nearest in range up to LOOP_BUDGET and leaves the rest dormant. Live at: CG_Missile's per-weapon fly sound on rockets, plasma and BFG shots; CG_Item's hover on a weapon lying in the map; CG_AddPlayerWeapon's firingSound/readySound on bots. Not CG_PlayerPowerups' flight loop (no powerup state) and not the gauntlet's firingSound (needs its own firing flag, not a fire-rate cooldown) -- see D-066. |
| `trap_S_AddRealLoopingSound` | 3 | cgame | mapped | AudioEmitter, looping 3D | `src/client/MapSound.ts` | The ET_SPEAKER variant, meaning not merged with other copies of the same sound. Map ambience: MapSound starts one emitter per target_speaker carrying the looped-on spawnflag, named by the entity's own noise key. 22 on oa_dm5, 10 on oa_dm4, 3 on aggressor. |
| `trap_S_ClearLoopingSounds` | 5 | cgame | not needed | retained emitters | -- | Immediate-mode artifact: Q3 clears the set each frame because the set is rebuilt each frame. An emitter persists until something stops it. |
| `trap_S_RegisterSound` | 218 | cgame, q3_ui, ui | mapped | SoundAssetLoader + SampleAudioClip | `src/client/Audio.ts`<br>`src/client/Audio.ts` | One `EventDescription` per Q3 sound name, built once at load. `AudioEmitterSystem` registers the sound asset loader itself, so the consumer does not have to know one exists. |
| `trap_S_Respatialize` | 3 | cgame | mapped | SoundListener on the camera entity | `src/app/main.ts` | AudioEmitterSystem forwards the listener pose from the component each frame. |
| `trap_S_StartBackgroundTrack` | 8 | cgame, ui | mapped | AudioEmitter, looping 2D on the music bus | `src/client/Audio.ts`<br>`src/client/MapSound.ts` | worldspawn's music key, which SP_worldspawn copies into CS_MUSIC and CG_StartMusic hands over as an intro and a loop token. No map this port ships names a second token. oa_dm1 and oa_dm5 ask for Q3-original tracks OA does not ship, so they get none and the manifest says so. |
| `trap_S_StartLocalSound` | 71 | cgame, q3_ui, ui | mapped | AudioEmitter, finite 2D | `src/client/Audio.ts` | Pickups and feedback tones, played dry -- the same emitter with is3D false, which is what makes it dry. |
| `trap_S_StartSound` | 77 | cgame | mapped | AudioEmitter, finite 3D | `src/client/Audio.ts` | Positional one-shot: AudioBank.play builds an emitter entity at the point and removes it on the instance's onEnded. AudioEmitterSystem routes a finite 3D event down its direct path, so this reaches the same sopra playEvent a direct call would, one link later. |
| `trap_S_StopBackgroundTrack` | 6 | cgame, ui | mapped | remove the music emitter | `src/client/Audio.ts` | AudioBank.stopMusic, and implicitly whenever a second track replaces the first. |
| `trap_S_StopLoopingSound` | 3 | cgame | mapped | remove the emitter entity | `src/client/Audio.ts` | SoundLoop.stop. Unlinking is what stops the sound, so the removal is the stop. Called when a missile detonates, when a weapon is picked up, and when a bot switches or dies. |
| `trap_S_UpdateEntityPosition` | 4 | cgame | mapped | Transform on the emitter entity | `src/client/Audio.ts` | SoundLoop.move writes the Transform the emitter was registered with. The spatial index subscribes to that vector's onChanged, so a rocket's fly sound follows the rocket and refits its BVH leaf only when it actually moves. |
| `trap_Send` | 1 | game | not needed | - | -- | OA-specific raw send. |
| `trap_SendClientCommand` | 19 | cgame | hybrid | UserCmdAction on the action stream | `src/net/actions.ts`<br>`src/game/PlayerSlot.ts`<br>`src/client/PlayerController.ts` | Q3 sent both a `usercmd_t` stream and out-of-band client commands (`say`, `team`, `weapon N`) down this call. The movement half is `UserCmdAction`, executed on the host at the frame it is tagged with and predicted on the client at the same one. The out-of-band half is mostly gone: there is no chat and no team, and the one command that mattered for gameplay -- selecting a weapon -- rides `usercmd_t.weapon` instead, which is where Q3's own `PM_Weapon` reads it and is the only way the host can hear about a change (D-182). Nothing in this port sends a text command. |
| `trap_SendConsoleCommand` | 57 | cgame, game | not needed | - | -- | Q3's console is a command table plus a tokenizer, and everything from `give all` to `map oa_dm1` goes through it. Not shipped: no console, no commands, nothing to tokenize. **The plan expected this one to become `mapped` at step 9 and it does not**: the networked build gained a host that takes `--map`, `--bots` and `--fraglimit` on argv (`tools/host.ts`), which is where a dedicated server's configuration lives now, but that is a process argument rather than a command a running game sends itself. Nothing in the port issues a console command, so citing `tools/host.ts` here would be evidence for a claim the code does not make. |
| `trap_SendServerCommand` | 169 | game | not needed | direct call / meep Signal | -- | 169 call sites collapse to direct calls; the ones that matter carry HUD, scoreboard and print payloads. |
| `trap_SetBrushModel` | 13 | game | hybrid | kinematic RigidBody per submodel brush | `src/game/Movers.ts`<br>`src/client/PhysicsWorld.ts`<br>`src/q3/cm/entityClip.ts` | Binds an entity to BSP submodel *N. On the physics backend each of the submodel's brushes becomes a `KinematicVelocity` body whose `Transform` the mover simulation writes, and the broadphase refits without being asked. On the clipmap backend the same submodel is an offset passed to `clipToEntities`. |
| `trap_SetCDKey` | 5 | q3_ui, ui | not needed | - | -- |  |
| `trap_SetConfigstring` | 53 | game | not needed | - | -- | Configstrings are a replication cache. With no replication the port reads the same worldspawn and entity keys directly -- `CS_MUSIC`, for instance, is `MapSound` reading the `music` key off worldspawn. |
| `trap_SetPbClStatus` | 4 | q3_ui, ui | not needed | - | -- | PunkBuster. |
| `trap_SetUserCmdValue` | 3 | cgame | mapped | own usercmd_t builder | `src/client/PlayerController.ts` | Weapon selection, which in Q3 rides on the usercmd rather than being a command of its own. |
| `trap_SetUserinfo` | 9 | game | not needed | - | -- | Userinfo is a string marshalled across a client/server boundary. Single process, no boundary, no string: the player's name, model and rate are ordinary fields. |
| `trap_SnapVector` | 6 | cgame, game | ported | - | `src/q3/pmove/pmove.ts` | Q3 rounds velocity to 1/8 unit per frame, and the ported `PmoveSingle` still does. Where that runs is the thing to read carefully: since D-071 the shipping motor is `MeepMove` on `KinematicMover`, which does not snap, and `pmove.ts` is the reference path behind `?trace=clipmap` and the divergence harness. So this preserves the arithmetic the oracle is measured against -- and, since D-174, is the reason a float64 `bg_pmove` stays as close to the C as it does, because a velocity truncated to whole units cannot carry a one-ULP disagreement into the next frame -- not the shipping game's strafe-jump speed, which since D-110 runs on the engine's 60 Hz step rather than Q3's 125 Hz `sv_fps` anyway. |
| `trap_StringContains` | 2 | game | not needed | String.includes | -- | botlib string helper. |
| `trap_Trace` | 29 | game | hybrid | PhysicsSystem shape_cast + overlap_shape, in front of the ported CM_TraceThroughBrush | `src/client/PhysicsTrace.ts`<br>`src/q3/cm/trace.ts`<br>`src/game/PmoveHost.ts` | The shipping backend is meep physics (D-029), and it does not replace the ported code -- it fronts it. `shape_cast` finds the nearest body and `overlap_shape` finds its neighbours; whether those brushes block the sweep, at what fraction, against which plane, and whether the start was solid are all decided by the ported `traceBrushList`, because the meep query cannot express Q3's per-brush interval rule (GAP-019). The standoff is not an engine gap -- meep's own KinematicMover carries one as a `skin` option, which GAP-020 asserted otherwise and is withdrawn for; see GAP-021. `?trace=clipmap` swaps in the pure ported path, which is measured against the C oracle and is what the physics path is measured against. |
| `trap_TraceCapsule` | 1 | game | not needed | - | -- | OpenArena traces the player as a bounding box -- `CM_BoxTrace` is called with `capsule = qfalse` everywhere in the movement path -- so the capsule branches are dead code for this port and were not ported. See D-018. |
| `trap_UnifyWhiteSpaces` | 4 | game | not needed | - | -- | botlib chat helper. |
| `trap_UnlinkEntity` | 17 | game | mapped | ECS entity removal | `src/client/Effects.ts`<br>`src/client/Audio.ts` | Removal is the unlink -- for the renderer, the physics broadphase and the audio emitter set alike -- which is why an expired decal, a finished one-shot and a detonated rocket are all retired the same way, one frame late, out of the owning system's update. |
| `trap_UpdateScreen` | 11 | cgame, q3_ui, ui | not needed | - | -- | Synchronous repaint during long loads; meep streams assets instead. |
| `trap_VerifyCDKey` | 5 | q3_ui, ui | not needed | - | -- |  |
| `trap_argc` | 1 | game | not needed | - | -- | Q3's console is a command table plus a tokenizer, and everything from `give all` to `map oa_dm1` goes through it. Not shipped: no console, no commands, nothing to tokenize. |
| `trap_argv` | 1 | game | not needed | - | -- | Q3's console is a command table plus a tokenizer, and everything from `give all` to `map oa_dm1` goes through it. Not shipped: no console, no commands, nothing to tokenize. |
| `trap_getCameraInfo` | 2 | cgame | not needed | - | -- |  |
| `trap_loadCamera` | 3 | cgame | not needed | - | -- | Q3 .camera scripted-camera playback; unused in deathmatch. |
| `trap_startCamera` | 3 | cgame | not needed | - | -- |  |

<!-- END TRAP MATRIX -->

---

## 3. Gap register

Twenty-two entries, two withdrawn. Severities were normalised in phase 6 onto the brief's own
vocabulary — three had drifted onto an ad-hoc `high`/`medium`/`low` scale, which makes a register
unsortable and this document is meant to become a backlog — and then two of them were reduced
again after review. Both reductions are visible below rather than edited away.

**Re-checked against `@woosh/meep-engine@3.14.3`.** The register was written against 3.0.2–3.3.0
and the engine has shipped eleven minor versions since, so every entry was re-run against the
installed package. What changed is marked at the heading and in a `Status` bullet on the entry;
everything not marked was verified still open at 3.14.3. Nothing is deleted — an entry that closed
keeps its text, because the cost it records was paid whether or not the cause survives.

| entry | status at 3.14.3 |
|---|---|
| **GAP-024** | **closed.** `GraphicsEngine` now has a public `renderer` getter. |
| **GAP-007** | already withdrawn; the stale docblock it was left complaining about is **now fixed**. |
| **GAP-014** | **partly closed.** `PhysicsSystem`'s docblock now carries the NOTE and the `@see`. |
| **GAP-027** | **partly closed.** Its second half falls to the same getter as GAP-024. |
| everything else | open, and verified open rather than assumed. |

| severity | entries | what it means here |
|---|---|---|
| **blocker** | GAP-014, GAP-017 | the port could not ship with this unaddressed. Both are silent: the application builds, runs, reports success at every diagnostic, and does not work. |
| **major** | GAP-001, GAP-002, GAP-003, GAP-004, GAP-005, GAP-006, GAP-008, GAP-012, GAP-015, GAP-016 | cost real time, or would cost any consumer real time on adoption. |
| **minor** | GAP-009, GAP-013, GAP-019, GAP-021, GAP-022, GAP-023 | a workaround exists and is cheap; the cost is confidence rather than hours. GAP-009 and GAP-021 are positioning and discoverability findings rather than defects, and GAP-019 is a Q3-fidelity constraint. GAP-022 is minor *here* and major for the solver's own positioning: this port had a parallel mover simulation to read the platform delta from, and a consumer with ordinary animated kinematic platforms would have nothing. |
| **papercut** | GAP-010, GAP-011 | noticed, worked around in minutes, recorded so the pattern is visible. |
| **withdrawn** | GAP-007, GAP-020 | was a gap, is not. Both entries keep the mistake, because how a wrong conclusion was reached is usually the part a maintainer can act on. |
| *(not the engine's)* | GAP-018 | mine: Quake III winds its triangles clockwise and nothing complained. Kept because the silence is the finding. |

**On the two reductions.** GAP-019 and GAP-020 were filed as blockers, in a group described as
something *every* consumer building a character controller would hit. That was overreach, and
GAP-021 sets out why: meep ships `KinematicMover`, a kinematic character solver with the standoff
GAP-020 said was missing and the depenetration step GAP-019 said could not be expressed. A
consumer building a character controller should use it. This port could not, because `move()`
*is* the slide loop and the brief makes `PM_SlideMove` fidelity non-negotiable — which is a
constraint this port chose, not a defect in the engine. Both entries are kept in full: a report
that quietly downgraded its two loudest findings would be less useful than one that shows the
argument.

The two remaining blockers are section 1's item 3. Read together they are one finding: **meep
fails loudly and specifically when it fails at all** (section 7 says so with examples) **and has
no story whatsoever for the case where a plausible call quietly does nothing.**

### GAP-001: Published `.d.ts` files do not typecheck on their own

- **Needed:** consume meep from TypeScript in `strict` mode with library checking on, so that
  breakage in the engine's own types is visible rather than silently absorbed.
- **meep offers:** a `.d.ts` next to every `.js` (5949 declaration files for 5953 sources —
  coverage is essentially total, which is genuinely good). But they are generated from JSDoc
  without the imports the JSDoc names depend on, so a number of type names resolve to nothing.
  Reachable from a *two-import* program (`EngineHarness`, `Vector3`), `tsc --skipLibCheck false`
  reports 23 errors across 7 declaration files:

  | missing name | occurrences | files |
  |---|---:|---|
  | `BinaryBuffer` | 8 | `core/collection/list/List.d.ts`, `core/color/Color.d.ts` |
  | `int` | 3 | `core/collection/list/List.d.ts`, `core/geom/3d/aabb/AABB3.d.ts` |
  | `Signal` | 3 | `core/events/signal/SignalBinding.d.ts` |
  | `THREE` (namespace) | 2 | `core/geom/3d/aabb/AABB3.d.ts` |
  | `Plane` | 2 | `core/geom/3d/aabb/AABB3.d.ts` |
  | `Frustum` | 1 | `core/geom/3d/aabb/AABB3.d.ts` |
  | `BVH` | 1 | `core/bvh2/bvh3/BvhClient.d.ts` |
  | `AABB3` | 1 | `core/bvh2/bvh3/BVH.d.ts` |
  | `K_1`, `V_1` | 2 | `core/collection/map/ObservedMap.d.ts` |

  Three distinct causes, worth separating because the fixes differ:
  - **Missing imports** (`BinaryBuffer`, `Signal`, `BVH`, `AABB3`, `Plane`, `Frustum`): the
    JSDoc names a type that the emitter did not import. `BVH.d.ts` and `BvhClient.d.ts`
    reference *each other's* main export and neither imports it.
  - **A type that does not exist** (`int`): `@param {int}` is a documentation convention, not
    a TypeScript type. It reaches the declarations verbatim.
  - **A dependency that is no longer there** (`THREE`): `AABB3.d.ts` still refers to the
    `THREE` namespace, but `three` is not a dependency, peer dependency, or optional peer
    dependency of the package. The engine has clearly moved to its own `shade` renderer;
    these are leftovers.
- **Workaround:** `skipLibCheck: true` in `tsconfig.json`. Cost: about 20 minutes to
  diagnose. The real cost is ongoing and invisible — that flag is global, so it also stops
  TypeScript checking every other `.d.ts` in the project.
- **Severity:** major. Not a blocker (the flag exists), but it silently downgrades type
  safety project-wide, and the brief explicitly asked for type quality to be treated as a
  first-class finding rather than papered over.
- **Suggested fix:** run `tsc --noEmit --skipLibCheck false` over the generated declarations
  as a publish gate. Individually: emit the missing imports; replace `{int}` with `{number}`
  throughout the JSDoc (or declare `type int = number` in a shipped ambient file); delete the
  `THREE` references from `AABB3`, or re-add `three` as an optional peer dependency if those
  methods are still meant to work.
- **Evidence:** `tsconfig.json`, and the reproduction is `npx tsc --noEmit --skipLibCheck false`
  against a file whose only imports are `EngineHarness.js` and `Vector3.js`. Recorded at
  phase 0.

### GAP-002: The published `samples/` folder contains no runnable engine sample

- **Needed:** a worked example of booting the engine and drawing something, to calibrate
  against before writing the port's own bootstrap.
- **meep offers:** `samples/` ships in the package (it is in `files`), and contains
  `samples/generation/**` only — procedural generation fixtures: grid configs, noise filters,
  tag matchers, two themes. Nothing that constructs an `Engine`, nothing that renders.
  Compounding it, `package.json`'s `exports` map has no `./samples/*` entry, so the folder
  cannot be imported from a consuming project even though it is shipped — it is reachable
  only by reading it off disk in `node_modules`.
- **Workaround:** `src/engine/EngineHarness.js` turned out to be the de-facto sample —
  `EngineHarness.bootstrap()` plus `buildBasics()` is a complete working setup, and the
  docblocks in it are better than most engines' tutorials. Finding it took reading the
  directory listing of `src/engine/` and guessing from the filename. Cost: ~25 minutes of
  reading source to establish what the intended entry point is.
- **Severity:** major, for adoption rather than for this port. The information is all
  present in the source; the issue is that nothing points at it.
- **Suggested fix:** either ship a handful of runnable samples (boot, load a glTF, light it,
  a particle emitter, a UI panel) and add `"./samples/*": "./samples/*"` to `exports`, or drop
  `samples` from `files` and say in the README that `EngineHarness` is the worked example.
  The current state promises samples and delivers generation fixtures.
- **Evidence:** `node_modules/@woosh/meep-engine/samples/`, `package.json` `exports`.
  Recorded at phase 0.

### GAP-003: `EngineHarness` hard-imports `stats.js`, which is an *optional* peer dependency

- **Needed:** boot the engine.
- **meep offers:** `EngineHarness.js` — the module that is in practice the entry point, given
  GAP-002 — opens with an unconditional top-level `import Stats from "stats.js"`. Meanwhile
  `package.json` declares `stats.js` under `peerDependenciesMeta` as `{ "optional": true }`.
  Those two facts contradict each other: the import is not inside `addFpsCounter()`, it is at
  module scope, so *evaluating* `EngineHarness` requires the optional dependency whether or
  not you ever ask for an FPS counter.

  Second-order problem: `stats.js` publishes a UMD bundle. Under Vite, excluding
  `@woosh/meep-engine` from dependency pre-bundling (which you must, at ~6000 modules) also
  stops Vite's scanner walking into meep to discover meep's *own* CommonJS dependencies. The
  result is a module-evaluation failure:

  ```
  SyntaxError: The requested module '/node_modules/stats.js/build/stats.min.js?v=8ad220e0'
  does not provide an export named 'default'
  ```

  Nothing in that message mentions meep, `EngineHarness`, or an FPS counter. The page renders
  nothing, the console shows one `SyntaxError` about a package the application never
  referenced, and the engine never evaluates.
- **Workaround:** `optimizeDeps.include: ['stats.js', 'dat.gui', 'pako', 'opentype.js']` in
  `vite.config.ts` — four lines, about 45 minutes to find, most of it spent assuming the
  problem was my configuration rather than a transitive import. Diagnosis only came from
  `await import()`-ing the harness by hand in the devtools console, because the failure
  produced no stack trace pointing into meep.
- **Severity:** major. Every new consumer using Vite — the obvious bundler for an ESM-only,
  deep-import package — hits this on their first run, before they have any working mental
  model of the engine to debug it with.
- **Suggested fix:** cheapest is to make the import match the declaration —
  `const { default: Stats } = await import('stats.js')` inside `addFpsCounter()`, so the
  optional dependency is only needed by the optional feature. Failing that, promote `stats.js`
  to a required peer dependency and say so. Separately, documenting the required
  `optimizeDeps` stanza would turn this from a 45-minute dead end into a copy-paste.
- **Evidence:** `vite.config.ts` `optimizeDeps.include`;
  `node_modules/@woosh/meep-engine/src/engine/EngineHarness.js:1`;
  `node_modules/@woosh/meep-engine/package.json` `peerDependenciesMeta`. Recorded at phase 0.

### GAP-004: Worker bundles are loaded from a hardcoded web-root path

- **Needed:** meep's two workers to start — the threaded image decoder in particular, since
  phase 1 decodes several thousand Q3 textures and doing that on the main thread will stall
  the load.
- **meep offers:** both workers are assembled as blob scripts that `importScripts()` a bare
  filename resolved against the *document* origin:

  - `ThreadedImageDecoder` → `'bundle-worker-image-decoder.js'`
  - `makeTerrainWorkerProxy` → `'bundle-worker-terrain.js'`

  Those files ship in `@woosh/meep-engine/build/`, which is not the web root of any
  application. Out of the box, both fail:

  ```
  Worker error: Uncaught NetworkError: Failed to execute 'importScripts' on
  'WorkerGlobalScope': The script at 'http://localhost:5177/bundle-worker-terrain.js'
  failed to load.
  ```

  The two failures are not equally graceful. `ImageRGBADataLoader` accepts a `worker_path`
  and wraps the decoder in `CodecWithFallback(threaded, native)`, so image decoding silently
  drops to the main thread — correct output, no error surfaced to the caller, and the reason
  your loads are slow is invisible. `Terrain.js` calls `makeTerrainWorkerProxy()` with **no
  argument at all**, so the terrain path is not configurable and produces two uncaught promise
  rejections per engine start.
- **Workaround:** a 30-line Vite plugin serving both bundles out of `node_modules` at the
  paths meep expects. Not a `public/` copy: `public/` is inside the repository and meep must
  never enter a committed artefact, so copying engine bundles there would breach the licensing
  constraint this port is under. About 40 minutes including the two follow-on problems below.
- **Severity:** major. It is silent for image decoding (a performance cliff with no signal)
  and unfixable-from-outside for terrain.
- **Suggested fix:** resolve the worker URL relative to the module rather than the document —
  `new URL('../../build/bundle-worker-terrain.js', import.meta.url)` is understood by every
  modern bundler and needs no configuration from the consumer. If the blob+`importScripts`
  construction has to stay, at minimum thread `worker_path` through `Terrain` the way
  `ImageRGBADataLoader` already threads it, and let the image-decoder fallback emit a warning
  instead of failing silently.
- **Evidence:** `vite.config.ts` `meepWorkerBundles()`;
  `src/engine/asset/loaders/image/codec/ThreadedImageDecoder.js:13`;
  `src/engine/ecs/terrain/ecs/makeTerrainWorkerProxy.js:9`;
  `src/engine/ecs/terrain/ecs/Terrain.js:99`. Recorded at phase 0.

Two smaller problems fell out of fixing GAP-004, both worth a line of their own:

- **`exports` has no `./package.json` entry.** The standard way to locate a package root from
  tooling is `require.resolve('pkg/package.json')`. Against meep that throws
  `ERR_PACKAGE_PATH_NOT_EXPORTED`, which took a Vite config crash to discover. Adding
  `"./package.json": "./package.json"` to the `exports` map costs nothing and is close to
  universal practice.
- **Cross-origin isolation is not accounted for.** A blob worker inherits the page's COEP. If
  the page sets `Cross-Origin-Embedder-Policy: require-corp` — which you want for WebGPU and
  which meep's own worker usage pushes you toward — then `importScripts` of a same-origin
  script is *still* blocked unless that response carries
  `Cross-Origin-Resource-Policy`. Serving the bundles without that header reproduces the exact
  same `NetworkError` as not serving them at all, which cost another 15 minutes of chasing a
  problem I had already fixed.

### GAP-005: Physically-based light units make world scale load-bearing, and nothing says so

- **Needed:** light a converted Q3 level.
- **meep offers:** `PointLight.intensity` is **candela** and `intensity_lumens` is **lumens**,
  with the isotropic conversion `cd = lm / 4π` — genuinely good, and the docblock on
  `PointLight` states it plainly. The consequence is not stated anywhere: because falloff is
  inverse-square *in scene units*, the unit a scene is authored in is now part of its lighting
  setup.

  Q3 authored in its own units, where a ceiling light sits about 300 units above the floor and
  a room is 512 units across. Loading that geometry 1:1 gives a scene that renders essentially
  black. The failure is silent and it does not look like a units problem — it looks like
  materials, or a missing light system registration, or a broken emissive path.

  What made it expensive is that the diagnosis is *counter-intuitive under test*: I raised
  every light's intensity by 100×, then 1000×, then 10000×, and mean frame luminance went
  14.7 → 15.7 → 17.1 → 25.7. A brightness knob that barely responds to a four-order-of-magnitude
  change reads as "lights are not connected", not as "your distances are 32× too large". I went
  looking for a broken link in `LightSystem3` before I thought to read `PointLight`'s units.
- **Workaround:** the asset pipeline now scales all geometry by exactly 1/32 on the way out
  (`WORLD_SCALE` in `tools/convert-map.ts`) and emits light power in lumens, and the runtime
  does the lm → cd conversion. The simulation stays in Q3 units so `bg_pmove` is untouched —
  see D-011. About 90 minutes end to end, of which roughly 60 was diagnosis and 30 was the fix.
- **Severity:** major. Not a defect — the physical units are the right design — but the first
  contact any non-metric content has with the engine is a black screen and no diagnostic.
- **Suggested fix:** a development-mode assertion is enough. The engine already ships ~5000 of
  them: at scene setup, if the camera frustum or scene bounds span more than a few hundred
  units while total scene luminous flux is low, warn that the scene may not be authored in
  metres. Failing that, one paragraph in the lighting docs saying "meep lights are photometric;
  author your scene in metres" would have saved the hour.
- **Evidence:** `tools/convert-map.ts` `WORLD_SCALE`, `src/client/map/loadMap.ts` lm→cd
  conversion, DECISIONS.md D-011. Recorded at phase 1.

### GAP-006: Baked lightmaps cannot be imported, only baked

- **Needed:** Q3 ships every level's lighting as pre-baked 128×128 RGB lightmap pages inside
  the BSP, with per-vertex lightmap UVs already in page space. That is the *entire* static
  lighting of a Q3 map, and reproducing it exactly is the cheapest possible route to a
  correct-looking level.
- **meep offers:** the pieces look like they line up and do not.
  `STANDARD_VERTEX_ATTRIBUTE_STRUCT` has a `uv1` channel, `StandardAttributes` documents
  `TextureCoordinates1` as *"Used for light map"*, and there is a whole
  `shade/renderer/lightmap/` subsystem with an atlas packer, UV rescaling and overlap checks.
  But that subsystem is a **baker**: `GPULightMap` exposes `bake_start` / `bake_update` /
  `bake_end` / `bake`, stores its result as YCoCg plus spherical harmonics, and generates its
  own atlas UVs via `chunk_lightmap_geometry_uv_to_atlas`. There is no path that accepts a
  texture plus a UV set you already have. `StandardShadeMaterial` has albedo, normal, ORM and
  emissive slots — no lightmap slot.
- **Workaround:** none for the lightmaps themselves; they are dropped. Static lighting is
  instead *reconstructed* as real dynamic lights, from the shader set (D-012) and from the
  BSP's lightgrid (D-078),
  which is arguably the better demo but is a different picture from Q3's. `uv1` is still
  carried through the pipeline into the geometry so the data is not lost when a slot exists.
  Roughly 40 minutes, most of it spent establishing that the lightmap subsystem was a baker
  rather than an importer — the directory listing strongly suggests otherwise.

  **What it costs, visually — and a correction.** Large flat surfaces read as uniformly lit:
  reconstructed point lights give brightness, and what baked lighting gave was *spatial
  variation* in brightness — the ambient occlusion in a corner, the falloff along a wall. That
  much still stands.

  What does not stand is the first version of this paragraph, which said "the floors look
  untextured" and called this the single most visible quality gap in the demo. The floors were
  not untextured; they were **not being drawn at all**, because I had every triangle in every map
  wound backwards (GAP-018). I had a plausible explanation for a symptom and stopped looking. The
  visible cost of this entry is real but ordinary: a level that looks flatly lit rather than one
  that looks wrong.
  **What it costs, measured — added in phase 6, revised in phase 7 when the second baked
  product turned out to be readable.** The reconstruction is not uniformly good, and until
  phase 6 nobody had checked. `test/presentation.test.ts` computes illuminance at every
  spawn point and pickup on every shipped map, in lux, using the same photometric arithmetic
  `loadMap` hands the engine — `cd = lm / 4π`, inverse-square in scene metres, cut off at the
  light's `distance`:

  | map | triangles | shader lights | + lightgrid | sun | median lux, shaders only | ...with the grid fit | under 1 lux |
  |---|---:|---:|---:|---|---:|---:|---:|
  | `am_thornish` | 198,740 | 147 | +182 | yes | 57.6 | 57.6 | 0 / 159 |
  | `oa_dm4` | 4,089 | 22 | +22 | yes | 32.6 | 33.2 | 0 / 48 |
  | `aggressor` | 3,263 | 63 | +27 | yes | 20.2 | 20.6 | 0 / 38 |
  | `oa_dm1` | 7,532 | 22 | +11 | no | 8.7 | 15.8 | 0 / 39 |
  | `oa_dm7` | 2,947 | 13 | +25 | yes | **0.0** | **27.3** | 0 / 80 |
  | `oa_dm5` | 107,414 | **0** | **+39** | yes | **0.0** | **10.0** | 1 / 37 |

  The shader reconstruction reads `q3map_surfacelight` off the shader set and `q3map_sun` off
  worldspawn. Where a map's lighting came from `light` *entities* and the lightmap, there is
  nothing left to read: q3map2 strips every `light` entity from a compiled BSP — measured, zero
  across all six maps, and asserted in that test file so it stays measured. `oa_dm5` is 107k
  triangles of level with a single dim blue `q3map_sun` and no fixtures at all.

  So the honest form of this gap's cost *was*: the workaround succeeds on four of six maps and
  fails on two, and which two is not predictable from anything except the shader set — worse than
  a uniform quality loss, because it is invisible until someone loads that map.

  **The cliff is now gone, and the route that removed it is the second baked product.** The
  BSP's lightgrid (lump 15) survives compilation where the `light` entities do not: a regular
  lattice over the world model, eight bytes a cell, an ambient colour plus a directed colour plus
  the direction the directed light came from. The pipeline fits point lights to it — read
  `LUMP_LIGHTGRID`, estimate each source's distance from the grid's own inverse-square falloff,
  place lights greedily against the shortfall the shader route leaves, then least-squares every
  light's output against every cell. Half a day, no rendering code, no engine change (Q-006,
  D-078). The two lux columns above are before and after; `oa_dm5` goes from zero lights to 39
  and from every player position dark to one.

  **It does not close this gap and is not offered as closing it.** A lightgrid cell is
  64×64×128 units, so what comes back is the low-frequency part of the lighting: which rooms are
  lit, how brightly, and what colour. The spatial detail — the occlusion in a corner, the falloff
  along a wall — was in the lightmap, and the lightmap is still the thing that cannot be
  imported.

  **One finding the fit produced by accident, and it is about the shader route rather than about
  the engine.** Fitting against the grid means measuring the existing solution against it, and
  the existing solution overshoots badly: RMS error against the baked field, as a fraction of
  mean target illuminance, is 256% on `oa_dm4`, 332% on `aggressor` and **6,855%** on
  `am_thornish`. The fit leaves all three effectively unchanged, because it can only add light.
  `am_thornish` delivers 58 lux at player height where q3map2 baked 10. Passing
  `q3map_surfacelight` through as lumens is far too generous on a map with many bright shader
  emitters, and now that there is a reference it could be calibrated per map rather than
  assumed. Not done here: it would re-light the three maps the demo presents, which is a bigger
  change than this belongs inside.

  **Since done, in D-105, and per map turned out not to be enough.** The declared values are
  wrong in both directions inside a single level, so the surface lights became free variables in
  this same least squares rather than getting a per-map divisor. All six maps now land between
  52% and 79% RMS, and `am_thornish` delivers 7.1 lux at player height against the 7.7 the grid
  baked.

  **And then the port stopped agreeing with the bake on purpose (D-150).** Fitting the point
  lights to q3map2's field makes them stand in for the whole of Q3's lighting — direct and
  bounced, in a renderer that had no emissive term at all — and this port then adds the fixture's
  glowing face (D-093) and a brick4 bounce that traces both (D-107) on top of them. Every local
  light therefore ships at 70% of what the fit sized it to, which is a judgement rather than a
  measurement and is recorded as one. The shipped RMS is 62% to 85%, `lightingResidualShipped` in
  each bundle carries it, and the median at a player position falls with it: 14.4 lux to 10.1 on
  `oa_dm1` and 7.4 to 5.2 on `am_thornish`, with two `oa_dm5` pickups crossing under a lux and
  nothing else in the set going dark.

  **How much of the indirect term is the fake half, measured.** All six `lightmap.svlm` volumes
  were re-baked against the new lights, and on two maps the bake was then run twice on one loaded
  scene — same tree, same probe count, same seed, the de-rating undone on the second — which
  isolates what the point lights contribute to the bounce from what the sun and the emissive faces
  contribute. `oa_dm1` comes back at 0.773 and has no sun, so **24% of that map's indirect light
  is emissive surfaces that were never lights in Quake III**; `oa_dm4`, whose sun is 43 lux, comes
  back at 0.900. So the delivered change is 30% on the direct term and 10–23% on the indirect,
  and no single number describes what a given surface shows. The remaining four maps were not
  measured this way.
- **Severity:** major for anyone bringing in content from another engine. Every level format
  that predates real-time GI — Quake, Source, Unreal up to about 3, and most mobile pipelines
  today — ships baked lighting, and none of it can be brought in.
- **Suggested fix:** a `texture_lightmap` slot on `StandardShadeMaterial` sampled with `uv1`
  and multiplied into diffuse. The vertex channel and the attribute name already exist and
  already say "light map"; what is missing is the consumer.
- **Evidence:** `src/shade/renderer/lightmap/**`, `StandardAttributes.js`,
  `StandardShadeMaterial.d.ts`. Recorded at phase 1; measured in phase 6 by
  `test/presentation.test.ts`; the lightgrid route is `src/q3/bsp/LightGrid.ts` and
  `tools/pipeline/lightgrid.ts`, tested by `test/lightgrid.test.ts`, added in phase 7.

### GAP-007 (withdrawn; docblock since fixed in 3.14.3): `draw_side` works; its docblock is stale

- **Re-checked at 3.14.3: the residue is closed too.** The entry was withdrawn because the field
  worked; what it kept complaining about was the comment, and the comment is now right. 3.14.3
  reads "Which faces of the geometry are drawn. Faces that are not drawn are culled, back faces
  that are drawn are shaded with a flipped normal." (`ShadeMaterial.js:27-31`) — a description of
  what the field does rather than of a limitation it no longer has. The paragraph below about what
  a stale docblock costs a careful reader stands as written; it just no longer has this example.
- **Status: withdrawn.** The original entry said `ShadeMaterial.draw_side` was a settable field
  that did nothing, quoted its docblock approvingly as the right way to document a non-functional
  property, and filed double-sided surfaces as unsupported. The docblock is out of date and I
  took it at face value.
- **What is actually true:** `ShadeDrawSide.Front` and `ShadeDrawSide.Double` both work.
  `Double` is what Q3's `cull none` needs -- grates, railings, banners, flags, beams and flame
  sprites -- and setting it is all that is required. Five materials on `oa_dm1` need it, eight on
  `oa_dm5`, seven on `am_thornish`.
- **`Back` is the one to avoid**, and the engine says so by what it does rather than in prose: the
  glTF loader runs `fix_up_material_sides`, which handles a `Back` material by *flipping the
  geometry* with `geometry_flip_normals` and rewriting the material to `Front`. Nothing does that
  for a hand-built material, so `Back` on one is the only value that will not behave.
- **The remaining finding is small and is about the comment, not the code.** A stale docblock
  that describes a limitation which has since been fixed is worse than no docblock: it is
  believed, and it is believed precisely by the careful reader who checks before using something.
  This one cost a feature -- double-sided surfaces went unimplemented for the whole port on the
  strength of it -- and it also earned meep a compliment in this report's ergonomics section that
  it did not deserve for this particular field, which has been corrected.
- **Now applied:** `src/client/map/bundle.ts` sets `draw_side = Double` for every material the
  shader conversion marked `doubleSided`.
- **Evidence:** `src/shade/renderer/material/ShadeMaterial.js` line 27 (the stale comment),
  `src/shade/renderer/loader/gltf/fix_up_material_sides.js` (what `Back` really does).
  Withdrawn during phase 5.

### GAP-008: Meshlet construction is synchronous, single-threaded, and on the critical path

- **Needed:** load a level's geometry without stalling the frame loop.
- **meep offers:** `meshlet_geometry_build_from_geometry(geometry)` is the only documented
  route from a `Geometry` (attributes you built) to a `MeshletGeometry` (what the renderer
  draws). It runs synchronously on the calling thread.

  Measured, converting one map's meshes:

  | map | triangles | meshes | meshlet build |
  |---|---:|---:|---:|
  | `aggressor` | 3,263 | 23 | 53 ms |
  | `oa_dm1` | 7,460 | 30 | 74 ms |
  | `am_thornish` | 198,740 | 45 | **1,246 ms** |

  1.25 seconds of unbroken main-thread work. The engine has an asset-streaming story, a
  `ConcurrentExecutor` for time-sharing, and a worker infrastructure — and the one step that
  actually costs real time on level load uses none of them.
- **Workaround:** none applied. It is a load-time cost and the demo tolerates it. A real game
  would have to slice it manually, which means calling the builder per mesh and yielding
  between meshes — feasible here only because the port controls the mesh granularity.
- **Severity:** major. A 200k-triangle level is small; this scales linearly and a real level is
  several times that.
- **Suggested fix:** either an async/chunked variant that cooperates with `ConcurrentExecutor`
  the way the terrain builder cooperates with its worker, or a documented offline format so
  meshlet construction can happen at asset-build time and the runtime only uploads. The
  serialization adapter (`MeshletGeometrySerializationAdapter`) suggests the second is close to
  possible already, but nothing documents it as the intended pipeline.
- **Evidence:** `src/client/map/loadMap.ts` timings, reported in `LoadedMap.timings.geometry`.
  Recorded at phase 1.

### GAP-009: `FirstPersonPlayerController` cannot host a fixed-physics shooter, and that is a positioning problem rather than a defect

This entry exists because the engine ships a first-person character controller, a Q3 port is
the most obvious thing anyone would point it at, and the two are structurally incompatible. A
maintainer converting this report into a backlog should know that before someone else finds out
the expensive way.

- **Needed:** run `bg_pmove` — a fixed, non-configurable step function whose exact arithmetic
  *is* the game.
- **meep offers:** 3,690 lines across `engine/control/first-person/**`, and it is clearly good
  work: motion phases, ability composition, a `KinematicMover` with stair and ramp handling, and
  a "mastery" layer that rewards well-timed inputs. Its `DESIGN.md` states two goals — "feel
  alive" and "be configurable" — and cites Mirror's Edge Catalyst, Star Citizen stance/breathing
  and critically-damped spring cameras.

  Those goals are the opposite of what a Q3 port needs. Q3 movement is not tuned for feel; it is
  a specific set of floating-point operations that players spent twenty-five years learning to
  exploit. Strafe jumping exists *because* `PM_Accelerate` caps `addspeed` against a projection
  of current velocity onto the wish direction, which is a bug. Configurability cannot express
  "this bug, exactly". The controller also declares collision resolution a non-goal in
  `DESIGN.md`, assuming a layer that reports `grounded` and `groundNormal` — and which layer
  that is decides ramp jumps.
- **Workaround:** none needed; the port implements `bg_pmove` itself and does not use the
  controller. Recorded because the *absence* of a workaround is the finding.
- **Severity:** minor for this port, potentially major for adoption. Anyone arriving with an
  existing movement model — a Quake-lineage shooter, a physics-driven platformer, a netcode
  rollback design with its own step function — needs to know quickly that this controller is a
  complete opinion about movement rather than a substrate for one.
- **Suggested fix:** documentation, not code. One line in the README or at the top of
  `DESIGN.md` saying what it is *for* ("an opinionated, tunable feel-first controller; bring
  your own if you have a fixed movement model") would set expectations correctly. The engine is
  otherwise unusually good at this — see the `NavigationMeshAgent` and `draw_side` notes.
- **Evidence:** `src/engine/control/first-person/DESIGN.md` §1, `src/q3/pmove/pmove.ts`,
  DECISIONS.md D-007. Recorded at phase 2.
- **What this entry then caused, added after review.** Read the `meep offers` bullet above: it
  names `KinematicMover` in passing and moves on. That was the right conclusion about the
  *controller* and the wrong scope. `KinematicMover` is controller-agnostic, it carries the
  standoff and the depenetration step that GAP-020 and GAP-019 later asserted were missing from
  the engine, and `DESIGN_COLLISION.md` sits beside it. Treating one correct rejection as covering
  a whole directory cost about six hours and two wrong fixes two phases later. GAP-021 is the
  correction, and this entry is where the mistake starts.

### GAP-010: Particle parameter names are string-typed and case-trapped

- **Needed:** animate particle scale and colour over a particle's lifetime.
- **meep offers:** `ParticleLayer.parameterTracks`, keyed by name, with the names in a
  `ParticleParameters` constant. The trap is that the constant's **keys** are `Scale` and
  `Color` while its **values** are `'scale'` and `'color'`. Writing the name out — which is
  the natural thing to do when you are assembling an emitter as a JSON literal, as
  `ParticleEmitter.fromJSON` invites — throws at emitter-construction time:

  ```
  Failed to add track with name 'Scale', no parameter exists with that name
  ```

- **Workaround:** import `ParticleParameters` and use the constants. Five minutes, entirely
  because **the error message is good**: it names the offending track, says exactly what is
  wrong, and is thrown at construction rather than swallowed into a silently empty effect.
  Worth saying explicitly — most engines would have rendered nothing and told you nothing.
- **Severity:** papercut.
- **Suggested fix:** the JSON path is the one that invites string literals, so either accept
  both cases there, or type the field as a union in the generated declarations so TypeScript
  rejects `'Scale'` at compile time. Aligning the constant's keys with its values would also
  do it.
- **Evidence:** `src/client/Effects.ts` `SCALE`/`COLOR`,
  `src/engine/graphics/particles/particular/engine/emitter/ParticleParameters.js`. Recorded at
  phase 3.

### GAP-011: Photometric lighting makes "physically plausible" and "reads well" different questions

- **Needed:** a rocket explosion that lights the room.
- **meep offers:** exactly what it should — a point light in lumens, with correct
  inverse-square falloff. There is no defect here at all.
- **What happened:** the first attempt used 60,000 lumens, on the reasoning that an explosion
  is *very bright*. It is: the result saturated every surface in the corridor to white and
  completely hid the particle effect the light existed to illuminate. 12,000 lumens — about
  eight household bulbs, which sounds far too dim for a rocket — is what actually reads as an
  explosion.
- **Workaround:** tune by eye, which is the normal answer and took about ten minutes across
  the explosion flash and the muzzle flash.
- **Severity:** papercut, and arguably not a gap at all. Recorded because it is the *second*
  time photometric units cost time in this port (GAP-005 was the first, and much more
  expensive), and the pattern is worth naming: physical units remove one class of guesswork
  and introduce another. An engine that ships them benefits from shipping reference values
  alongside — "a torch is ~300 lm, a room light ~1500, a muzzle flash ~2500, an explosion
  ~12000" in the lighting docs would have skipped both incidents.
- **Evidence:** `src/client/Effects.ts` `explosion()`. Recorded at phase 3.

### GAP-012: `shape_cast` returns the minimum-penetration normal; character control needs the latest entering plane

- **Severity:** minor, reduced twice. It was `major` while this port re-derived the plane to keep
  Q3's contact semantics; movement now runs on `KinematicMover` (D-071) and nothing in the
  shipping path asks this question any more. The API observation below is unchanged and still
  factual — it is the *consequence* that shrank.
- **What happened:** With movement on meep's physics, the player wedged permanently on outside
  corners — velocity went to zero about a metre short of the corner and stayed there. Traced to
  the contact normal. A player box overlapping the join between a floor brush and a wall brush
  gets `normal = [0, 1, 0]` from `shape_cast` (up, the floor), because EPA resolves the
  *shallowest* separating axis and at that position the floor is shallower. The controller's
  slide-move clips velocity against up, which does nothing to the horizontal motion into the
  wall, so it re-traces, accumulates a second contradictory plane, hits its five-plane limit and
  zeroes velocity as a last resort. That is `PM_SlideMove`'s failure mode, and it is the shape of
  every plane-accumulating slide-move — meep's own `KinematicMover` accumulates the same five
  (`MAX_CLIP_PLANES`, "matching Quake's") and dead-stops on the third contradictory one.
- **Why it is a gap rather than a Q3 quirk:** the two quirks alongside it *are* Q3 quirks and
  are recorded as such in D-030 — Q3's 1/8-unit surface standoff and its brush-relative
  definition of `startsolid`. This one is not. "Which surface am I actually pressed against"
  is the question every character controller asks, and for a swept convex query the useful
  answer is the plane the sweep entered last, not the axis of least penetration. They coincide
  on a flat wall, which is why this survives casual testing and shows up only at corners — the
  exact geometry players run into constantly.
- **Workaround:** re-derive it. `PhysicsTrace.contactPlane` takes the contact point,
  finds every brush the inflated player box overlaps via `overlap_shape`, and applies
  `CM_TraceThroughBrush`'s rule — the plane the sweep crosses latest — across all of them,
  because a corner is usually two brushes rather than two faces of one. This requires keeping
  the source half-space representation alongside the `ConvexHullShape3D`; an application that
  built its hulls from a mesh would have nothing to re-derive from and would be stuck.
- **Cost:** ~2 hours, most of it spent believing the port had a `PM_SlideMove` bug because the
  symptom is a slide-move symptom. The measured improvement once fixed: bunny-hop position
  divergence p90 fell from 56.0 units to 0.12 units — a 450x reduction, from "visibly a
  different game" to "sub-centimetre".
- **Postscript, and it is the more useful half.** The mitigation described above was, for the
  entire life of the browser build, *not running in it*. The lookup it depends on was declared,
  read, and never populated outside the test harness, so the shipping build took the fallback --
  this gap's own wrong answer -- on every single contact. What a player reported was being wedged
  in open space, unable to move sideways: `PM_SlideMove` clipping a horizontal move against a
  floor normal, twice, and projecting the result onto the line between. If nothing else in this
  report is taken away: **a workaround that only the tests exercise is not a workaround**, and the
  more faithfully a harness reproduces the engine, the more completely it can hide that. See
  D-061.
- **What would fix it:** an optional `ShapeCastResult` field carrying the last-entered
  separating plane, or a `contact_mode` on `shape_cast`.
- **Scope, corrected after review, and it is narrower than this entry first claimed.** The
  original wording said every consumer would otherwise re-implement this "badly and privately".
  That was overreach of the same kind that GAP-021 documents: meep has already implemented a
  character solver once, publicly, in `KinematicMover`, and it approaches the corner case from
  the other end — a `compute_penetration` recover pass before each move plus a `skin` clearance,
  so the sweep does not start from an overlapping pose, which is the condition under which the
  minimum-penetration normal is least informative. I have not measured whether that fully avoids
  the wedge; what I can say is that the engine is not silent on the problem, and a consumer using
  the solver is not obviously exposed to it.

  What survives unaltered is the API observation, which is factual: `shape_cast` returns the
  minimum-penetration normal, there is no option for the last-entered plane, and a consumer
  building directly on the query — as this port must, because `bg_pmove` owns the slide-move — has
  to re-derive it from source geometry the engine does not keep.
- **Evidence:** `src/client/PhysicsTrace.ts` `contactPlane`, `test/physics-divergence.test.ts`.
  Recorded during the physics swap.

### GAP-013: `Collider.shape` is typed such that no concrete shape is assignable to it

- **Severity:** minor — a pure type-level defect, one cast, but it is in the first line of code
  anyone writes against the physics API.
- **What happened:** `attach_collider(body, new BoxShape3D(...))` does not typecheck.
  `AbstractShape3D` declares `equals(other: this): boolean`; `BoxShape3D` narrows it to
  `equals(other: BoxShape3D): boolean`. Method parameters are checked bivariantly so that is
  usually tolerated, but combined with the polymorphic `this` in the base signature the
  subclass is not assignable to `AbstractShape3D` at all, and `Collider.shape` is declared as
  `AbstractShape3D`. Every concrete shape in the package fails the same way, so the API has no
  usable argument.
- **Workaround:** a local `ColliderWithShape` interface re-declaring `shape` as `unknown`, and
  one cast at the call site.
- **What would fix it:** declare `equals(other: AbstractShape3D): boolean` on the base and keep
  the narrowing in the implementation body, or drop the subclass overrides entirely.
- **Cost:** 15 minutes, and it is the kind of thing `skipLibCheck` does *not* hide because it
  surfaces in the consumer's own code rather than in the `.d.ts`. Related to GAP-001.
- **Evidence:** `src/client/PhysicsWorld.ts`. Recorded during the physics swap.

### GAP-014 (partly closed in 3.14.3): `PhysicsSystem` needs a second system registered, and without it every body is intangible

- **Status: partly closed.** The first of the three fixes suggested below has landed.
  `PhysicsSystem`'s class docblock now reads "NOTE: requires ColliderObserverSystem to be
  registered together with this system." followed by `@see ColliderObserverSystem`
  (`PhysicsSystem.js:117-119`). That is the half that matters most, because it puts the pairing in
  front of the one class a consumer definitely opens. Still absent: the same `@see` on `Collider`,
  the one-line warning for a `Collider` in a dataset with no observer, and a static
  `PhysicsSystem.register(em)`. So the trap is now documented where it will be read, and is still
  silent if you do not read it.
- **Severity:** blocker -- the failure is total, silent, and presents as a bug in the consumer's own
  code.
- **What happened:** 537 static bodies, built from a level's collision brushes, and every
  `shape_cast` against them returned a miss. Not a near miss: `fraction === 1` for a sweep
  starting a metre above a floor and ending 128 m below it. The player fell through the world.
  Nothing in the console, no exception, and the same code with the same shapes worked in a
  headless harness -- which is what made it look like an ECS-timing problem rather than a
  missing registration.
- **The cause:** `PhysicsSystem` links `(RigidBody, Transform)`. Attaching the *collider* is a
  different system, `ColliderObserverSystem`, and registering it is the consumer's job. Its
  docblock says so plainly -- "Pairs with `PhysicsSystem`: register both in the EntityManager" --
  in the class docblock of a class you have no reason to look at, because you did not know it
  existed. There is no reference to it from `PhysicsSystem`, from `Collider`, or from
  `attach_collider`.
- **Why it is severe rather than annoying:** a body with no collider is not obviously broken.
  It is in the broadphase, it has a transform, `PhysicsSystem` reports it, and every query
  answers promptly. The only symptom is that the answer is always "nothing there", which is
  indistinguishable from "your level failed to load", "your coordinate conversion is wrong", or
  "your query is malformed" -- I checked all three first. The same observer also silently skips
  an orphan collider, which its docblock justifies (avoiding console spam on authoring
  transients) and which removes the last diagnostic that would have caught it.
- **Workaround:** register both, body system first.

  ```js
  await em.addSystem(physics);
  await em.addSystem(new ColliderObserverSystem(physics));
  ```

- **Cost:** ~90 minutes, all of it after the fact -- the browser build had been running with
  intangible bodies while every measurement in section 5.4 was taken through a headless harness
  that calls `link` and `attach_collider` directly and therefore never needed the observer. The
  numbers are unaffected; the shipping wiring was wrong and is now verified in the browser
  (`groundEntityNum` set, the player at rest, items dropping to `floor + 15 + 1/8`).
- **What would fix it:** any one of three, cheapest first. A `@see ColliderObserverSystem` on
  `PhysicsSystem` and on `Collider`. A one-line warning the first time a `Collider` component is
  built into a dataset that has no `ColliderObserverSystem`. Or a static
  `PhysicsSystem.register(em)` that adds both, which would make the pairing unmissable.
- **Evidence:** `src/client/PhysicsWorld.ts` `PhysicsWorld.create`. Recorded during phase 3b.

### GAP-015: FIXED IN 3.15.0 -- `new Animation({clips})` took JSON, was documented as taking components, and silently accepted either

- **Fixed, and fixed by removal rather than by widening.** `Animation`'s constructor now takes no
  arguments at all and asserts if it is given any; `Animation.fromJSON(json)` is the one way in for
  the serialized form and `clips.add(clip)` for clips already held. Its new docblock cites this
  report by number and by cost ("Reported from a port as GAP-015, at 40 minutes spent believing the
  model had not loaded"), and states the reasoning: "The ambiguity is removed rather than widened:
  there is now one way in per representation, and neither is the constructor." That is a better
  answer than the one suggested below -- accepting both forms would have kept two ways to be right
  and one of them still wrong for `AnimationClip` instances that carry a `flags` value.
- **What it cost this port to take, and the number that matters.** The removal is a hard break and
  `Character` was the one call site, so every character in the game -- single-player and networked
  alike -- threw on construction the moment the engine moved. `npm run check` was **green through
  all of it**: the constructor is typed `constructor(...args: any[])` in the emitted `.d.ts`, so
  `tsc` had nothing to say, and no test in this suite had ever built a `Character` (the character
  tests stop at the glTF on disk). It surfaced in the browser, out of
  `NetPresentationSystem.characterFor`. `test/characters.test.ts` now builds one; it reproduces the
  throw exactly when the fix is reverted, and it also pins the *original* failure, because the two
  are the same seam seen from either side. See D-198.
- **Severity when open:** major -- a wrong-but-plausible call that produced no error and no animation.
- **What happened:** `new Animation({ clips: [clip1, clip2] })` with real `AnimationClip`
  instances builds an `Animation` whose list is the right length, whose clips are real
  `AnimationClip`s, and whose every clip name is the **empty string**. Nothing then matches any
  clip in the model, `ClipListPlayer` produces zero playbacks, and the entity stands still.
- **Why the obvious call is the wrong one:** the constructor's own docblock says
  `@property {List.<AnimationClip>} clips`, and the field is declared `@type {List<AnimationClip>}`.
  Both point at the component type. The constructor in fact forwards to `fromJSON`, which calls
  `this.clips.fromJSON(json.clips, AnimationClip)` -- so the argument must be *plain objects*, and
  passing the documented type quietly produces empty names rather than throwing.
- **Measured, not inferred:** constructing both ways in the running app and reading the names back
  gives `''` for the instance form and `'LEGS_RUN'` for the JSON form.
- **What makes it expensive to diagnose:** the engine has a genuinely good diagnostic for the
  general case -- `ClipListPlayer#report_missing` warns once per name and prints the model's real
  clip list beside it, which is the right message. Here it fires for a name that is the empty
  string, so the line reads as noise rather than as the answer, and everything else looks correct:
  the model loads, both skins are there, the clip list has the right length, and every clip in it
  is a real `AnimationClip`.
- **Workaround:** pass JSON and read the constructed clips back out.

  ```js
  const animation = new Animation({ clips: [{ name, weight: 1, repeatCount: -1, timeScale: 1, flags: 0 }] });
  const clip = animation.clips.get(0);
  ```

- **What would fix it:** accept both -- `fromJSON` could pass through anything already an
  `AnimationClip` -- or type the parameter as the JSON it is. Either removes the trap. *(3.15.0 did
  neither and removed the constructor argument instead, which is better; see the top of this entry.)*
- **Cost:** ~40 minutes, most of it spent believing the *model* had not loaded. Plus the migration,
  which was one line of code and one test that should have existed since phase 4.
- **Evidence:** `src/client/Characters.ts` `clipJson`, `test/characters.test.ts` ("builds a playable
  Animation"), `node_modules/@woosh/meep-engine/src/engine/ecs/animation/Animation.js` (the
  constructor's new docblock). Recorded during the character phase; closed at D-198.

### GAP-016: A navmesh needs a surface, and brush-based level geometry is a pile of solids

- **Severity:** major for adoption, minor for this port, and narrower than the first version of this entry claimed. **That version
  was wrong and is withdrawn**; what follows replaces it, with the correction kept because how I
  got it wrong is the useful part.
- **What I claimed, and why it was wrong.** I fed the brush solids to `NavigationMesh`, got 5% of
  spawn pairs routable, tried grid-snapping the coordinates to weld them, got 5% again, and wrote
  that nothing in the package could turn arbitrary geometry into a manifold surface. That is
  false. `core/geom/3d/topology` is an extensive mesh-repair toolkit --
  `bt_merge_vertices_by_distance`, `bt_mesh_fuse_duplicate_edges`, `bt_mesh_resolve_t_junctions`,
  `bt_mesh_kill_degenerate_faces`, `bt_mesh_compact`, `bt_mesh_split_pinched_vertices`,
  `bt_mesh_close_boundary_holes`, plus `bt_mesh_validate` and `bt_mesh_is_manifold` to check the
  result -- and `bt_mesh_resolve_t_junctions`'s own docblock states both the problem ("faces of
  differing sizes... touch only at a single vertex, so edge-based neighbour queries treat them as
  DISCONNECTED") and the recipe ("call AFTER an initial vertex-merge/edge-fuse, then FUSE
  again... the mesh must be triangulated"). My hand-rolled grid snap was a worse substitute for a
  better tool that was already there, and `bt_mesh_vertex_merge_distance` even documents why the
  naive version fails: below the float32 step a tolerance silently degenerates into an exact-bits
  match and leaves the surface cracked.
- **Running the real repair on the solids changes nothing**, and that is also not a tool failure.
  `bt_mesh_resolve_t_junctions` reports *zero* splits, because it splits **boundary** edges -- ones
  with exactly one face -- and a soup of closed convex brushes has none. Every edge already has two
  faces. The tool was given the wrong kind of input, by me.
- **The actual missing step is upstream of all of it.** A navmesh wants a *surface*; a Quake III
  map is a set of interpenetrating *volumes*. A floor brush is not a floor -- it is a sealed box
  whose top happens to be one, with the wall brush beside it buried in its side. Extracting the
  surface takes two filters, both of them Q3's own numbers: `MIN_WALK_NORMAL` (0.7) for "is this
  triangle a floor", the same constant `PM_GroundTrace` uses, and `pointContents` for "is the
  space just above it solid". That is about forty lines, and it moves the result from 5% to 48%.
- **What remains genuinely missing**, and is the gap: welding cannot *union* overlapping coplanar
  patches. Two floor brushes that overlap contribute two surfaces occupying the same space; they
  do not abut, so no vertex merge joins them. After extraction and full repair the surface is
  still ~100 islands with the largest at 25%, and while the builder bridges those well, it cannot
  invent connectivity that is not in its input. Closing that needs a boolean union, or the voxel
  rasterisation Recast uses precisely to avoid needing one. `bt_mesh_sample_interior_grid_points`,
  `bt_mesh_surface_ray_parity` and `bt_mesh_segment_penetrates_surface` are the inside/outside
  primitives such a pass would be built from; I did not attempt it.
- **Measured**, by `npm run navmesh-probe`, on `oa_dm1` (spawn-pair routability):

  | input | `oa_dm1` | `aggressor` | after repair |
  |---|---|---|---|
  | solid brushes | 5% | 32% | unchanged — 0 T-junction splits, still non-manifold |
  | render surfaces | 0% | 0% | unchanged — navmesh builds *empty*, in either winding |
  | **walkable faces** | **48%** | **28%** | unchanged — 267 and 185 splits, `manifold: true` |
  | *waypoint graph, same metric* | *100%* | *100%* | |

  Repair does not move the walkable-faces number, but it is what makes the surface manifold, and
  a non-manifold input can make `find_path` read a released vertex and **throw** from four frames
  inside Polyanya rather than report no path — 17 of 72 pairs on `aggressor`'s raw brushes. The
  probe counts those rather than propagating them.
- **One result I could not explain, and am recording rather than dressing up.** On `aggressor`,
  repairing the render surfaces produces a nearly perfect input — 8 islands over 3,301 faces, the
  largest holding 99% of them — and the navmesh still builds **zero faces**. Not a bad navmesh: an
  empty one, with no error, no warning and no diagnostic. It is not winding (reversing changes
  nothing) and it is not connectivity (99% in one island). Render geometry is the wrong input on
  Q3 grounds anyway, so I stopped there, but "this input silently yields an empty navmesh" is
  worth a caller-facing complaint from the builder.
- **The finding worth taking away** is the last row. A waypoint graph built by *tracing* -- asking
  the collision system "can a player-sized box get from here to there" -- routes every spawn pair,
  because a trace does not care whether the world is one surface or a hundred overlapping ones.
  For brush-based level geometry the collision query is a better source of navigation connectivity
  than the geometry is, and it is available to anyone whose engine has a shape cast.
- **Two smaller notes on the same API.** The generated `.d.ts` types `NavigationMesh.build`'s
  *options object* as `BinaryTopology` -- the JSDoc puts `@param {BinaryTopology} source` on a
  destructured parameter and the generator hoists it onto the whole object -- so the documented
  call does not typecheck; `navmesh_build_topology` has it too, and it is GAP-001's family. And
  `find_path` throwing out of Polyanya on unrepaired input would be better as a documented
  precondition or a validation call at build time, since `bt_mesh_validate` already exists.
- **What would help most:** a worked example that says "extract your walkable surface, then repair
  it in this order, then build". Every piece of that is in the package; the order is not written
  down anywhere a consumer will find it before they need it.
- **Cost:** ~2 hours to get it wrong, ~1 hour to get it right after the maintainer pointed at
  `bt_mesh_append` and `bt_merge_verts_by_distance`. The tooling was never the problem.
- **Evidence:** `tools/navmesh-probe.ts`, which reproduces the whole table in one command.

### GAP-017: The element the input devices listen on is `pointer-events: none` and never focused

- **Severity:** blocker. The application renders perfectly at 160 FPS and cannot be played, and
  nothing anywhere says why.
- **What happened:** the game loaded, drew, ran its simulation, updated its HUD — and WASD did
  nothing and the mouse did not turn the view. No error, no warning, no failed assertion.
- **The cause, which is two things that compound.** `Engine`'s constructor builds
  `devices.pointer` and `devices.keyboard` on `viewStack.el` and starts them, so that element is
  where input is expected to arrive. But:
  - **It is not hit-testable.** `.view-stack`, `.game-view` and the render canvas are all
    `pointer-events: none`. `document.elementFromPoint` at the centre of the viewport returns
    `<html>`. No `pointerdown` or `pointermove` ever reaches the element the `PointerDevice` is
    listening on, so the device is live, started, and permanently silent.
  - **It is never focused.** The element carries `tabindex="0"` — it is clearly *meant* to be
    focused — but nothing focuses it, so `document.activeElement` is `<body>` and keyboard events
    go there instead. `KeyboardDevice`'s own constructor docblock insists the element must be
    focusable, which suggests the intent was understood; making it focus*ed* is the step that is
    missing.
- **Why it is worse than it sounds.** Both halves fail *silently and identically to a game with
  no input code at all*, which is the wrong place to start debugging. My first assumption was that
  my own listeners were wrong, then that pointer lock was being refused, then that the ticker was
  not running. The actual diagnosis needed `getComputedStyle` up the parent chain — not a place
  anyone looks when the keyboard does not work.
- **A third trap on the way out.** Once the element is hit-testable, listeners still have to use
  the right event family: the devices listen for **Pointer Events** (`pointermove`, `pointerdown`),
  not `mousemove`/`mousedown`. Synthesising a `MouseEvent` to test the wiring reports "still
  broken" and sends you back to the previous two causes. That one is on me, but it is an easy
  half-hour to lose.
- **Workaround**, and it is small once found — app-level CSS on an element the engine hands you,
  not a change to the engine:

  ```js
  const input = engine.viewStack.el;
  input.style.pointerEvents = 'auto';
  input.focus();
  input.addEventListener('pointerdown', () => input.focus());
  ```

  After that, `keyboard.keys.w.is_down`, `pointer.mouseButtonLeft.is_down` and
  `pointer.on.move`'s **third** argument — the pointer-lock delta, already extracted from
  `movementX`/`movementY` — are everything a first-person controller needs, and they are a nicer
  API than the DOM's. The device layer is good; reaching it is the problem.
- **What would fix it:** have whatever creates the view stack focus it, and either give
  `.view-stack` `pointer-events: auto` with the *children* opting out, or have `PointerDevice`
  warn on `start()` when its element's computed `pointer-events` is `none` — which is a two-line
  check for a failure that is otherwise invisible.
- **Cost:** the first version of this port shipped raw DOM listeners on `graphics.domElement` and
  I recorded that as a deliberate choice. It was not a choice; it was a bug that had not been
  noticed, because I had verified movement through headless harnesses and the browser build was
  only ever checked for *load* errors. Found when the maintainer tried to play it.
- **Evidence:** `src/client/PlayerController.ts`, `src/app/main.ts`. Recorded during phase 5.

### GAP-018 (mine, not the engine's): Quake III winds its triangles clockwise, and nothing complains

- **Status:** not an engine gap. Recorded here because it invalidates two claims made earlier in
  this report, and because the failure mode is worth knowing.
- **What happened:** the maintainer reported that the floor did not render. It did not: every
  world surface in every converted map was wound backwards, so the renderer culled all of them.
  Standing in a room you saw the *far* side of the next room through the near walls, and the floor
  under your feet was simply absent.
- **The cause:** Q3 winds its triangles **clockwise seen from the front**; glTF and meep wind
  counter-clockwise. My converter preserved the source winding on the reasoning that the axis map
  `(x, y, z) -> (x, z, -y)` has determinant +1 and therefore preserves orientation. That reasoning
  is correct and irrelevant: it preserves the winding, and the winding was already the opposite of
  what the target wants.
- **Measured, because "which way does Q3 wind" deserves data rather than recollection.** Comparing
  each triangle's winding-derived normal against its own stored vertex normal:

  | source | agree | disagree |
  |---|---|---|
  | `aggressor` world surfaces | 0 | 3,272 |
  | `oa_dm1` world surfaces | 158 | 7,348 |
  | `oa_dm5` patch tessellation | 6 | 88,378 |
  | `rocketl.md3` | 0 | 204 |

  Uniform across BSP surfaces, patch tessellation and MD3. The handful of agreements are
  degenerate slivers whose normals are ambiguous.
- **The part that stings:** `brushHull.ts` already had this exact fix, with a comment explaining
  that Q3's `BaseWindingForPlane` is clockwise from outside and that Q3 compensates internally by
  computing `CrossProduct(v2, v1)`. I found the convention once, wrote it down, applied it to the
  collision hulls, and never asked whether the render path had the same problem. It did.
- **Why it survived several sessions:** a fully back-facing level does not look like a bug. Walls
  are still walls, geometry is still geometry, and the scene reads as "dim and oddly composed"
  rather than "inside out". I had even written an explanation for it — the withdrawn claim in
  GAP-006 that "the floors read as flat grey" because lightmaps are missing. The floors were not
  grey. They were absent, and I was looking at the background.
- **What would have caught it:** an assertion in the pipeline that a mesh's winding agrees with
  its own vertex normals, which is four lines and is now the first thing I would write in any
  geometry converter. Every format ships normals; they are a free oracle for the winding.
- **What an engine could do:** nothing that would be right in general — a renderer cannot know
  which way a consumer meant to wind. But it is a reminder that "renders something" is a very weak
  signal, and the reason this report leans on measurements rather than screenshots everywhere
  else.
- **Evidence:** `tools/convert-map.ts`, `tools/convert-models.ts`, `tools/convert-characters.ts`.
  Found by the maintainer looking at the screen. Recorded during phase 5.

> Further entries are added as they are hit. Numbering is stable — a withdrawn entry is
> marked withdrawn rather than renumbered.

---

### GAP-019: Q3's per-brush blocking rule cannot be expressed through `shape_cast`

> **Substantially corrected after review.** The first version of this entry was filed as a
> `blocker`, claimed that *every* consumer building a character controller would hit it, and
> claimed that `shape_cast` "silently removes the escape hatch the movement code was written to
> rely on" because `PhysicsSurfacePoint` cannot express `allsolid`. All three claims were wrong,
> and they were wrong because I built a character controller out of the raw query layer while the
> engine ships a kinematic mover for exactly that job — one this report had already *named*, in
> GAP-009, and then never opened. The correction is GAP-021. What is left below is real, and it is
> much smaller than what was here before.

- **Severity:** minor, and as of D-071 **no longer load-bearing for this port at all**. It was a
  Q3-fidelity constraint with a working workaround, never an absence in the engine; the maintainer
  has since reversed the fidelity requirement, so the shipping player runs Q3's motor on
  `KinematicMover` and never asks Q3's contact question. `PhysicsTrace` and the machinery below
  survive only for the divergence harness and `?move=q3`, which measure the ported reference rather
  than the game -- **`?trace=clipmap` was the other survivor and was deleted in D-203**, on the
  grounds that a query parameter swapping the shipping build's collision backend is a third code
  path nobody shipping ever selects, and that everything it was for is a test that needs no browser.
- **What is actually true.** `CM_TraceThroughBrush` is a signed-distance interval test over a
  brush's half-spaces with a ±`SURFACE_CLIP_EPSILON` (1/8 unit) term on both ends, and it returns
  "this brush does not block" for cases where the swept volume demonstrably touches the brush. At
  `oa_dm1` (704.91, 686.92, 24.93), moving one frame at (2.56, 0.58, 0), brush 414 gives:

  | plane | `d1` | `d2` | |
  |---|---|---|---|
  | `(-0.71, 0.71, 0)` | 0.007 | -1.393 | entering: `(0.007 - 0.125) / 1.400 = -0.084` → clamped to 0 |
  | `(0, 1, 0)` | -0.080 | 0.500 | leaving: `(-0.080 + 0.125) / -0.580 = -0.078` |

  `enterFrac < leaveFrac` is `0 < -0.078`, which is false, so the brush **does not block** — with
  the box seven thousandths of a unit from one of its faces and moving into it. `shape_cast` sees
  the swept volume graze that face and reports a hit, correctly, to a different question.

  Taken at face value that stops the player dead: a report of a player stuck in an open corridor
  with velocity climbing to 320 units a second against a position that never changed, and a bot
  apparently standing in mid-air against a wall, which was not what it was doing — it had stopped
  falling.
- **Why this is a Q3 constraint and not a general one.** The brief makes `bg_pmove` fidelity
  non-negotiable, and pmove is written against that exact predicate. Any other narrowphase
  produces different contact fractions, therefore different clip planes, therefore different
  strafe jumps. That is a constraint this port chose to honour; it is not a defect in a query
  that answers a different, reasonable question correctly. **A consumer who does not need Q3's
  arithmetic does not have this problem, and should be using `KinematicMover` (GAP-021).**
- **What I got wrong about `allsolid`, specifically.** The first version said Q3 separates "began
  inside a brush the sweep leaves" from "began inside and never gets out", that pmove's recovery
  path (`PM_CorrectAllSolid`) is gated on the second, and that a backend built on `shape_cast`
  therefore loses the escape hatch. The first two sentences are right. The third is false:
  `compute_penetration` is **public**, is documented at length, returns the minimum translation
  that separates two shapes, and is precisely the depenetration primitive that case needs. The
  engine's own `DESIGN_COLLISION.md` calls it "a **core step** ... because `compute_penetration`
  is public", and names the start-solid case as what it is for. I did not find it, and I asserted
  its absence rather than checking.
- **Workaround (unchanged, and still correct for this port):** run the ported brush test over the
  brushes `overlap_shape` finds, and when `shape_cast` names a body whose brush that trace has
  already cleared, treat the contact as answered rather than as a blocker
  (`PhysicsTrace.alreadyRuledOn`). meep still does the sweep. This needs the source half-spaces
  kept alongside the `ConvexHullShape3D`, which a port from BSP brushes has and an application
  whose hulls came from a mesh does not.
- **What it costs at runtime** (`npm run bench-match`, re-taken on meep 3.2.0): one trace on the
  `?move=q3` path costs 3.72 µs against 0.29 µs for the ported clipmap answering the whole
  question; `shape_cast` alone is 3.05 µs of it and `traceBrushList`, which produces the fraction,
  plane and solidity flags, is 0.21 µs.

  That ratio is **the cost of this port's decision to keep Q3's arithmetic while running on meep's
  broadphase**, and it should be read that way rather than as a price the engine imposes. A
  consumer using `KinematicMover` pays for one sweep, not for a sweep plus an overlap plus a
  re-derivation.

  **The per-match figure this entry used to quote was measuring something else, and D-159 found
  out what.** It said a six-bot deathmatch on `oa_dm1` was 185 µs a frame on the shipping path
  against 32 µs on the clipmap, at "6.0 queries a frame". Bots run on `KinematicMover`, which
  sweeps inside meep rather than through this seam — so all 6.0 of those were the bots' *line of
  sight*, asked through `pm->trace` with zero mins and maxs and therefore swept as a box. Asking it
  as a ray instead takes the same match to **113 µs a frame and 0.0 traces a frame**, and leaves
  the shipping path making no `PhysicsTrace` call at all outside `?move=q3`. The clipmap row is
  unchanged. What is written above about the per-*trace* cost stands; what was written
  about the per-*match* cost was a benchmark of one avoidable query.
- **What would still be worth having**, stated as a small API request rather than as a gap: a
  directional term on the result — the separating-axis distance at `t = 0` signed against the
  sweep direction, which the query already computes and discards. It would let a consumer
  distinguish "resting against" from "moving into" without a second query. That is genuinely
  useful and genuinely minor.
- **Cost:** ~4 hours, in two rounds. Recorded because the shape of it generalises: several
  independent places where a Q3 semantic was approximated rather than reproduced, each
  individually plausible, failing together. But a fair share of those four hours is attributable
  to GAP-021 rather than to the engine.
- **Evidence:** `src/client/PhysicsTrace.ts` (`trace`, `contactPlane`, `alreadyRuledOn`),
  `test/physics-wedge.test.ts` (the `walking` half), `tools/trace-compare.ts`. Measured
  improvement: trace hit/miss agreement 88.7% → 99.9%, strafe-jump p90 121.3 → 34.0,
  walk-into-walls p90 1.77 → 0.22, and zero sweeps where the physics passes through something the
  clipmap blocks. See D-063, and D-070 for the correction.

### GAP-020 (withdrawn): the swept query has no standoff, because the standoff belongs one layer up

> **Withdrawn.** The original entry said there was "no way to ask a swept query to stop short of
> contact", that "every character controller needs a standoff ... what is missing is a way to
> *say* it to the query", and asked for a `standoff` / `skin_width` parameter on `shape_cast`,
> citing PhysX, Bullet and Unity. It was filed as a `blocker`.
>
> The engine has the parameter. It is called `skin`, it defaults to `0.005 m`, and it is a
> constructor option on `KinematicMover` — the kinematic character solver meep ships, which this
> report had already named in GAP-009 before dismissing the directory it lives in. The engine's
> `DESIGN_COLLISION.md` lists it in a constants table with its lineage (`Fauerby
> veryCloseDistance ~0.005`) alongside `MIN_WALK_NORMAL 0.7` from Quake 3 and `numbumps 4` from
> Quake. The same document names the exact symptom I reported — "Band-test + active snap ... is
> what structurally kills the landing **bounce**" — as a solved problem.
>
> So the design decision the entry asked for has been made, deliberately, in the other direction:
> the standoff lives in the mover rather than in the query, which is where PhysX and Unity put it
> too (`CharacterController.skinWidth` is on the controller, not on `Physics.SphereCast`). The
> entry was not describing a gap. It was describing a layer I had chosen not to use and then not
> read. See GAP-021.

**What actually happened, kept because the failure is instructive.** Q3 stops a box
`SURFACE_CLIP_EPSILON` (1/8 unit) short of a surface, so a move ending a twentieth of a unit
above the floor is *blocked* in Q3 and *clear* in `shape_cast`. This port's first implementation
subtracted the epsilon from the returned fraction, which is the same thing whenever the sweep
reaches the surface and silently different when it stops just short. The player overshot the
resting height by a tenth of a unit, bounced back up at landing speed, and repeated forever.
`groundEntityNum` never left `ENTITYNUM_NONE`, so the animation code played the jump clip, so
every bot in the level stood with its legs tucked up. 63 of 64 dropped players never landed.

The fix is to put the epsilon in the *shape*: for a box against a plane, offsetting the plane
outward by `e` is exactly growing the box by `e`, so the sweep uses a box inflated by
`SURFACE_CLIP_EPSILON` and the fraction is `hit.t / length` with nothing subtracted.

**The one part of this that is still worth a maintainer's attention** is not the missing
parameter, it is the failure mode: a rare, systematic, single-signed error is invisible to every
percentile and fatal to a feedback loop. Agreement with the C oracle was already 99.9% and the
fraction error was 1.3e-3 — three hundredths of a millimetre — at the moment nothing could land.
That is an argument for the standoff being solved *somewhere the consumer will find it*, which
is what `KinematicMover` does and what GAP-021 is about.

- **Severity:** withdrawn. Was `blocker`; was not a gap.
- **Evidence:** `src/client/PhysicsTrace.ts` (`boxShape`'s `grow`), `test/physics-wedge.test.ts`
  (the `standing` block), and against it
  `src/engine/control/first-person/collision/KinematicMover.js` (the `skin` option) and
  `src/engine/control/first-person/DESIGN_COLLISION.md` §7. Measured improvement on `oa_dm1`:
  trace hit/miss agreement 99.9% → 100.0%, fraction absolute error p90 1.3e-3 → 5.3e-8, chaos
  divergence p90 0.18 → 0.00. See D-064, and D-070 for the withdrawal.

### GAP-021 (mostly mine, not the engine's): the kinematic character solver is namespaced inside a controller it does not depend on

- **Severity:** minor, and the engine-facing half is one directory move.
- **What happened.** This port spent about six hours, across four player-reported failures,
  building slide-move plumbing on top of `shape_cast` and `overlap_shape`: a standoff, a
  start-solid recovery path, a contact-plane rule, a "did this actually block" predicate. meep
  ships `KinematicMover`, 635 lines, which does the first two of those and is explicit about its
  lineage — `MAX_CLIP_PLANES = 5` "matching Quake's", crease handling "Quake `SV_FlyMove`",
  `minWalkNormal = 0.7` "Matches Quake3 `MIN_WALK_NORMAL`", four slide iterations "Quake
  `numbumps` 4". Beside it is `DESIGN_COLLISION.md`, 365 lines, which sets out the whole
  recover → slide → stairs → ground → settle sequence, with a constants table and reference
  lineage for each value.

  I did not read either. Two things caused that, and only the second is the engine's:

  1. **GAP-009.** I evaluated `FirstPersonPlayerController`, correctly concluded it was a
     feel-first opinionated controller that cannot host `bg_pmove`, and wrote that up. In the
     same entry I *named* `KinematicMover` — "a `KinematicMover` with stair and ramp handling" —
     and then treated the whole `engine/control/first-person/**` tree as decided. Two phases
     later I filed its capabilities as missing from the engine. That is my error, it is the third
     time in this report that a conclusion about one thing was allowed to cover its neighbours
     (see GAP-007 and GAP-016), and it is the most expensive of the three.
  2. **The path.** `KinematicMover`'s own docblock says "The mover is controller-agnostic: it
     knows about a capsule pose, a desired velocity, and the physics world." Its imports confirm
     it: `Vector3`, `Ray3`, `Transform`, `Collider`, `compute_penetration`,
     `PhysicsSurfacePoint` — nothing from the controller. It nonetheless lives at
     `engine/control/first-person/collision/KinematicMover.js`, and the most useful collision
     document in the package lives at `engine/control/first-person/DESIGN_COLLISION.md`. A
     consumer who has decided the first-person controller is not for them has been given a
     path that says those files are not for them either.
- **Would it have been used?** For the slide-move itself, no: `move()` *is* the slide loop, and
  replacing `PM_SlideMove` is precisely what the brief forbids. That is a GAP-009-shaped
  positioning finding and it should have been written up as one. But `compute_penetration` would
  have answered `PM_CorrectAllSolid` directly, the `skin` option would have removed GAP-020 in
  its entirety, and `DESIGN_COLLISION.md`'s constants table would have been the single most
  useful page in the package for this port's hardest phase. Reading 1,000 lines would have saved
  several hours and two wrong fixes.
- **Suggested fix:** move the solver and its design document to
  `engine/physics/character/` (or `engine/control/character/`) and leave a re-export behind. The
  class already has no controller dependency, so this is a path change, not a refactor. Anyone
  searching the package for how to move a character should reach a directory named for that,
  not for one specific controller's implementation detail.
- **Second, smaller ask:** `DESIGN_COLLISION.md` is written as a build plan ("Phase 1 implements
  steps 1-2"), so a reader who does find it has to work out how much of it is shipped.
  `KinematicMover`'s docblock says "Phase 1" too, while implementing step-up and ground
  categorisation that the plan puts in phases 2-3. A one-line status header would resolve that.
- **Evidence:** `src/engine/control/first-person/collision/KinematicMover.js`,
  `src/engine/control/first-person/DESIGN_COLLISION.md`,
  `src/engine/physics/narrowphase/compute_penetration.js`, and REPORT GAP-009 (where I named the
  class and moved on). Recorded in phase 6, after review. See D-070.

### GAP-022: `KinematicMover` has no moving-platform support, and does not return enough for a consumer to add it

- **Needed:** a character standing on a rising lift, a moving walkway or a swinging door goes with
  it. Q3 does this in `G_MoverPush`, which is one of the two halves of `func_plat`, `func_door`
  and `func_train` being usable at all; the other half is that they block you.
- **meep offers:** nothing, in either direction. `DESIGN_COLLISION.md`'s five-step sequence —
  recover → slide → stairs → ground → settle — has no platform step, and neither the shipped
  phases nor the roadmap mentions one. The gap is not just the feature: `move()` returns
  `{hit, grounded, groundNormal}`, so the consumer is told *that* they are on a walkable surface
  and never *what* they are on. Every ingredient for writing the carry yourself — the ground
  body id, its velocity, its delta since last frame — is inside `_categorizeGround` and none of
  it comes back out.
- **Workaround:** `carryDisplacement` in `src/game/Movers.ts`, ~50 lines, about an hour. It runs
  outside the solver, after the movers have moved and before the next solve, and re-derives the
  rider test from Q3's own rule: horizontally inside the mover's box, and feet within a band
  above its top. It works because the port already keeps a full mover simulation of its own for
  Q3's door and plat state machines, so the displacement is known; a consumer whose platforms are
  ordinary kinematic bodies driven by an animation would not have that and would have nothing to
  work from.
- **Severity:** minor for this port, major for the solver's stated positioning. It is minor here
  only because the port had a parallel mover simulation to read from. `DESIGN_COLLISION.md`
  benchmarks the design against Jolt's `CharacterVirtual` and Source's
  `TryPlayerMove`+`CategorizePosition`, and both of those carry the character: Jolt exposes
  `GetGroundBodyID`/`GetGroundVelocity` and Source's `CategorizePosition` records
  `m_hGroundEntity`. A kinematic character solver that cannot stand on a lift is not finished,
  and every 3D game with a lift in it needs this.
- **Suggested fix:** the cheap half first — put the ground body on `MoveResult` (`groundBody`, or
  the id, next to `groundNormal`). `_categorizeGround` already has it and dropping it is the only
  reason a consumer cannot solve this themselves. The full half is a platform step between ground
  and settle: if the ground body moved since last frame, apply its delta to the character before
  the next recover.
- **Evidence:** `src/engine/control/first-person/collision/KinematicMover.js` (`MoveResult`,
  `_categorizeGround`), `src/engine/control/first-person/DESIGN_COLLISION.md` §4 and the phase
  list; workaround at `src/game/Movers.ts::carryDisplacement`, exercised end to end by
  `test/player-controller.test.ts` ("lets a plat carry the player standing on it"). Found in
  phase 7 while writing that test; see D-075.

### GAP-023: which way a decal points is a convention, and it is written down where nobody looks

- **Needed:** paint an impact mark on the surface a bullet just hit. The port has the surface, the
  trace normal and meep's `Decal`; all that is left is to orient the projection volume.
- **meep offers:** the facility, and it works. A `Decal` plus a `Transform` is the whole API, the
  system acquires its own image loader, the atlas reference-counts by URL so a thousand identical
  bullet holes pack one patch, and the composite writes albedo, normal, roughness, metalness and
  emission into the G-buffer before anything is lit. Nothing here is missing. What is missing is
  one sentence about **which local axis a decal projects along**, in either of the two places a
  consumer touches: `Decal`'s docblock describes what a decal is and lists eleven fields, and
  `DecalSystem3`'s explains the G-buffer design, the every-frame record rebuild and why decals
  never reach transparent surfaces. Neither says +Z, and neither says the surface faces the other
  way.

  It *is* written down. `chunk_decal_surface_frame` states it in the first line of its docblock,
  explains that the projection direction and the surface normal are opposites, names the two call
  sites in the engine's own game that establish the convention, and says outright that getting the
  sign backwards "rejects every decal in the game, silently". That is a genuinely excellent piece
  of documentation. It is in a WGSL code chunk, four directories below the component, and it is
  read by someone debugging the shader — which is to say, after.
- **What the failure looks like:** nothing. Not a warning, not a black quad, not a decal in the
  wrong place. `outward` is `-axis_z`, the fade is
  `smoothstep(0.35, 0.6, dot(face_normal, outward))`, an inverted projector scores exactly -1, and
  the composite's per-pixel loop `continue`s. Every CPU-side observable reports success: the entity
  is linked, `DecalSystem3.decals` has the entry, the texture resolves, `record_count` counts it,
  and `records` holds a well-formed matrix. This port shipped it that way through two phases and
  counted it in its own status table.

  The fade cannot warn, and that is a design consequence rather than an oversight: reaching zero is
  also how a decal grazing a wall is skipped, so "fade is zero" is a normal condition, not an
  error. Anything that fires here would fire constantly in ordinary use.
- **Workaround:** one negation, once you know. `_lookRotation(-nx, -ny, -nz, ...)`.
- **Severity:** minor. The cost is confidence rather than hours — the fix is a character — but it
  is the fifth member of the class item 3 names, and the only one where the engine had already
  written the answer down. That is what makes it the useful one: the gap is not knowledge, it is
  *placement*.
- **Suggested fix:** two lines of JSDoc on `Decal`, saying the component's `Transform` is the
  projection volume, that it projects along its local +Z, and `@see chunk_decal_surface_frame`.
  A `@see` on `DecalSystem3.link` would cost nothing either. Worth considering as well: the old
  forward-plus path used local **+Y** as the decal axis (`FP_SHADER_CHUNK_APPLY_DECALS`), so
  anyone arriving from it carries a convention that is now wrong on a different axis, with the
  same silence.
- **Evidence:** `src/engine/graphics3/decal/chunk_decal_surface_frame.js`,
  `src/engine/graphics3/decal/shader_decal_composite.js` (the `if (fade <= 0.0) { continue; }`),
  `src/engine/graphics/ecs/decal/v2/Decal.js`, `src/engine/graphics3/DecalSystem3.js`,
  `src/engine/graphics/render/forward_plus/materials/FP_SHADER_CHUNK_APPLY_DECALS.js`. Port side:
  `src/client/Effects.ts::mark`, `test/first-person.test.ts`, D-079. Found in phase 7, by being
  asked why there were no bullet holes.

### GAP-024 (closed in 3.14.3): a component-based application cannot turn on the two renderer features 3.3.0 shipped for it

- **Status: closed.** `GraphicsEngine` (the renamed `GraphicsEngine3`) now exposes
  `get renderer()` — `GraphicsEngine.js:105`. All three things this entry wanted are reachable
  through it: `feature_ssr_enabled`, `indirect_lighting_mode`, and a renderer to hand
  `brick4_bake_for_scene`. The facade's docblock admits it in those terms and does not pretend the
  line was not crossed: it is "the third, and much the widest: it hands the renderer straight out,
  so everything the other two are shaped to avoid is reachable through it. It is an escape hatch
  for callers that have no other route, not a migration target". So the answer went the other way
  from the fix suggested below — an escape hatch rather than two forwarded properties — and the
  entry closes either way, because the phase's lighting half is no longer blocked on reach. What
  survives is the second finding at the bottom of this entry: SSR and Brick4 are still
  alternatives rather than a stack.
- **Needed:** `feature_ssr_enabled = true`, and `indirect_lighting_mode = ShadeIndirectLightingMode.Brick4` so a scene reads the volumetric lightmap it has been given. Also `brick4_bake_for_scene({scene, renderer, ...})`, which takes a renderer as an argument.
- **meep offers:** all three, on `Renderer`. `GraphicsEngine3` constructs one privately (`GraphicsEngine3.js:572`) into a `#renderer` field and, by an explicit and well-argued design decision, never hands it out — its own docblock names the absence and counts the 44 callers a getter would have had. The sanctioned way in is a `RenderExtension`, whose `record(frame)` receives a `FrameContext` carrying `graph`, `view`, `phase` and `resolution` and no renderer; `GPUViewContext` exposes `camera` and `scene` and no renderer either. `EngineHarness.bootstrap({configuration})` configures the engine, not the renderer. No shipped system holds one: every one of them goes through an extension.
- **Workaround:** none that is not a rewrite. An application can construct its own `Renderer` — the class is exported — and drive the same `Scene` through it, which would make the *bake* reachable. It would not make the *display* reachable, because the frame is drawn by the renderer inside the facade, and replacing that means abandoning `GraphicsEngine3` and with it `ShadedGeometrySystem3`, `LightSystem3`, `MeshSystem3`, `DecalSystem3`, `ParticleEmitterSystem3` and `AnimationSystem3`, all of which take the facade. Not attempted. The phase's lighting half is cut.
- **Severity:** major
- **Suggested fix:** two settable properties on `GraphicsEngine3`, forwarded to the renderer the way `set_environment_map` already is. That is the shape the objection is already answered in — the facade's rule is that it hands out no renderer, not that it exposes no renderer *settings*, and `set_environment_map` proves the distinction is workable. The bake needs more thought, but a `graphics.bake_volumetric_lightmap(scene, options)` returning the binary would be the same move.
- **Evidence:** `node_modules/@woosh/meep-engine/src/shade/renderer/Renderer.js:168-170`, `src/engine/graphics3/GraphicsEngine3.js:64-93`, `src/shade/renderer/extension/FrameContext.js`, `src/app/main.ts:157-233`

**This is the sharpest version of a good decision costing something.** `GraphicsEngine3`'s docblock is one of the best pieces of writing in the package: it names what it refuses to expose, says how many callers the refusal costs, and explains why a facade that hands out its renderer is not a facade. Everything in it is right. And 3.3.0 then shipped `VolumetricLightMap` — a component, in the ECS layer, whose entire purpose is to let an application carry a baked lightmap — while the setting that makes the renderer read it stayed on the other side of that line.

`VolumetricLightMapSystem3`'s own docblock says so, precisely and without embarrassment:

> What this does not do is turn Brick4 on. Which indirect-lighting technique a frame uses is the renderer's setting, and a scene in IBL or LPV mode never reads this buffer no matter what is in it. Uploading a lightmap is necessary for Brick4 lighting and not sufficient for it.

That is an accurate description of a component that cannot be used for its stated purpose by the layer it was added to. Both halves were reasoned about carefully and separately, and the seam between them is where this port stopped.

**A second, smaller finding from the same read.** SSR and Brick4 are alternatives rather than a stack: `Renderer.js:768` runs the SSR pass only when the indirect mode is *not* Brick4, with a comment calling it a known limitation. The plan for this phase had them as successive improvements — enable SSR cheaply, then bake brick4 for the real gain — and that is not the shape they have. Worth knowing before designing around it.

### GAP-025: the UI kit has no slider, and a settings screen is mostly sliders

- **Needed:** a bounded numeric control -- a field of view between 60 and 130 in steps of 1, a render scale between 0.5 and 2 in steps of 0.05. The two most common controls on any graphics menu ever shipped.
- **meep offers:** `CheckboxView`, `DropDownSelectionView`, `ColorPickerView`, `ConfirmationDialogView`, a progress bar and a radial menu -- and no bounded numeric input at all. `view/elements/` has no range, slider, spinner or stepper, and neither does `view/common/`. The nearest thing in the package is `dat.GUI`, which `OptionsView` wraps and which does have one; it is a peer dependency for exactly that reason.
- **Workaround:** built one out of `EmptyView` and an `<input type="range">`, 40 lines including the two-way binding and the readout beside it (`src/client/ui/controls.ts`). Straightforward, because that is precisely what `CheckboxView` does with `<input type="checkbox">` -- 30 lines wrapping an input and binding an `ObservedBoolean`. The observation is that the same 30 lines for the *other* input type is not in the package.
- **Severity:** papercut
- **Suggested fix:** `SliderView({ value, min, max, step })` binding a `Vector1`, alongside `CheckboxView`. The engine already has `BoundedValue` -- a value with an upper limit, which `LabelView` has a formatter for -- so the model half exists and has no view.
- **Evidence:** `node_modules/@woosh/meep-engine/src/view/elements/`, `src/view/elements/CheckboxView.js`, `src/client/ui/controls.ts`

### GAP-026: `engine.options` is attached to storage before an application can put anything in it, and additions afterwards are silently transient

- **Needed:** persist a handful of graphics settings across reloads.
- **meep offers:** exactly the right machinery. `Engine` owns an `OptionGroup` at `engine.options`, `Option` serialises to JSON, `OptionGroup.attachToStorage(key, storage)` loads on attach and saves on every write, and `engine.storage` is an `IndexedDBStorage`. An application should have nothing to build.
- **The problem is one line of ordering.** `Engine.start()` ends with `await this.options.attachToStorage('lazykitty.komrade.options', this.storage)` (`Engine.js:630`), and `attachToStorage` binds the save hook by walking the options that exist *at that moment*:

  ```js
  return p.then(loaded => { ... group.fromJSON(JSON.parse(loaded)); })
          .finally(() => { group.traverseOptions(op => op.on.written.add(store)); });
  ```

  It never walks again. `EngineHarness.bootstrap()` awaits `start()`, so **every** option an application adds is added after that walk: it is not loaded, its writes are not saved, and nothing anywhere reports it. The root group is empty when the walk runs -- nothing in the engine populates it -- so on a stock engine the walk binds zero hooks and the feature is inert by construction.
- **Workaround:** an `OptionGroup` of the port's own, populated first and attached second, under the port's own key (`src/client/ui/Settings.ts`). Same machinery, same storage, right order. Ten minutes once the cause was found; the finding itself was a test that set a value, reloaded, and got the default back.
- **Severity:** major. A silent no-op on the engine's own persistence API, on the only path an application can take to it.
- **Suggested fix:** either bind the hook on `addChild` rather than by traversal, or expose the attach so an application can call it after populating -- or both, since the second is the fix for load ordering and the first is the fix for late additions. A one-line assertion that the group is non-empty at attach time would have turned this from a silent failure into a startup warning.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/Engine.js:241,630`, `src/engine/options/OptionGroup.js:attachToStorage`, `src/client/ui/Settings.ts`, `test/settings.test.ts`

### GAP-027 (partly closed in 3.14.3): `pixelRatio` has an `onChanged` signal and nothing subscribed to it

- **Status: partly closed.** The second half of this entry — "...which an application cannot reach
  either", the complaint that `internal_resolution_scale` is behind a facade that hands out no
  renderer — is closed by the `renderer` getter that closes GAP-024. A settings screen can now
  reach the property the engine's own playground drives, through a sanctioned accessor rather than
  by reaching around the facade into `dynamic_resolution`'s closures. The first half stands
  unchanged: the constructor still binds `viewport.size.onChanged` and nothing else
  (`GraphicsEngine.js:241`), so writing `pixelRatio` still does nothing until a resize.
- **Needed:** a render-scale setting -- write `graphics.pixelRatio` and have the picture change.
- **meep offers:** `GraphicsEngine3.pixelRatio` is a public `Vector1`, and `updateSize()` reads it (`const pixel_ratio = this.pixelRatio.getValue()`) to size the drawing buffer. A `Vector1` raises `onChanged` on every write.
- **The gap:** the constructor binds `this.viewport.size.onChanged.add(this.updateSize, this)` and nothing binds `pixelRatio.onChanged`. So writing the ratio changes nothing until the window happens to be resized, which on a full-screen game is never. The first symptom is a setting that appears to do nothing and then works perfectly the moment the window is dragged.
- **Workaround:** call `graphics.updateSize()` after writing the ratio — and then discover BUG-11, which is that `updateSize` throws for any ratio that is not a whole number. **Between the two, `pixelRatio` has no working use.** The port's render scale is `Renderer.internal_resolution_scale` instead, which floors internally, takes any positive number, and is upscaled back by the renderer's own TAA/NSS rather than by the browser stretching a smaller canvas — a better answer on quality grounds as well, and the one the engine's own playground presents as a percentage slider labelled "Scale" (`shade/playground/main.js:2637`).
- **...which an application cannot reach either.** `GraphicsEngine3` hands out no renderer, and the only reference to that property outside `Renderer` is the pair of closures the facade assigns into the resolution controller (`GraphicsEngine3.js:260-262`). They are public properties on a public object, so calling `graphics.dynamic_resolution.set_scale(v)` is an API call rather than a monkey-patch — but they are the controller's plumbing, and using them as a settings screen's setter is reaching around a facade that deliberately hides what is behind them. It also makes the manual scale and the adaptive controller alternatives, since both write the same number; the menu greys each one out for the other.
- **Severity:** papercut on its own; major together with BUG-11, because the pair removes the only sanctioned route to a resolution setting.
- **Suggested fix:** one more `bindSignal` beside the one that is already there — both quantities feed the same computation and only one of them is live. And, separately, a `render_scale` property on the facade, forwarded to `internal_resolution_scale` the way `set_environment_map` is already forwarded. That is the same shape GAP-024 asks for and would settle both. *(3.14.3 settled the reach half of both, by exposing the renderer outright rather than by forwarding a property. A named `render_scale` would still be the better surface for a setting; the escape hatch means an application is no longer blocked without one.)*
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/graphics3/GraphicsEngine3.js:209,227,260-262,691-693`, `src/shade/renderer/Renderer.js:394-435`, `src/client/ui/graphics.ts`, `test/settings.test.ts`

### GAP-028: `EngineHarness.addFpsCounter` returns nothing, so the panel it adds cannot be turned off

- **Needed:** a "frame-rate counter" toggle in the menu, which is `cg_drawFPS` and is on every graphics menu.
- **meep offers:** `addFpsCounter(engine)` -- it builds a `Stats`, subscribes it to `postRender`, wraps `stats.domElement` in an `EmptyView` and adds it to the view stack. All four steps are right and all four are private to the function: it returns `undefined`, and neither the view nor the `Stats` is reachable afterwards.
- **Workaround:** read `viewStack.children.length` before the call and take the child that appeared, checking that exactly one did (`src/client/ui/frameRateCounter.ts`). It works and it is obviously a workaround; if the helper ever adds two views the port turns the setting off rather than guessing.
- **Severity:** papercut
- **Suggested fix:** `return view`. One word.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/EngineHarness.js:132-147`, `src/client/ui/frameRateCounter.ts`

### GAP-029: `Engine.storage` is typed as the browser's `Storage`, which is a different class with a different API

- **Needed:** call `engine.storage.load(key, resolve, reject)`.
- **meep offers:** an `IndexedDBStorage extends Storage`, where `Storage` is meep's own `engine/save/Storage.js` -- `load`, `store`, `list`, `remove`, `contains`, and the binary and promise variants. That is what is there at runtime.
- **The gap:** `Engine.d.ts` declares `storage: Storage` and imports nothing called `Storage`, so TypeScript resolves it to the **DOM lib's** `Storage` -- the type of `localStorage`. This is the failure mode of GAP-001 that does not announce itself: the name resolves, to a real and completely different interface. `engine.storage.getItem('x')` typechecks and throws at runtime; `engine.storage.load(...)` is a compile error against a method that exists.
- **Workaround:** a structural interface for the two methods used, and one cast at the call site with a comment saying why.
- **Severity:** minor, and worth separating from GAP-001's 544 unresolved names because those *fail*. This one succeeds, wrongly.
- **Suggested fix:** the missing import. More generally: a generator check that flags a JSDoc type name which resolves to a global rather than to something in the file, since that is the subset of GAP-001 that cannot be caught by compiling the declarations.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/Engine.d.ts:92-94`, `src/engine/save/Storage.d.ts`, `src/app/main.ts`
### GAP-030: Shade's lights are spheres and the ECS light is a point, with no field for the difference

- **Needed:** a light source with a size. Not a cosmetic nicety -- it is the difference between a light fixture and a delta source, and the renderer already draws the former.
- **meep offers:** all of it, one layer down. `shade/renderer/light/model/Light.js:34-37` carries `radius = 0`, documented as "how big is the light source, used for area lighting calculations", and three separate parts of the shading path read it: `chunk_light_sphere_distance_attenuation` caps the inverse-square falloff at `1 / r^2` inside the source instead of running to its 1 cm floor; `chunk_re_direct_physical.js:47-56` takes `sin(theta_source)` from it, bends the specular lobe to the representative point on the sphere and widens roughness by the source's solid angle; and the same value drives the soft-horizon wrap that replaces `saturate(N.L)` at the terminator, and the SDF shadow tracer's penumbra. `make_sunlight` sets it (`0.006475`, the sun's angular radius) on the light it builds, so the engine's own sun has a size.
- **The gap:** the ECS `Light` component has no counterpart. It carries `color`, `intensity`, `angle`, `penumbra`, `distance`, `maxShadowDistance` and `castShadow` and nothing for extent, so `apply_light_properties` (`graphics3/LightSystem3.js:199-210`) has nothing to copy and every light an application creates through the ECS reaches the GPU at `radius = 0`. Which is to say: **an application that uses the component layer cannot produce anything but delta sources**, and the sphere-light path -- which is the good half of the renderer's direct lighting -- is unreachable from it. The engine's own `make_sunlight` does not have this problem because it is not a component.
- **What it looks like:** exactly what a delta source looks like. A ceiling panel lights the ceiling it hangs from as though all of its output came from a marble a couple of centimetres across; every glossy surface gets a mirror-sharp highlight; the terminator is a hard edge; and a shadow-casting sun draws every shadow in the level with zero penumbra. It reads as "the lighting is harsh", which is a description of a picture rather than of a bug, and that is why it survives.
- **Workaround:** reach past the component. `Scene.lights.elements` is public, so a pass over the collection after the entities are built can write `radius` on Shade's own lights -- 83 lines of it, including the position match back to the source data, in `src/client/map/lightVolume.ts`. It works, and it is a workaround in the strict sense: the association between an ECS light and Shade's is private to `LightSystem3`, so the pass has to rebuild it from position, and it has to invalidate the collection by hand afterwards because a light changed in place does not. **And it does not generalise.** The second consumer to want the field was the per-weapon muzzle flash (D-115), where a shotgun's blast is a hand-sized ball of fire and a railgun's is a slit; a pass that rebuilds the association from position is affordable once at load and not for a light that is created per shot and moves every frame, so that table ships without the column it most wanted.
- **Severity:** minor. Cheap to work around once found; the cost is that it is not findable. Nothing reports it, the picture is plausible without it, and the feature it silently disables is one of the reasons to want this renderer.
- **Suggested fix:** one more field on the component and one more line in `apply_light_properties`. `radius = new Vector1(0)` beside `distance`, added to the `observed_properties` list that already follows the other six -- the same shape as every property there, defaulting to today's behaviour. A second, smaller thought: `Light.js`'s `distance` is documented as "maximum extents of influence" and Shade's `radius` is the source's own size, and the two names have swapped meanings between the layers (`FPLightBinding` sets the *Forward+* `PointLight.radius` from `distance`). Whatever the field is called, it is worth saying which is which in one place.
- **Evidence:** `node_modules/@woosh/meep-engine/src/shade/renderer/light/model/Light.js:30-37`, `src/engine/graphics/ecs/light/Light.js:16-58`, `src/engine/graphics3/LightSystem3.js:118-137,199-210`, `src/shade/renderer/shader/chunk/light/io/chunk_light_sphere_distance_attenuation.js`, `src/shade/renderer/shader/chunk/material/chunk_re_direct_physical.js:44-70`, `src/shade/renderer/light/make_sunlight.js:15-20`, `src/client/map/lightVolume.ts`, `src/client/map/loadMap.ts`, `src/client/muzzleFlash.ts`


### GAP-031 (moot since 3.75.0): the baked probe field reaches the simulator and not the renderer that exists to play it

- **Status:** moot at 3.75.0. meep removed the baked acoustics outright -- `AcousticProbeField`'s system, `ProbeReverbRenderer` and the bake -- in favour of `GPUAcousticSystem`, which traces the room live on the GPU. The workaround went with them; see D-208.
- **Needed:** load a baked `AcousticProbeField` and hear the room it measured.
- **meep offers:** every part. `AcousticProbeField` is a serializable component, `AcousticProbeFieldSystem` links it, `configureAcousticSimulation` registers that system, and `ProbeReverbRenderer` renders per-band RT60 into a crossfaded convolver pair driven from the listener each frame by `AudioEmitterSystem.update`.
- **The gap:** the two halves are never introduced. `AcousticProbeFieldSystem.link` calls `simulator.setProbeField(field)` and stops; `ProbeReverbRenderer` has its own `setProbeField` and nothing calls it. So the documented route -- attach the component, pass a `probeReverb` to `configureAcousticSimulation` -- wires the field into the half that only uses it for corner-leak pathing, and leaves the half that plays the reverberation with `#probeField === null`, whose `update` returns immediately. Attaching a field and getting silence is the default outcome, and there is no warning: the renderer is running, connected and correct, over no data.
- **Workaround:** call `probeReverb.setProbeField(field)` by hand next to `attachProbeField` (`src/app/main.ts`). One line, once found.
- **Severity:** minor mechanically, worse in effect -- the failure is silence in a subsystem whose correct output is also quiet, so there is nothing to notice.
- **Suggested fix:** have `AcousticProbeFieldSystem` hold the optional renderer and forward to it on link/unlink, the way `configureAcousticSimulation` already forwards the simulator into `AudioEmitterSystem`. It is the same one-object injection, at the one place that already knows a field arrived.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/sound/simulation/ecs/AcousticProbeFieldSystem.js:40-60`, `src/engine/sound/simulation/render/ProbeReverbRenderer.js:157-173`, `src/engine/sound/simulation/configureAcousticSimulation.js:34-48`, `src/app/main.ts`

### GAP-032 (moot since 3.75.0): the probe reverb has no send level and no impulse-response ceiling, so the honest wiring is full-wet and can allocate 11 MB mid-match

- **Status:** moot at 3.75.0, with GAP-031. Its replacement, `AcousticReverbEffect`, is a bus insert whose level is the simulation's and is corrected from a model of what its tail holds, so neither the send gain nor the RT60 clamp has anywhere to go; see D-208.
- **Needed:** mix a baked room reverberation in behind the dry signal, at a level.
- **meep offers:** `ProbeReverbRenderer`, documented to be fed by "sources / a sopra bus" sending "a post-fader copy" into its `input`. `SopraEngine.masterBusOutput` exists precisely to be that tap.
- **The gap, part one:** there is no send level anywhere in the path. The renderer's internal wet gains crossfade between silence and **unity**, so connecting a bus output to `input` as documented puts the whole mix through the convolver at full wet. Every tunable it does expose (`decayPower`, `crossfadeSeconds`, `changeThreshold`, `minDecay`) shapes the IR or the transition; none is "how much".
- **The gap, part two:** `reverbImpulseResponse` sizes its buffer from the RT60 with no cap -- `reverb_band_length` is `floor(decay * sampleRate)`. A probe measuring 8.06 s (`am_thornish`, and it is not a bug: that is Sabine for a hall that size behind hard surfaces) yields a 387,000-sample stereo `AudioBuffer` plus three `Float64Array` scratch bands the same length, about 11 MB, synthesised **on the main thread** every time the listener crosses into a probe cell whose decay differs by more than `changeThreshold`. That is a mid-match hitch triggered by walking.
- **Workaround:** one `GainNode` in front of `input` for the send level, and clamp the per-band RT60 in the bake tool rather than at load, so the shipped file holds what is played (`PROBE_MAX_RT60 = 3`; `src/client/Acoustics.ts`, `tools/bake-audio.ts`). At 3 s the clamp caught 758 of `am_thornish`'s 2,206 probes and 92 of `oa_dm1`'s 364.
- **Severity:** minor for the send level, moderate for the IR -- an application that ships a large reverberant map and never profiles a room transition will not find the second one, and the symptom is a stutter far from its cause.
- **Suggested fix:** a `sendLevel` on the renderer (or simply document that the caller supplies the gain), and a `maxDecaySeconds` the IR bake clamps to, defaulting to something a `ConvolverNode` is happy to run. A `Float32Array` scratch would also halve the transient allocation for free; the bands do not need double precision to be summed into a float32 channel.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/sound/simulation/render/ProbeReverbRenderer.js:110-135,215-227`, `src/engine/sound/simulation/render/reverbImpulseResponse.js:25-45`, `src/engine/sound/simulation/render/reverb_band_tails.js:19-21`, `src/app/main.ts`, `tools/bake-audio.ts`

### GAP-033: `configureAcousticSimulation` takes an `EngineConfiguration`, which an application driving the `EntityManager` does not have

- **Needed:** register the three acoustic systems and inject the simulator into `AudioEmitterSystem`.
- **meep offers:** exactly that, in one call, and it is the right seam to want -- a fourth system in a later release should arrive without the application editing anything.
- **The gap:** its first parameter is an `EngineConfiguration`, whose `systems` array is `@private` and which this port does not use; every other system here is registered with `await em.addSystem(...)` on the `EntityManager`, which is also what `EngineConfiguration.apply` eventually does. The one method the helper calls is `addManySystems`.
- **Workaround:** hand it a collector object with that single method and drain it into `em.addSystem` (`configureAcoustics`, `src/app/main.ts`). It needs one `as unknown as EngineConfiguration` cast, which is the same shape as GAP-013's.
- **Severity:** papercut.
- **Suggested fix:** type the parameter structurally -- `{addManySystems(...systems: System[]): void}` -- or return the systems and let the caller register them. The second is smaller and composes with both registration routes.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/sound/simulation/configureAcousticSimulation.js:34-48`, `src/engine/EngineConfiguration.js:88-111,160-181`, `src/app/main.ts`

### GAP-034: `SoundEngine.volume` is the only master fader in the graph and is invisible to TypeScript

- **Needed:** a master volume slider on the settings screen, and one that also brings the reverberation down.
- **meep offers:** the right node, in the right place. `SoundEngine`'s constructor builds a `GainNode`, keeps it as `this.destination`, wires it into a `DynamicsCompressor` and then the context destination, and installs a `volume` accessor over its `gain` with `Object.defineProperties`. Everything is downstream of it: `obtainSopra` passes `this.destination` as the sopra bus tree's output, and `ProbeReverbRenderer` is constructed against the same node, so the dry mix and the wet return both pass through that one gain. It is exactly the fader a settings screen wants.
- **The gap:** `SoundEngine.d.ts` declares `sopra`, `context`, `destination` and the four methods — the members assigned through `this` — and not `volume`, because the generator does not see a property installed by `Object.defineProperties`. So `sound.volume = 0.5` is a compile error against a property that exists and works. This is GAP-001's failure mode with a different cause and the same result, and it is worth separating because the fix is not "add the missing import": the declaration generator would have to read `defineProperty`/`defineProperties` calls in a constructor, or the class would have to use a `get`/`set` pair.
- **Why the obvious alternative is wrong**, and this is the part worth the entry: sopra's bus tree has a bus literally called `master`, `busGraph.setVolume('master', v)` typechecks, and it is **not** a master. The probe reverb's return joins below the tree, so a master fader on that bus takes the dry signal to silence and leaves the wet tail of every sound at full level — audible, and audible only in the reverberant rooms, which is the hardest kind of bug to be handed. The typed door leads somewhere plausible and wrong; the untyped one is correct.
- **Workaround:** a two-line structural interface (`{ volume: number }`) and one `as unknown as` at the call site, the same shape as GAP-029's (`src/client/ui/audio.ts`, `src/app/main.ts`).
- **Severity:** papercut on its own; minor together with the trap above, because the shape of the mistake is "reach for the thing that compiles".
- **Suggested fix:** declare it. `/** @type {number} */ volume;` beside `destination` would do, or convert the `defineProperties` block to a real accessor pair — the class is already an ES class and the block predates that. Separately, and worth more: a line in `SoundEngine`'s docblock saying which node is downstream of everything, since the answer is not the one called master.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/sound/SoundEngine.js:48-66,81-87`, `src/engine/sound/SoundEngine.d.ts:6-16`, `src/engine/sound/sopra/SopraEngine.js:126-133`, `src/engine/sound/simulation/render/ProbeReverbRenderer.js`, `src/client/ui/audio.ts`


### GAP-035: `KinematicMover` climbs a stair and does not say that it did

- **Needed:** Q3's `EV_STEP_4`..`EV_STEP_16`. `CG_StepOffset` leaves the eye behind the riser and slides it up over 200 ms, which is the difference between walking up a flight of stairs and being teleported up one four times a second. It is one of six offsets in `CG_OffsetFirstPersonView` and it is the one nobody can name and everybody notices.
- **meep offers:** the step-up itself, and it is good. `KinematicMover._tryStepUp` re-runs the horizontal move from the pre-slide position lifted by `stepHeight`, guards it with a forward clearance cast, commits only when it advances further than the plain slide, and restores the horizontal velocity so the controller does not read back a stall. The port gets Q3's `STEPSIZE` behaviour for one constructor argument.
- **The gap:** `MoveResult` is `{ hit, grounded, groundNormal }` and `move()` returns nothing else. Whether the explicit step-up ran, and how far it climbed, are local variables. A consumer that needs to know — for camera smoothing, for a footstep variant, for an animation, for a "you climbed something" sound — has to reconstruct it from the pose.
- **Why reconstruction is not free:** the thing a step has to be told apart from is a ramp, and both are "the origin went up while grounded". Q3 has no such problem: `PM_StepSlideMove` raises the event only when the plain slide was *blocked* and the step-up rescued it, so walking up an incline raises nothing. The port's test is that the rise exceeded what the steepest walkable slope could have produced over the same horizontal distance — `MIN_WALK_NORMAL` is 0.7, so the limiting ratio is 1.02 and the guard is 1.2. That is a heuristic standing in for a boolean the mover already computed and threw away, and it will be wrong at the top of a ramp that meets a flat.
- **Workaround:** ~10 lines in `PlayerController.recordView`, plus the two constants and the paragraph explaining them. Twenty minutes, most of it deciding what the ramp discriminator should be.
- **Severity:** minor. The feature works; the consumer guesses.
- **Suggested fix:** one more field on `MoveResult` — `stepUp: number`, zero when the explicit path did not run. It is already in scope at the call site. `landed`/`landingSpeed` are not on that object either, and the same argument applies to them: a controller that wants Q3's fall events has to diff `grounded` across calls, which this port also does.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/control/first-person/collision/KinematicMover.js:170-183,_tryStepUp`, `src/client/PlayerController.ts` (`recordView`, `STAIR_RISE_RATIO`), `src/client/viewOffset.ts` (`ViewKick.step`)

### GAP-036: a body created after the physics step has no snapshot for the step it was born on, and renders frozen for one

- **Needed:** a projectile that is smooth from the frame it appears. A plasma bolt is fired ten times a second and lives for a few hundred milliseconds; a rocket crosses a room in twenty steps. The first two steps are a large fraction of what anyone sees.
- **meep offers:** a complete producer/consumer pair. `PhysicsSystem.__interp_record` snapshots every awake `Interpolated` body at the end of its `fixedUpdate` and `InterpolationSystem` blends the last two ticks at the sub-step alpha. For a body that exists before the step, it is exactly right and costs the application nothing.
- **The gap:** the record pass walks `storage.awake_*`, which is the set of bodies that existed when `PhysicsSystem.fixedUpdate` ran. Game code runs *after* it — that is the correct order, the sim reads the solved poses — so a body spawned by game code is invisible to that tick's record. The log then holds one of the two ticks a blend needs. `InterpolationLog.interpolate` handles the missing half gracefully and correctly (`first = a ? offset_a : offset_b`), which is the right primitive behaviour and produces a bad picture: the entity is drawn at the *newer* tick for the whole of the following frame budget, so it jumps a full step's travel and then holds still for a full step. Measured at 165 Hz, four frames of a rocket parked at the muzzle.
- **Workaround:** put the missile on the application's own timeline instead. `PoseRecorderSystem` is registered last among the simulation systems and therefore snapshots the spawn pose on the birth tick, and `__interp_restore` does not filter by `sourceId`, so `PhysicsSystem` still restores the authoritative pose before it integrates. One word at the call site, and about an hour to work out which word.
- **Severity:** minor, and sharp-edged: the failure is invisible in any test that does not sample between fixed steps, and it looks like a rendering problem rather than a bookkeeping one. It was reported by a player as "projectiles move with jerks", alongside a much larger camera problem with the same description.
- **Suggested fix:** record a body's pose when it links, not only at the end of a step it was awake for. `PhysicsSystem.link` already has the transform and the component; writing that pose into the current tick's page — or, more simply, letting `__interp_record` iterate bodies linked *this* tick as well as awake ones — closes it without any application-side knowledge. Failing that, a sentence in `InterpolationSystem`'s docblock saying that an entity created after the producer's own update will blend from one snapshot for a step would have saved the hour.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/physics/ecs/PhysicsSystem.js:__interp_record`, `src/engine/interpolation/InterpolationLog.js:511-532`, `src/client/Arena.ts:projectileSpawned`, `test/interpolation.test.ts`

### GAP-037: system ordering is a derived score, and the one lever on it is silently zero-valued for a component nothing else reads

- **Needed:** the camera entity's `Transform` written before `CameraSystem3` copies it onto Shade's camera, so that a pose computed at render rate is the pose the frame is drawn with. A pose written after it is a frame late, which is the first half of D-081 and reads as the gun swinging behind the view.
- **meep offers:** `updateExecutionOrder`, which sorts by a score derived from each system's declared component access. It is a good design: a system says what it touches and how, and the scheduler works out that writers go before readers without anybody writing an ordering down. `System.components_used` and `ResourceAccessSpecification` are the whole of the vocabulary and they are clear.
- **The gap is in the arithmetic rather than the design.** `scoreSystem` weighs each referenced component by `attached_edge_count` — the **incoming** edges on the component dependency graph — times 4 for Create, 2 for Write, 1 for Read. `computeSystemComponentDependencyGraph` draws an edge from each component a system *writes* to each one it *reads*, within that one system. So a system that reads `Camera` and writes `Transform` contributes exactly one edge, `Transform → Camera`, and gives `Transform` an in-degree of zero from its own declaration. Twice zero is zero: the `Write` that was supposed to be the lever contributes nothing at all, the score ties with a pure reader's, and `Array.prototype.sort`'s stability hands the decision back to registration order.
- **What makes it a trap rather than a puzzle:** it depends on *other systems' declarations*. In the shipping application the ordering came out right — `PhysicsSystem` writes `RigidBody` and reads `Transform`, which lends `Transform` the incoming edge this system's own declaration did not — so a correct arrangement was resting on a system it has nothing to do with. It was found by writing the ordering test against a two-system rig, where it ties and fails. The fix is to declare `Camera` for write as well, which is honest (the lens is written through it) and puts an edge in each direction; but "declare one more thing you also write" is not a diagnosis anyone reaches without reading `computeSystemComponentDependencyGraph`.
- **Workaround:** declare both components for write, and pin the resulting order in a test. Ten minutes to write, an hour to understand.
- **Severity:** minor, verging on major for the class of bug it produces: an ordering that is right by accident degrades into a one-frame lag, and a one-frame lag on a camera is not something a test that reads final values can see.
- **Suggested fix:** either score a `Write` by something that cannot be zero — the number of *other* systems referencing the component would do — or expose an explicit ordering constraint (`runs_before` / `runs_after`) for the cases where an application knows something the graph cannot derive. A worked example in the docs of "I need to run before this engine system" would be worth as much as either.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/ecs/EntityManager.js:227-250`, `src/engine/ecs/system/computeSystemComponentDependencyGraph.js`, `src/app/systems.ts` (`ViewSystem.components_used`), `test/interpolation.test.ts`

### GAP-038: nothing is replicated into existence — an entity can be *introduced* by a pushed snapshot, and never removed

- **Needed:** a rocket. A player fires, an entity appears on the host, and every client sees it appear. This is the most ordinary thing a networked shooter does.
- **meep offers:** a complete replication stack — `NetworkIdentity` marks an entity, `NetworkSystem` allocates it a peer-shared `network_id`, INITIAL_SYNC ships the whole world to a joining peer, and per-frame `ReplaceComponent` actions carry mutations. The join half is genuinely complete: `NetworkSession.#apply_initial_sync` creates a local entity for any `network_id` it does not know, so a client that starts empty ends up holding the host's whole world.
- **The gap is everything *after* that.** `ReplaceComponentAction.apply` opens with `const local = executor.slot_table.entity_for(this.network_id); if (local < 0) return;` — a silent return for an entity the receiver has never heard of. `STATE_BURST` (the recovery path) walks entities that already exist. There is no CREATE or DESTROY packet type in `NetworkPacketType`, and no signal a receiver could hang a factory off. So a `NetworkIdentity` attached on the host after a client has joined is, to that client, an entity that does not exist and never will — and the host is told nothing, because a silent return is not an error.
- **Re-measured on 3.15.0, and the shape is narrower than this entry said.** The register read as though every networked thing must pre-exist. Two of the three cases were tested rather than assumed (D-194):

| the host does this, to a client already connected | result |
|---|---|
| creates an entity and publishes it for ninety frames | **never arrives** — `entity_for` stays -1, silently, exactly as below |
| creates an entity and pushes a fresh INITIAL_SYNC | **arrives**, with its data |
| destroys the entity and pushes a fresh INITIAL_SYNC | **the client keeps it** |

  So there *is* a way to introduce an entity to a connected peer: `NetworkPeer.send_initial_sync` is public, and `NetworkSession.#apply_initial_sync` walks the wire format by hand rather than using `snapshotter_apply` **specifically so that a slot which is already allocated does not throw** — re-sync is a case the engine anticipated and the docblock says so. What has no answer at all is removal: a snapshot only creates entities the receiver does not know, so an entity the host has destroyed lives on every client for ever. Two costs come with the push: it is a whole-world snapshot per join per peer, and it overwrites the peer's session token (`#peer_session_tokens` is `#`-private), so a later resume degrades to a fresh sync.
- **What this port does now (D-194).** Players are created when somebody arrives and destroyed when they leave: a pushed INITIAL_SYNC introduces them, and an application-level `PlayerLeft` action takes them away, because the host cannot. Missiles and items are still pools, and correctly so — they are a *fixed* population, the same count on both peers in the same order, which is what makes their network ids line up by construction. The workaround below therefore survives for the half of the problem it was actually needed for.
- **Workaround (as filed, and still what missiles and items do):** pools. Sixteen player slots, sixty-four missile slots, one entity per map item, one per mover and one match entity, all built before `session.start()` returns, all present in the INITIAL_SYNC every joining client gets. A rocket is a pool slot whose `active` byte goes to 1, not an entity that appears; a `generation` counter rides beside it so a client blending between two ticks can tell a reused slot from a rocket that teleported. The pool is sized by the worst case — a plasma gun at ten rounds a second with a ten-second fuse tops out near a hundred in flight if nothing it fires ever hits anything, and 64 is the judgement made against that.
- **Severity:** major, and structural rather than annoying. It decides the shape of the game code: every system that would naturally spawn has to be rewritten around a fixed table, the table's size becomes a balance decision, and a pool that runs out silently drops the shot. It also costs bandwidth — sixteen player slots are published whether sixteen people are playing or not — and it costs a subtle correctness property, because a pool slot has a history and a fresh entity does not.
- **Suggested fix, and the second half now matters more than the first:** a spawn action alongside `ReplaceComponentAction`, carrying `network_id` plus the initial component set, applied by the same `#apply_initial_sync` walk that already exists and already does exactly this work for the join — **and a despawn to go with it**, because a consumer can already fake the spawn with a pushed snapshot and cannot fake the despawn with anything. Failing that, an `onUnknownEntity` signal on the replicator would let an application supply a factory instead of losing the packet. Failing *that*, a sentence in `NetworkSession`'s docblock — "entities must exist on every peer before they can be replicated to; there is no spawn replication" — would have saved a day, because the join path working perfectly is what makes the absence invisible.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/network/NetworkSession.js` (`#make_replace_component_action_class`, `apply`, `#apply_initial_sync`'s re-sync note), `orchestrator/NetworkPeer.js` (`NetworkPacketType`'s thirteen entries, `send_initial_sync`), `src/server/Host.ts` (`buildPools`, `addPlayer`, `removePlayer`, `pushSnapshot`), `src/client/net/NetClient.ts` (`watchForPlayers`, `reapPlayer`), `src/net/actions.ts` (`PlayerLeft`), `src/net/protocol.ts` (`MAX_MISSILES`), D-194

### GAP-039: `onLocalSim` re-runs under rollback and its docblock asks for idempotence a game cannot give

- **Needed:** the server's per-frame game logic — bots think, projectiles age, items respawn, players die and come back — run once per frame, in the frame the netcode is currently simulating.
- **meep offers:** exactly the right seam. `ServerAuthoritativeServer.onLocalSim` fires inside `#replay_frame`, after every input for that frame has been applied and *before* the action-log frame is closed, which is the only window in which a server-originated mutation can be recorded. `SimActionExecutor.execute` writes into `ActionLog.current_buffer()` unconditionally and that throws `no frame is open` outside it, so this is not merely the convenient place, it is the only legal one.
- **The gap is what the docblock then asks for:** "the local sim should be idempotent under repeated application (because it may run many times under rollback)". A game's world step is the one thing that cannot be. A bot's behaviour tree advances, a missile moves, an item's respawn timer fires, a player's two-second death clock ticks. Run it twice for the same frame and the match is a different match; run it four times, as a four-frame rollback does, and it is four different matches. There is no "replay" flag on the signal, no way to ask the orchestrator whether this frame is being re-simulated, and `current_sim_frame` is not published until after the whole replay loop finishes — so the handler cannot even tell.
- **Workaround:** the application keeps its own high-water mark. `Host.onLocalSim` returns immediately unless `frame > simulatedThrough`, so the world step runs only for the newest frame in a replay window; the older frames get their state back from the historical `ReplaceComponent` records the log already holds, which is the mechanism the rewind is built on anyway. The cost is real and worth naming: a client input that arrives late is applied to the frame it belongs to, but resolves against a world the host has since moved on — a bot standing where it now is, not where it was. For a 60 Hz host with a four-frame input buffer that is at most 67 ms of staleness on the *non-player* half of the world, and Q3 vanilla has no better answer.
- **Severity:** major. The docblock's advice is not achievable by the class of application the orchestrator is for, and following it literally is impossible rather than merely expensive — so every consumer will invent the same high-water mark, and the ones that do not will have a match that quietly diverges under load, which is the failure mode with the longest debugging tail there is.
- **Suggested fix:** pass a second argument — `onLocalSim.send2(frame, is_replay)` — which the orchestrator already knows (`replay_start <= committed_top` decides it) and which costs one boolean. Or expose `sim_frame` before the replay loop so a handler can compare. Either turns a paragraph of advice into a fact the handler can act on.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/network/orchestrator/ServerAuthoritativeServer.js:232-246` (the docblock), `:350-392` (`tick`), `:410-470` (`#replay_frame`), `src/server/Host.ts` (`onLocalSim`, `simulatedThrough`)

### GAP-040: ownership is decided at attach time and never travels, so a client owns the whole world until it says otherwise

- **Needed:** a client that predicts its own player and interpolates everybody else's. That split is the entire client-side model and the engine implements both halves.
- **meep offers:** `NetworkIdentity.owner_peer_id`, and a facade that reads it at exactly the right moments. `#on_identity_attached` puts every non-owned entity into `#remote_entities` — the set that gets blended at render time and normalized before simulation — and `OwnerAwareScope` uses it to keep a peer's own entities out of the stream sent to that peer.
- **The gap is that ownership is local knowledge presented as shared knowledge.** `#on_identity_attached` fills a negative `owner_peer_id` with *the local peer's own id*, which is right for a host spawning its own world and wrong for a client building the same pool: every entity a client creates is, by that default, owned by the client. INITIAL_SYNC does not correct it, and cannot — `NetworkIdentitySerializationAdapter`'s own docblock says the component "doesn't go on the wire" because it is a save-game adapter — so nothing on the join path ever tells a client which entities are the host's. The membership decision is also taken **once**, at attach, so a later write to `owner_peer_id` fixes the scope filter and does not fix `#remote_entities`.
- **What it costs, measured.** Two failures, neither of which names its cause. Nothing is interpolated, because `#remote_entities` is empty. And the client's outbound stream carries everything: the replicator logs every action it *applies* into the local action log — correct, the client's own rewind needs those records — and `flush_outbound` then packs that same log for every peer, so with the default `AlwaysRelevantScope` a client returns the host's entire state stream to the host a few frames stale, and the host applies its own state to itself. Observed: the host's player slot teleported 64 units downward on the first echoed frame and then fell out of the level, with the client's numbers arriving as the host's authority. It reads as a physics bug for as long as you let it.
- **Workaround:** set `owner_peer_id` explicitly *before* attaching each `NetworkIdentity` — the host for everything except this client's own slot — and set `OwnerAwareScope` on the client's replicator after `start()`, which the engine documents only for the server side and which is exactly as necessary on the client.
- **Severity:** major. Both symptoms are silent, neither points at ownership, and the defaulting rule is documented as a convenience ("`-1` means the local peer") rather than as the decision it actually is.
- **3.14.6 makes the symptom visible, which is half the problem.** `NetworkSession.remote_entity_count` exposes the size of `#remote_entities`, and its docblock names this failure exactly: zero on a connected client that has received a snapshot "means nothing will be interpolated and the client is about to send the host its own state back". That is the observability this entry asked for and did not expect to get. The defaulting rule itself is unchanged, so the workaround stays -- but a client that gets it wrong can now be *caught* rather than deduced from a host teleporting 64 units downward.
- **Suggested fix:** carry `owner_peer_id` in INITIAL_SYNC — the snapshot already walks every replicated component for every entity, and this is two bytes per entity on a packet that is sent once per join. Failing that, say in `replicate`'s or `NetworkSession`'s docblock that a client must assign ownership itself before attaching, and that `OwnerAwareScope` belongs on both ends.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/network/NetworkSession.js` (`#on_identity_attached`, `#apply_initial_sync`), `src/engine/network/ecs/serialization/NetworkIdentitySerializationAdapter.js` (the "not for the replication stream" note), `src/engine/network/replication/ScopeFilter.js` (`OwnerAwareScope`), `src/client/net/NetClient.ts` (`identityOwnedBy`, `wireScope`)

### GAP-049: the physics queries read a pose by index and their published types say `{x, y, z, w}`, so a wrong call compiles and returns "nothing hit"

- **Needed:** a box sweep and an overlap against the level, which is every trace this port makes. `PhysicsTrace` is the whole collision backend behind `pmove`, and `DamageQueries.clientsInRadius` is `G_RadiusDamage`.
- **What changed in 3.16.0.** `shape_cast`, `overlap_shape` and `KinematicMover.move` moved to reading their pose arguments *by index* -- `rotation[0]`, `position[1]`, `v3_write(position, x, y, z)` -- as part of the `Transform64` migration, where a transform's translation and rotation are `Float64Array` views rather than objects. That is a reasonable change and the right direction.
- **The JSDoc and the generated `.d.ts` did not move with the code.** `shape_cast.js` still says `@param {{x:number,y:number,z:number,w:number}} rotation`, and `shape_cast.d.ts` still declares that object type; `overlap_shape` says the same for both `position` and `rotation`. `KinematicMover.move`'s declaration still says `position: Vector3` while its body indexes and `v3_write`s through it -- there the JSDoc for `rotation` alone was updated, to `ArrayLike<number>`, so the two halves of one signature now disagree with each other.
- **The failure mode is the bad one.** An object literal satisfies the declared type, so it compiles; at runtime `rotation[0]` is `undefined`, the arithmetic goes to NaN, and a NaN comparison is false everywhere -- so the sweep reports **no hit** rather than throwing. A collision backend that silently stops colliding. This port passed a `{ x: 0, y: 0, z: 0, w: 1 }` constant named `NO_ROTATION` in four files; `test/surface-metadata.test.ts` reported it as "no sweep landed, so this measured nothing", and `test/pmove.diff` and the player-controller suite as players falling through the world.
- **`Vector3` and `Quaternion` would satisfy both conventions and cannot be used to say so.** Both extend `Float64Array` and alias `v[0]` onto `v.x`, so either answers a name-based read and an index-based one -- exactly the type to pass while the two disagree. But both shadow `length` with the magnitude method (`length(): number`), so neither is assignable to the `ArrayLike<number>` that the *updated* signatures, such as `PhysicsSystem.overlap`, now require. The engine's own vector types do not satisfy the engine's own new parameter type.
- **Workaround:** plain `Float64Array` for every pose handed to a query -- `new Float64Array([0, 0, 0, 1])` for the identity rotation, a 3-element scratch for a query centre -- with the reasoning written at each declaration. `PhysicsTrace` additionally retypes the two free functions locally (`shape_cast_indexed`, `overlap_shape_indexed`), restating only the pose parameters, because the published declarations reject the correct argument. `PhysicsSystem.setPose` is the exception and is left alone: it still reads `.x`/`.y`/`.z`/`.w` by name, so `CharacterBody` passes a `Vector3` and a `Quaternion` there.
- **Severity: high, because it is silent and it is in the collision path.** Nothing throws, nothing warns, and the types actively certify the wrong call. The only reason this port found it in an afternoon is that it has a differential harness and 1,100 tests; an application with neither would see players walking through walls and have no thread to pull.
- **Suggested fix:** regenerate the declarations from bodies that were changed, and correct the three JSDoc blocks -- `ArrayLike<number>` is the honest type and is what `PhysicsSystem.overlap` already says. Separately, `Vector3.length` and `Quaternion.length` shadowing the typed-array property is worth a look on its own: it is what stops the engine's own vectors from being passed to the engine's own `ArrayLike` parameters, and `lengthSqr`/`magnitude` naming would free the slot.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/physics/queries/shape_cast.{js,d.ts}` (`rotation` at the `@param` and at the declaration, against `rotation[0]` in the body), `.../queries/overlap_shape.{js,d.ts}`, `.../control/first-person/collision/KinematicMover.{js,d.ts}` (`v3_write`, and the `position: Vector3` declaration), `src/client/PhysicsTrace.ts` (`NO_ROTATION`, `shape_cast_indexed`), `src/client/DamageQueries.ts`, `src/client/MeepMove.ts`, `test/surface-metadata.test.ts`, D-206

### GAP-050: the interpolation write-back blends into the component and announces nothing, so no blended pose reaches the screen

- **Needed:** a door, a bot and a missile drawn between fixed steps rather than on them. The simulation runs at 60 Hz and the display does not; `InterpolationSystem` is meep's answer and this port is built on it (D-081, D-200, and the whole of `src/client/interpolation.ts`).
- **meep offers exactly this, and its docblock still says so.** `InterpolationSystem`'s own words: "Because it writes the live component, all Transform-linked machinery (culling, particles, trails, attachments) renders" at the blended pose. Under `Transform` that followed from the component's design -- position, rotation and scale were live objects carrying signals, and every consumer hung off them.
- **3.16.0 removes the signals and does not replace them here.** `TransformPoseSerializationAdapter.deserialize` -- the write-back `InterpolationSystem.update` runs once per rendered frame per interpolated entity -- calls `setTranslation` and `setRotation` and returns. It does not call `updateMatrix()`, so the blended *rotation* never reaches the matrix that `TransformAttachmentSystem` composes through; and it does not announce the write, so `ShadedGeometrySystem`, `MeshSystem`, `LightSystem`, `ParticleEmitterSystem` and the attachment system -- all of which now place on that announcement rather than on a poll -- never learn the pose moved. **Still open at 3.17.0**, which renamed the announcement to `TRANSFORM64_EVENT_CHANGE` (D-207) and left this write-back untouched: `InterpolationSystem.js`, `pose_interpoland.js` and `TransformPoseSerializationAdapter` are byte-identical across the two releases.
- **So the blend is computed, written, and discarded.** What gets drawn is the pose current at the last *announced* write, which for a mover is `MoversView.update` on the fixed step and for a missile is `PhysicsSystem`'s own announcement at the end of its step. Every interpolated thing in the port silently reverts to stepping at the simulation rate. This is a regression in a documented property and it is invisible to any headless assertion that reads the component, because the component is correct -- only nothing is listening.
- **Workaround:** `AnnouncingInterpolationSystem` in `src/app/systems.ts`, which is the two calls the write-back owes, applied after `super.update` to the entity set `InterpolationSystem` already maintains in its own `link`/`unlink`. **A subclass rather than a second system, deliberately:** meep orders systems by declared component access rather than by registration, so an announcer registered alongside could not be made to run strictly after the blend; overriding `update` settles it by construction and takes the scheduler out of it. Announcing per entity rather than per interpoland is the coarse-by-design trade `TRANSFORM64_EVENT_CHANGE` documents.
- **Severity: moderate, and entirely presentational.** Nothing diverges and no state is wrong -- the simulation never reads the blend, and `PhysicsSystem.__interp_restore` puts the authoritative pose back before each step regardless. What is lost is the smoothing, which is the whole reason the subsystem exists, and it is lost without a counter or a warning.
- **Suggested fix:** `deserialize` cannot own this -- it is a serialization adapter and has neither the entity id nor the dataset -- so it belongs in `InterpolationSystem.update`, which has both: after the write-back for an entity, `updateMatrix()` if the interpoland touched rotation or scale, then `t64_announce_change`. The engine already does exactly this in `PhysicsSystem` for its awake set, so the shape is established. Until then the docblock quoted above is a promise the code does not keep, and correcting it would be worth doing even ahead of the fix.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/interpolation/TransformPoseSerializationAdapter.js` (`deserialize`), `.../InterpolationSystem.js` (the docblock, and `update`'s call into the adapter at the end of the interpoland loop), `.../graphics3/ShadedGeometrySystem.js` (`on_transform_changed`), `src/app/systems.ts` (`AnnouncingInterpolationSystem`), `test/interpolation.test.ts` ("announces the write, so a placement listener wakes on it" and "refreshes the matrix, which is what an attachment composes through"), `test/missile-view.test.ts` (the attachment case that found it), D-206

### GAP-048: a replay re-applies event actions, so a transient a client cannot predict is presented twice

- **Needed:** a muzzle flash, an explosion, a teleport sound to happen once. A `SimAction` that declares no affected components is this port's wire form of an *event* -- `EffectEvent`, `HitEvent`, `PickupEvent` -- and its whole effect is a side effect outside the replicated world: a particle system, a light, a positional sound, a view kick.
- **meep offers exactly the property this was built on, and offered it until 3.15.0.** `SimAction`'s contract is that an action with no affected components is one the `Replicator` always sends and the `RewindEngine` never touches. `src/net/actions.ts` wrote that down in step 1 and added the consequence: such an action "cannot be un-fired by a rollback, and cannot be fired twice by a retransmission".
- **3.15.0 makes the second half false, as a side effect of fixing something worse.** GAP-045's fix is `ServerAuthoritativeClient.#execute_harvested`: before replaying a rewound window, the client copies out every record in it whose `sender_id` is a connected peer and re-executes them, because an arrived record is the only description of the state it carries and dropping it loses that state for every entity the AUTH_STATE does not name. That reasoning is correct and the fix was worth having (D-193). It is also indiscriminate: the harvest tests provenance and never asks whether the record *carries* state, so an action whose `apply` only draws and plays runs a second time -- and a third, for a two-frame window.
- **It is worst exactly where it is most visible.** A client duplicates a transient only when it reconciles across the frame the transient arrived in, and the transients a client *cannot predict* are the ones that force that reconciliation: a teleport moves the player 620 units in a frame the client did not predict, so the AUTH_STATE that carries it is also the one that rewinds past its own `EffectEvent`. Measured on `oa_dm1`: one host-side teleporter crossing, one `EffectKind.Teleport` raised, **two** arrivals at the client, two `world/telein`s. A death, a pad and a pickup are the same shape. In an ordinary firefight it is a smaller tax on a bigger number -- 53 re-applications over 1,200 frames and 217 reconciliations, against 543 genuine events.
- **Workaround, and it costs nothing:** `NetClient` sets a `replaying` flag on `onBeforeReconcile` and clears it on `onReconcileComplete` and `onReconcileAbandoned` -- the two ways a reconciliation can end -- and the `effect`, `hit` and `pickup` hooks return early while it is set. It cannot drop a first delivery, because `#execute_harvested` only re-runs records already in the action log for the rewound frames, so everything it produces has been through the hook once. `test/net-effects.test.ts` holds the number the gate exists for: over the measured window the client presents 543 transients against 543 the host raised, exactly. `playerLeft` is deliberately **not** gated -- it is a state change rather than a presentation, so a replay is entitled to re-run it, and re-running it is free.
- **The alternative this did not need:** a sequence number on each event action and a seen-set on the client. It is robust against a genuine duplicate as well, and it costs one to three bytes on every event on a wire that already sends 543 of them a run. The flag is free and covers the case that actually exists.
- **Severity: moderate, and sharp-edged.** Nothing diverges -- the simulation is untouched, because these actions mutate nothing -- so the symptom is entirely presentational and entirely silent to every test that counts state: a doubled sound, a doubled explosion, a doubled view kick on a rocket that hit you once. It is also a *regression in a documented property*, which is the part worth reporting: an application that read `SimAction`'s contract and built its event layer on it, as this one did, gets the duplication with no warning and no counter.
- **Suggested fix:** skip a record in `#harvest_arrived` whose action declares no affected components, which is the engine's own statement of "this record carries no state". `SimAction.affected_components` is already called by the executor on the way in, so the answer is available; a flag on the class (`static is_event = true`) would be cheaper still and would say the same thing out loud. Either restores the property `SimAction`'s docblock describes without giving up GAP-045's fix, which is about records that *do* carry state.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/network/orchestrator/ServerAuthoritativeClient.js` (`#harvest_arrived`, `#execute_harvested`, and the provenance note above them), `src/net/actions.ts` (the module docblock, and what it used to claim), `src/client/net/NetClient.ts` (`replaying`, `replayedTransients`), `test/net-effects.test.ts` ("presents every event that arrives, and drops none of them", and the teleport), D-197

### GAP-041 (FIXED in D-202; narrowed in D-191): the host had no *solid* movers, because the headless physics harness built model 0 only -- and its triggers never needed one

- **FIXED in D-202, and the entry below is kept because how it stayed open is the useful part.** `HeadlessPhysics.addMover` builds a brush entity's hulls as `KinematicVelocity` bodies -- the same hulls through the same `hullShape` as `PhysicsWorld.addMover` -- and `Host.worldStep` writes each mover's origin into them every frame. **The blocker named below was retired by D-191 and nobody noticed for two entries:** the harness built model 0 alone because models 1..n "are brush entities whose positions are owned by a mover simulation the harness has never had", and D-191 gave the host one. It is opt-in, because the *divergence* harness still has no movers and brush entities at their authored positions there is the D-036 failure this entry's own workaround section describes. What made it urgent was D-200 making the movers *visible* on a client: a door that stops nobody is invisible until it opens on your screen, and then a platform extends over `oa_dm1`'s lava pit, invites you on, and the authority drops you through it.
- **Needed:** doors, plats, buttons and triggers on the dedicated host, so a networked match has the map the single-player game has.
- **Half of that is done, and this entry had the scope wrong.** A mover has to be **solid** -- a kinematic body the player's sweep hits and can stand on -- and a trigger does not: `MoverSystem.touch` is a box-overlap test against bounds the BSP submodel table already carries, and a `trigger_teleport` never moves and is never solid. So teleporters, jump pads and hurt volumes needed no physics world at all and had been reachable since step 3; they run on the host as of D-191, with `test/net-triggers.test.ts` measuring all eight of `am_thornish`'s pads launching at exactly the vector `AimAtTarget` solved for. What is still blocked is doors and plats, and the sentence below is about those.
- **meep offers:** `PhysicsWorld.addMover`, which this port already uses in the browser to make a brush entity a kinematic body the player can stand on and be carried by.
- **The gap is this repository's, not the engine's, and is recorded here because a reader of `Host.ts` will otherwise look for it.** `HeadlessPhysics` builds BSP model 0 and nothing else — deliberately, and for a good reason: models 1..n are brush entities whose positions are owned by a mover simulation the harness has never had, and including them at their authored positions once made the harness disagree with both the clipmap control and the browser (the D-036 failure). The host inherits that limitation, so `MoverSystem` is not wired and `NetMover` is a component with an adapter, a wire slot and no producer.
- **Workaround:** none, and the wire format is arranged so that none is needed later. `NetMover` and its interpolation adapter are registered in `registerProtocol` from the start, so the protocol version does not change on the day the host grows movers — only the pool fills.
- **Severity:** minor as a gap and **reduced** as a missing feature, because the jump pads were the load-bearing half and they work. What is left is a door that blocks nobody and a plat that carries nobody on the host, which is a fidelity loss rather than an unreachable map. Giving the host `PhysicsWorld.addMover` (or lifting the three body-building calls into a module both harnesses share) closes it, and `WorldEffects.applyTouch`'s deliberately absent carry step is the one line that changes with it --
  and it changed in D-205, which also found that a mover's `BrushHull` planes were left at the
  authored position while its body moved, so an opened door had its contacts ruled on against the
  closed one.
- **Evidence:** `tools/pipeline/headless-physics.ts` (the model-0 comment), `src/server/Host.ts` (`buildPools`, and the trigger pass in `worldStep`), `src/game/WorldEffects.ts` (`applyTouch`, and why it does not carry), `src/net/components.ts` (`NetMover`), `test/net-triggers.test.ts`, D-191

### GAP-046: FIXED — replicated missiles now have a picture, through a second pool of render entities

- **Needed:** a rocket a networked client can see. Before this, a client saw the muzzle flash and the explosion — both are `EffectEvent`s and both arrive — and nothing in between, so a rocket crossing a room was invisible and the blast appeared unprovoked.
- **Why it was not simply `MissileView` on the replicated pool.** `MissileView.spawn(projectileId, entity, weapon, velocity)` builds child entities carrying `TransformAttachment { parent: entity }`, so it needs a parent that exists in the **render** dataset and already has a `Transform` something else moves. In single-player that something is the physics body the missile flies as. A joined client has no such body — the position is replicated — and `NetClient`'s pool lives in its own `EntityManager`, carrying `NetworkIdentity` and the net components and nothing else.
- **Fixed** with one render entity per pool slot, holding a bare `Transform`, and `NetPresentationSystem` writing `sceneFromQ3(NetMissile.origin)` into it once per rendered frame. A model appears when `active` goes to one, goes away when it returns to zero, **and is replaced when `generation` changes underneath it** — which is the case the counter exists for, because the host reuses a slot the moment its missile dies.
- **Placed before it is spawned**, on the frame it appears. The plan's wording was to hide a reused slot for a frame; placing first is the same idea without the missing frame, since the attached children read the parent transform the moment they exist.
- **Measured**, 600 frames with three bots on `oa_dm1`: 2 rockets spawned, 2 despawned, none left hanging, 600 roll updates, and a worst single-frame move of **30 units** for a slot that kept the same missile — about two frames of a rocket's 900 units a second, which is the render delay moving rather than a slot changing hands unseen. `test/net-presentation.test.ts` holds all four.
- **One thing this had to route around.** `Arena.update` is where single-player gets `CG_Missile`'s roll, and it cannot be called on this branch, because the first thing it does is step the weapons and the weapons are the host's. The roll comes through `MissilePresenter.advance` instead.
- **Evidence:** `src/app/netSystems.ts` (`MissilePresenter`, `drawMissiles`), `src/app/main.ts` (the render-entity pool), `src/client/MissileView.ts` (`spawn`, and the parent it requires), D-181.

### GAP-047: OPEN, upstream — the delivery counter counts the receiver's own held slices, so it reads 214 where 10 frames were lost

- **Needed:** confidence that GAP-043's residual is gone. 3.14.5 sliced a tick's owed range across up to `max_packets_per_tick` packets and closed the event loss this port measured at 41%; what stayed open was that the skip is *silent*, so there was no way to tell a healthy duplicate from a lost frame except by counting events at both ends.
- **3.14.6 supplies exactly the instrument that was missing.** `NetworkSession.delivery_stats(peer_id)` returns `{skipped_unapplied, skipped_duplicate}` per peer: the first counts frames that reached the client and were dropped below the applied watermark **without ever running**, the second the action stream's own redundancy being correctly ignored. Its docblock says the first "should stay at zero" on the default and climbs under jitter only at `max_packets_per_tick: 1`. That is a genuinely excellent addition and it is what makes this entry possible at all.
- **On the default it is not zero, and it is also not the loss.** Measured with `test/net-delivery.test.ts`, 20 s, one client firing ten shots a second at 30 Hz, four bots, `max_packets_per_tick` untouched. The "lost" column is taken independently of the counter: `onFrameApplied` gives the frames the client actually ran, and each inbound packet's slice header gives the frames the host put on the wire, so a frame in the second set and not the first was **delivered and dropped**.

| link | delivered and never applied | `skipped_unapplied` | head slices | non-head | events |
|---|---:|---:|---:|---:|---:|
| 150 ms clean, lossless | **0** | **0** | 0 | 0 | 318 / 318 |
| 40 ms, 8 ms jitter, 1% loss | **0** | 10 | 0 | 10 | 315 / 315 |
| 80 ms, 20 ms jitter, 2% loss | **0** | 29 | 0 | 29 | 600 / 603 |
| 150 ms, 40 ms jitter, lossless | **10** | 214 | 11 | 203 | 770 / 788 |
| 150 ms, 40 ms jitter, 5% loss | **13** | 225 | 12 | 213 | 840 / 864 |

- **The cause, and it is one argument.** `#hold_slice` validates a slice it is about to keep by calling `#apply_groups(peer, buf, end, Infinity, ...)`. `Infinity` means "skip every frame", which is the right instruction for a validation walk — but the skip branch is where the delivery accounting lives, so **every frame of every held slice is booked `skipped_unapplied` on the way in**, and then applied when the gap before it fills. Reordering is what creates held slices, which is why the counter reads 0 at 150 ms *clean* and 214 at the same latency with 40 ms of jitter: identical delay, identical redundancy window, and the only difference is whether a slice can arrive early. Every packet that incremented the counter applied nothing during its own call — 152 of 152 at the worst link.
- **It is not a rate, either.** On one link, a 10 s run reports 185 and a 20 s run 214, while the honest count is **ten in both**. A number that grows with how long two peers talk is counting traffic.
- **The part that works is the part that matters.** Only a *head* slice can lose a frame for good: `#apply_held_before` runs first and raises the watermark, and nothing before a head is ever re-sent. Split by slice kind, the head component is 11, 12, 0, 0, 0 against an honest loss of 10, 13, 0, 0, 0 — **within one at every link measured**. So `skipped_unapplied` restricted to head slices is exactly the instrument GAP-043 needed; unrestricted, it is that number plus the receiver's own held slices.
- **The ring window is not implicated**, which was the other hypothesis this entry carried. The re-sends that reach the skip branch are a median of 6 frames behind the applied top and at most 13, against a 64-deep ring, so `applied[frame % 64]` cannot have been overwritten. The comment about a frame older than the window answering "no" is correct and is not what produces these numbers.
- **And there is a real residual, small and mostly a join.** Ten frames out of ~540 on a **lossless** 150 ms link with 40 ms of jitter — lossless being the column that settles it, because the link dropped nothing, so those ten were delivered and discarded by the receiver. **Nine of the ten fall inside the first six seconds after the join**, in the same window as the rewind burst and the coherence dip, while `TimeDilation` is still walking to its buffer depth. At 40 ms and 80 ms it is zero everywhere. So GAP-043's residual does survive on default settings, at 1.9% of frames on the worst link and none at the two a player would use — the events this port does not lose are a consequence of that, not luck.
- **Suggested fix:** do not run the delivery accounting on the validation walk. Either pass a sentinel `min_frame` that `#apply_groups` can distinguish from a real watermark, or lift the two `#delivery_state` calls out of `#apply_groups` into the paths that genuinely apply and genuinely skip. Either makes the field mean what its docblock says, and the head-slice figures above are what it should then read.
- **Severity: moderate.** Nothing in the game is wrong; the instrument added to make a silent failure visible is loud in the healthy case, which costs a consumer exactly the investigation this entry records. It is also the field a consumer would most reasonably fail a test on — this port nearly did.
- **Reported upstream** at https://claude.ai/code/artifact/48a396e5-fa3b-4f59-9919-5e144f66b7fc, framed the way the GAP-043 report was: a standalone script that fails, a control that passes, and three outcomes listed as equally useful -- including "it is intended and the docblock is what needs changing" and "the measurement is wrong", with the assumption to attack first named explicitly.
- **Standalone reproduction:** `tools/repro/meep-delivery-counter.mjs`, which depends on the engine and nothing else. On a **lossless** seeded link with 40 ms of jitter it reports `skipped_unapplied` 234 with **zero** event actions never applied; `JITTER_MS=0` is the control and reports zero. The jitter sweep is 30 / 101 / 234 / 309 at 10 / 20 / 40 / 80 ms with the loss at zero throughout. Its header records why a deliberate packet swap -- the technique `meep-event-reorder.mjs` uses -- reports nothing here: the re-send window overlaps consecutive ticks almost entirely, so the frontier advances one frame a tick and a swap inside one tick trades the new frame against a duplicate. Every copy of a frame has to be late, which takes reordering across ticks.
- **Evidence:** `test/net-delivery.test.ts` (the whole file, and the two measurement traps in its header), `tools/repro/meep-delivery-counter.mjs`, `test/net-latency.test.ts` ("delivers every event a reordering link can reach it with", which prints the counter and no longer claims it proves anything), `node_modules/@woosh/meep-engine/src/engine/network/replication/Replicator.js` (`#delivery`, `#apply_groups`'s skip branch, `#hold_slice`'s `Infinity`), D-189.

### GAP-045: FIXED IN 3.15.0 — a rollback about one entity discarded replicated state on every other

**Fixed in meep 3.15.0, and the fix is the other half of a rule `SimAction` already stated.** A
record's `sender_id` says whether it arrived from a peer, was authored locally, or was derived, and
a replay reapplies the first two and recomputes the third.
`ServerAuthoritativeServer.#read_historical` did that on the host; the client did not, so `onReplay`
covered the authored half and nothing covered the arrived half.
`ServerAuthoritativeClient` now harvests each frame's arrived records before reopening it -- copied
out, because `begin_frame` rewinds the buffer over the bytes being read -- and re-executes them
through the executor. It also adds `replayed_arrived_count`, the counter for that work, and
`onReconcileAbandoned` for the case it cannot repair (see the Status bullet).

**Verified rather than assumed.** `tools/repro/meep-mutate-rewind.mjs`, which reproduced on 3.14.6,
now **passes with 596 reconciliations and 596 rewinds walked** -- so it entered the failing regime
and the value held, which is the distinction its own output warns about. `tools/repro/gap045-measure.ts
--repeat 3` reports **zero reversions in every regime**, where reversion was this entry's signature,
and `once` (publish on change, no redundancy) now matches `resend` and `always` at zero stale.
`test/net-match.test.ts` went from one stale slot in thirty-two to **zero**, and its assertion is now
exact rather than a bound. See D-193.

**Re-diagnosed once before that. The first version of this entry said a published-once component was
"sometimes never delivered"; it is delivered, applied, and then rolled back.** The bug report filed
with meep is <https://claude.ai/code/artifact/e493ed7b-d2b4-4efc-8cf2-68459909687f>. Everything below
is kept as filed, because the cost it records was paid whether or not the cause survives, and
because how the wrong first diagnosis was reached is the part a maintainer can act on. Every number
in it was taken at `TICK_HZ` 30 (D-184) against meep 3.14.6.

- **Needed:** a scoreboard, and items that are where the host says they are. `NetPlayerInfo` and
  `NetItem.present` both change a handful of times a match, so both are published when `equals`
  says they differ rather than every frame.
- **What actually happens.** `ServerAuthoritativeClient.#handle_auth_state` rewinds the **whole
  world** — `RewindEngine.rewind_to(current_frame, server_frame - 1)` walks every action record in
  the window and writes its prior state back — but repairs only the single `network_id` the
  AUTH_STATE carried (`onApplyAuthState`), and replays only this client's own sampled input
  (`onReplay` → `#sampled_actions_per_frame`). An inbound `ReplaceComponentAction` for any other
  entity is undone and never re-applied, and the host, having published on change, never sends it
  again. Measured over three 45-second matches: **every** value a rewind moved off the host's
  belonged to an entity the AUTH_STATE was *not* about, and **every** stale value had been observed
  equal to the host's at an in-step probe first.
- **Why nobody noticed on the entity that matters most.** A host defaults its scope filter to
  `OwnerAwareScope`, which keeps an entity *out* of the action stream sent to the peer that owns it.
  So a client's own slot is carried by AUTH_STATE alone and is repaired one step after the rewind,
  on the same path. Measured on client 0 over 1,350 frames: its own slot was repaired by AUTH_STATE
  **283 times and undone by a rewind 0 times**; every other slot was undone 3–7 times and repaired
  **0** times.
- **The causal control.** Widening `reconcile_epsilon` to `Infinity` so the short-circuit always
  agrees, and therefore no rewind ever runs, takes reversions and item staleness to **zero** in
  every repeat. Nothing else changes. It is a diagnostic and not a fix — a client that never
  reconciles is never corrected.
- **`NetItem.present` is affected too, and that is gameplay rather than cosmetics.** Two to three
  items per 45-second match end permanently wrong on a client, **including** in the regime that
  publishes `NetPlayerInfo` unconditionally, because `NetItem` is published on change regardless.
  One instance, with the rewind attributed: `frame 288: client 0 item 19 (net id 100) present
  0 -> 1 while the host held 0 [AUTH_STATE for net id 1 at server_frame 289]` — the client saw the
  pickup taken, a rewind about *its own player* put the item back on the floor, and nothing ever
  corrected it. This is the measurement the previous version of this entry said should be taken
  before step 8.
- **Measured, three repeats, two clients, four bots, `oa_dm1`, 45 s, loopback:**

  | `NetPlayerInfo` regime | stale slots | stale items | rewind reversions | held it first |
  |---|---:|---:|---:|---:|
  | published once, on change | 2–3 | 2–3 | 6–12 | all |
  | republished 10 frames (ships) | 1 | 2–3 | 17–47 | all |
  | published every frame | 0 | 2 | 17 | all |
  | once, **rewind suppressed** | 2 | **0** | **0** | **0** |

- **The workaround is racing, not repairing.** `Host.publishInfo`'s ten-frame republish only wins
  where most frames carry no rewind. The standalone matrix shows publishing *every* frame failing
  too once every AUTH_STATE rewinds — so the residual is not a matter of tuning
  `INFO_RESEND_FRAMES` upward.
- **Not the cause, checked:** no interpolation adapter on either component, so
  `normalize_if_dirty` never touches them (`desc.interp === null` is skipped in both
  `#on_frame_applied` and `#render_interpolated_entities`); the host's `mutateIfChanged` shadow
  advances only on the branch that publishes; STATE_BURST is request-driven
  (`RECOVERY_REQUEST`, and `send_state_burst_for_range` needs a `mutation_ledger`) and the loss is
  silent, so no client would ever ask; and the `{ component_type, new_state }` payload form changes
  nothing on the receiver.
- **One documentation finding.** `#on_net_mutate_component`'s docblock says of the bare
  `{ component_type }` form: *"prior bytes equal post bytes (rewind for this mutation is a
  no-op)"*. True on the **sender**, where the caller already mutated live. False on the
  **receiver**, where the executor captures the client's old value as prior and the rewind is
  precisely not a no-op. That sentence is why the rewind went unsuspected for as long as it did.
- **Two measurement traps, both of which produced confident wrong answers.** Sampling once a frame
  reports **zero** withdrawals, because the mutation is applied and the rewind runs inside the same
  `client.step()` — that is what produced the original "never delivered". And a high-water mark
  answers "did it ever arrive" correctly for `kills`, which only rises, and gives a **false pass**
  for `NetItem.present`, which falls. The instrument now carries a per-value flag, cleared when the
  host changes its mind and set when a probe finds the two agreeing.
- **A reproducibility note worth keeping.** Four matches in one process do not reproduce between
  invocations; one match in a fresh process does. The engine's client path reads the wall clock
  (`#on_frame_applied` feeds `performance.now()` to `AdaptiveRenderDelay`), so step duration changes
  the render blend. `gap045-measure.ts` runs each configuration in its own child process and reports
  ranges.
- **Severity: moderate for the scoreboard, and a real gameplay bug for items.** An item one client
  can see and the host says is gone is not cosmetic.
- **Status: fixed in 3.15.0**, and `test/net-match.test.ts` has tightened to zero as this bullet
  said it should. **`INFO_RESEND_FRAMES` stays, and what it covers has changed** — it was tested for
  removal rather than assumed. At 1 (publish once, no redundancy) the loopback and 80 ms cases are
  still zero stale and the worst link is not: five slots of ninety-six at 150 ms with 40 ms jitter
  and 5% loss with six clients, alongside **2,874 abandoned reconciliations** against 34 with the
  republish in place. So it is still doing work there, and what it covers is `onReconcileAbandoned`
  rather than the rewind discard — 3.15.0's second new signal, for the case where the action log has
  already rolled past the frame a rewind needs, which 3.14.6 caught and returned from with the
  comment "for now skip this reconciliation". That is a real loss of replicated state with no repair
  in this port (the engine names `RECOVERY_REQUEST`/`STATE_BURST`, which D-167 has on the follow-up
  list), and it is now counted on `NetClient.reconcileAbandoned` and reported against a target of
  zero by `test/net-delivery.test.ts`: **2 over 45 s on a loopback, 34 at the worst link**.
- **Evidence:** `tools/repro/meep-mutate-rewind.mjs` (engine-only; exited non-zero on 3.14.6 and
  **passes on 3.15.0 with 596 rewinds walked**, which is the distinction its own output warns
  about), `tools/repro/gap045-measure.ts` (`--repeat 3`: zero reversions in every regime),
  `src/server/Host.ts` (`publishInfo`, `INFO_RESEND_FRAMES`, the `NetItem` loop in `publish`),
  `test/net-match.test.ts` ("shows exactly the host scoreboard"), `test/net-delivery.test.ts` (the
  two new counters), D-180 and D-193.

### GAP-044: FIXED — the client gave a body to slots nobody was playing, and stood a player's width off the host for ever

- **Needed:** a client and a host that agree, byte for byte, about a player who is not moving. The cheapest case there is, and what the prediction short-circuit is measured on.
- **Observed:** a browser client standing still short-circuited **0 of 3,808** AUTH_STATEs — measured by the user in a real browser, against `npm run host -- --map oa_dm1 --bots 2`. Every one disagreed, so the client rewound and replayed its whole lead sixty times a second while looking perfectly correct on screen.
- **The gap is this repository's, not the engine's.** `Host.buildPools` parks an unconnected slot's body a million units below the map and documents why; `NetClient.buildPools` built the same pool of sixteen bodies and parked none. The local player's sweep hit a box the host does not have and was depenetrated **30.16 units — one whole player box** — after which its position disagreed with the host's on every frame.
- **Fixed** in `NetClient.buildPools`: a slot whose replicated `connected` is zero is parked at the host's own spot and spacing. On `oa_dm1` with one idle client and two bots, 600 frames: **0/600 short-circuited and 30.160 units of drift before; 590/600 and 0.000 units after**. In the browser against the real host: **0 of 3,808 before, 323 of 329 after**, the remainder being the once-a-second health bleed (D-170).
- **Why nothing caught it:** every other client in the suite walks, and a walking player leaves the parked body behind within a second. `test/net-loopback.test.ts` now stands still, and asserts the drift is zero rather than small.
- **Ruled out along the way, so they are not re-suspected:** `HeadlessPhysics` and `PhysicsWorld` agree exactly — same fraction, startsolid and floor height at every spawn point over 35 probes — and `uint8_array_hash` is deterministic over identical bytes at these lengths (it does return values outside 32 bits, which is startling but consistent).
- **And the parking is gone rather than kept (D-194).** Players are now created when they arrive and destroyed when they leave, so there is no body for a slot nobody is playing to be depenetrated off -- the failure has no material rather than a defence. `test/net-loopback.test.ts`'s parking test asserts that the two ends agree about the population, which is the property the parking was protecting.
- **Evidence:** `src/client/net/NetClient.ts` (`watchForPlayers`; the parking comment is gone with the pool), `src/server/Host.ts:460` (the host's own rule and the failure it was written for), `test/net-loopback.test.ts` ("the bodies of slots nobody is playing"), D-179 for the two measurement traps that hid it.

### GAP-042: FIXED IN 3.14.6 — a joining client's frame counter was never aligned to the host's, and there was no supported way to align it

- **Needed:** joining a match in progress. The host is at frame 6,000; the client has to start tagging its inputs 6,006 rather than 0, or the host discards every one of them.
- **meep offers:** everything except the number. INITIAL_SYNC is a complete world snapshot **and it carries the host's frame**: `NetworkPeer` writes `frame_number` into the packet and `onInitialSync` is dispatched with it, right there in the argument list.
- **Closed in meep 3.14.6.** `NetworkSession`'s `onInitialSync` handler now takes the frame number it had been discarding and calls `this.seek_to_frame(frame_number + 1 + this.#time_dilation.target_buffer_depth)`, and `seek_to_frame` is a public, documented method rather than something reachable only by ticking. The engine's own comment names this gap. Everything below is what the gap was and what it cost while it was open, kept because the workaround is still in this port's code and the reader should know why.
- **What it changed here, and it is not only the removal of a loop.** The engine's alignment is *tighter* than this port's guess was: `target_buffer_depth` starts at `TimeDilation`'s initial target rather than at the generous `SIMULATION_DELAY_TICKS + 2` the workaround used, so a joining client on a delayed link now spends a second or so converging, and the host rolls back while it does. Measured at 40 ms clean: 42 rewinds, **all between frames 5 and 44, and none in the remaining eighteen seconds**; at 80 ms: 80, all inside the first 84 frames. Steady state afterwards is *better* than before -- zero rewinds at every latency measured, where the pre-3.14.6 arrangement produced about one per run -- and prediction coherence rose from 91.2% to 96.6% at 80 ms. The join burst is the price of aligning correctly instead of guessing high, and `test/net-latency.test.ts` now counts the two separately.
- **The workaround is out, and the burst did not move.** `NetClient.fastForward` and its callers in `main.ts`, `test/net/rig.ts` and `test/net-websocket.test.ts` all ran *before* `session.connect`, and the engine's seek happens inside `onInitialSync`, which is the host tick *after* it -- so the loop was aligning a counter that was about to be assigned. Removed in D-188 and re-measured: **42 rewinds at 40 ms clean and 80 at 80 ms on both sides of the removal**, zero after settling on both, coherence 96.6% on both, and `skipped_unapplied` 8/27/80 on both. Identical counts are the evidence that the loop was contributing nothing; had it been, taking it away would have changed where the client landed. The join burst's *window* is now recorded rather than described -- frames 5-48 since the join at 40 ms and 7-89 at 80 ms -- and `test/net-latency.test.ts` asserts it starts within a quarter-second of the join and ends inside the settle window, which is stricter than the rate bound it had.
- **What the cost table below became.** `test/net-join-late.test.ts` measured the loop over four match ages; there is no loop, so it measures the property the loop existed to produce over the same four ages. The client lands on the host's clock at **0.06-0.23 ms, one host tick and a lead of four frames -- identical at 0, 600, 6,000 and 36,000 frames**, against 4,801 iterations for the last row before. The flatness is what is asserted; the milliseconds are a machine.

- **The gap is that the receiver drops it on the floor.** `NetworkSession`'s handler is `(_peer_id, session_token, _frame_number, buf, payload_end) => ...` — the frame is the third parameter and is named with a leading underscore. `#local_frame` is `#`-private, so an application cannot set it either; there is no `seek`, no constructor option, and no writable accessor. Meanwhile the far end is unforgiving: `ServerAuthoritativeServer.tick` trims pending actions older than `sim_frame - frame_capacity + 1`, so a client tagging frame 0 against a host at 6,000 has every input dropped **silently** — it moves on its own screen, never moves on the host's, and no signal fires. `onPendingActionDropped` covers the future-lead and capacity bounds, not this one.
- **Workaround:** tick the session forward with the input sampler silenced until its own counter catches up, which is the only lever a `#private` field leaves. `NetClient.fastForward(target)` calls `session.tick(8 * period)` in a loop; no peer is connected yet, so the empty ack packets each step produces go nowhere.
- **What the workaround cost while it was in, measured on `oa_dm1`.** Kept because it is what the gap cost, and because the flat table that replaced it is only legible against this one:

  | host age | frames | calls | wall clock |
  |---|---:|---:|---:|
  | fresh | 0 | 1 | 0.1 ms |
  | 10 s | 600 | 81 | 0.3 ms |
  | 100 s | 6,000 | 801 | 3.0 ms |
  | 10 min | 36,000 | 4,801 | 12.3 ms |
  | 1 hour | 216,000 | 28,801 | 62.5 ms |

  Against the 250 ms budget `NETWORK_PLAN.md` §4.4 set for "make the host restart its frame count per match instead", so the host keeps one counter for its whole life. The loop asks for eight frames a call and averages **seven and a half**, which is the same floating-point shortfall as D-167: `8 * (1 / 60) * 1000` is 133.33333333333331 and eight of the session's own periods is 133.33333333333333.
- **Severity:** major. The failure is total for the feature (no late join at all), completely silent, and the fix is one line in a handler that already receives the value. Everything around it — the snapshot, the token, the ownership handshake, the input ring — works.
- **Suggested fix:** honour `frame_number` in `#on_initial_sync` by seeding `#local_frame` from it plus a caller-supplied lead, or expose `session.seek_to_frame(n)` for callers that compute their own. Either removes the loop entirely.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/network/NetworkSession.js` (the `onInitialSync` subscription, `#local_frame`, `#simulate_one_step`), `orchestrator/ServerAuthoritativeServer.js:350-360` (the trim), `src/client/net/NetClient.ts` (`fastForward`), `test/net-join-late.test.ts`


### GAP-043: the action stream's own redundancy forces a host rollback every tick, and reordering silently eats event actions

**Status: both halves fixed — the first in 3.14.4, the second in 3.14.5. A third defect was
found by meep while reproducing the second, and is fixed in 3.14.5 too. What stays open is the rule
underneath: a frame skipped unapplied, or retired from the ring unsent, is still counted nowhere a
game can read.**

Two findings from one measurement, sharing a cause: the replicator's send path is designed around
"re-send everything unacked", and two other parts of the stack were not written to expect it.

**1. A host rolls back on essentially every tick at any real latency. FIXED IN 3.14.4.**
`NetworkPeer.flush_outbound` packs `[last_acked + 1 .. current]` for every peer every tick, so at an
RTT of N frames each client input is re-sent N times. The receiving side defers each inbound record
into `ServerAuthoritativeServer`'s pending log **and records its frame in
`#pending_referenced_frames`** — including the retransmissions. `tick()` then chooses the rollback
window from those refs:

```js
let replay_start = sim_frame;
if (refs.length > 0 && refs[0] <= sim_frame) replay_start = refs[0];
if (replay_start <= committed_top) { rewind_to(...); }
```

`refs[0]` is the oldest unacked frame, which is ~RTT frames in the past, so **every tick rewinds by
the RTT and replays**. The duplicates are then discarded by `#replay_frame`'s `(sender, type,
payload)` dedup — after the rewind has already happened. The rollback is pure waste and it is not
occasional; measured on `oa_dm1`, one client, 20 s:

| link | host rewinds | mean depth | client short-circuit |
|---|---:|---:|---:|
| loopback | 0 / 1200 | — | 97.6% |
| 10 ms, 1 ms jitter, 1% | 6 / 1200 | 1.0 | 92.5% |
| **40 ms, no jitter, no loss** | **1190 / 1200** | **4.0** | **0.1%** |
| 40 ms, 8 ms jitter, 1% | 1090 / 1200 | 3.8 | 7.7% |
| 80 ms, 20 ms, 2% | 865 / 1200 | 8.5 | 21.7% |
| 150 ms, 40 ms, 5% | 808 / 1200 | 16.8 | 18.2% |

The third row is the one that matters: **no loss, no jitter, in-order delivery, 40 ms of clean
delay**, and the client's prediction agrees with the host's authority on one AUTH_STATE in a
thousand. Loss and jitter are not involved. `NETWORK_PLAN.md` §7's prescribed remedy — raise
`simulation_delay_ticks` — was tried across 4, 8, 12 and 16 and moves the rewind depth by less than
0.3 frames, because the depth is set by the *ack* round trip and not by the input buffer.

- **Severity:** was a blocker for anything but a LAN. The engine's rollback was correct and the
  dedup was correct; what was missing is that the rollback window was chosen before the dedup ran,
  so retransmissions of already-applied frames were indistinguishable from genuinely late input.
- **Fixed in 3.14.4**, by the suggested fix: `tick()` now walks the pending refs and takes the
  oldest frame that `#frame_has_unapplied_input(f)` says carries something the action log does not
  already hold, instead of taking `refs[0]` verbatim. The new comment says so in as many words --
  *"`__replay_frame`'s dedup would then discard the very entries that caused the rewind, leaving the
  world exactly as it was. So run the same comparison here, before the window is chosen."*
- **Verified**, on the same rig that found it, with bots removed so that unpredictable damage
  cannot confound the rate:

  | link | short-circuit, 3.14.3 | short-circuit, 3.14.4 | host rewinds, 3.14.3 | 3.14.4 |
  |---|---:|---:|---:|---:|
  | loopback | 97.6% | 97.6% | 0 | 0 |
  | 10 ms clean | 92.5% | 97.5% | 6 / 1200 | **0** |
  | 40 ms clean | **0.1%** | **97.3%** | **1190 / 1200** | **0** |
  | 80 ms clean | 21.7% | 97.2% | 865 / 1200 | **0** |

  Coherence no longer depends on latency at all -- 80 ms is within 0.4 points of a loopback, and the
  residual ~2.5% is Q3's one-second health bleed (D-170), which is host-only state no client can
  predict. `test/net-latency.test.ts`'s first suite is the regression test and asserts the flatness
  as well as the level.

**2. Event-style actions are lost under reordering. FIXED IN 3.14.5**, and the mechanism was
three things rather than the one this entry originally named -- see the diagnosis below the
measurements. On 3.14.4 the `#applied_through` skip was unchanged and the loss was as measured
here. The design leans on "an action with no affected components is
one the replicator always sends and the receiver applies exactly once", which is true for loss and
false for reordering. `Replicator.unpack_from_peer` keeps a per-peer `#applied_through` watermark and
skips any frame group at or below it, so a packet carrying frames 95..105 that arrives *after* one
carrying 100..110 has frames 95..99 discarded **wholesale**. Replicated state survives that, because
the next tick re-sends it; an event has only the one chance.

  Re-measured on 3.14.4 against a **cutoff frame** (see the correction below), 20 s, 4 bots:

  | link | packets lost | events delivered |
  |---|---:|---:|
  | loopback | 0 | 474 / 474 |
  | 10 ms, 1 ms jitter, 0.1% | 2 | 474 / 474 |
  | 40 ms, 8 ms jitter, 1% | 44 | **516 / 516** |
  | 80 ms, 20 ms jitter, 2% | 121 | 403 / 474 (15% lost) |
  | 150 ms, 40 ms jitter, 5% | 331 | 305 / 516 (41% lost) |

  The third row is the informative one: 44 packets lost and **not one event lost with them**, which
  is the action stream's redundancy working exactly as designed. Delivery only fails once jitter is
  large enough to reorder -- loss alone never costs an event.

- **Severity:** major, and invisible: a missing explosion looks like a rendering bug, and nothing
  counts the shortfall.
- **Suggested fix:** apply actions with no affected components even from a frame group below the
  watermark — they are idempotent by construction and the watermark exists to protect *prior-state
  capture*, which they do not participate in. Failing that, route them through
  `ReliableCommandPipeline`, which already has at-least-once delivery and receiver dedup.
- **Evidence:** `node_modules/@woosh/meep-engine/src/engine/network/replication/Replicator.js`
  (`#applied_through`, `unpack_from_peer`),
  `orchestrator/ServerAuthoritativeServer.js:350-392` (`tick`), `:410-470` (`#replay_frame`'s dedup),
  `orchestrator/NetworkPeer.js` (`flush_outbound`), `test/net-latency.test.ts`

**A correction to the first version of this entry, because the measurement was wrong.** It reported
1.8% of events lost at 150 ms/5% and 0.5% at 40 ms/1%. Both numbers were produced by comparing the
host's dispatched total against the client's received total *at an arbitrary stop*, which counts the
permanently in-flight window as loss -- and, on a clean link with no loss at all, reported 8.6% of
events missing. Draining without the host is no better: `flush_outbound` only sends when the host
ticks, so stopping it strands the tail for ever. The sound method is a **cutoff frame**: record what
the host dispatched by frame C, keep both peers running until the client has applied a frame at or
past C, then compare. Under that method a clean link loses exactly zero and the bad link loses 41%,
so the original entry was wrong in both directions.

**The diagnosis, which came back from meep and which this report had only a third of.** The
watermark is where the frames are dropped, and it is only reachable after two other things have
happened:

1. **A throughput ceiling in the sender.** `flush_outbound` packed `[last_acked + 1, current]` into
   **one** MTU-bounded packet per tick and re-sent that same range every tick until its ack
   returned. So the baseline advanced by at most one packet of frames per round trip while the
   simulation produced one frame per tick: with `K` frames to a packet and a round trip of `R`
   ticks, the owed range grows by `R - K` frames per round trip whenever `K < R`. At 60 Hz and
   150 ms, `R = 10`, and any frame over about **118 bytes of actions** makes `K < R`. This port's
   load is 523 B/frame with four bots — four and a half times over.
2. **Pinning.** The pack start is `max(last_acked + 1, current - frame_capacity + 1)`. Once the owed
   range is a ring wide the floor wins, every tick's pack starts one frame later than the last, and
   a frame is on the wire in only `K` consecutive packets — **one**, when a frame is more than half
   a packet. That is the state a 20-second match spends almost all of its time in.
3. **The swap.** Two neighbouring packets reorder, the newer is applied first, the older falls below
   the client's watermark and is skipped for good — and its channel-level ack still returns, so the
   host credits the frames as delivered and nothing re-sends them. Every swap costs a frame, and so
   does every dropped packet once a frame rides only one.

That is why loss alone looked innocent and why GAP-042's `pack_for_peer` silent credit was a red
herring: meep instrumented every server→client packet on the wire and **"never on the wire" was zero
in every run**. It is also why the standalone reproduction filed with the original report passed —
it never left the regime where every packet still carried every owed frame, so its reversed burst
was a burst of duplicates.

**The fix (3.14.5)** is the action stream sending a tick's owed range as several slices, applied and
credited in order: up to `max_packets_per_tick` (default 8) action-stream packets a tick, each the
next slice, each confirmed on its own and credited only in order, with the receiver holding a later
slice until the ones before it land. The ceiling rises eightfold — about **940 bytes of actions per
frame at 150 ms** instead of 118 — and a frame rides eight consecutive ticks' packets once pinned,
so a swap or a drop has to beat all eight.

**A third defect, found by meep while reproducing this one and fixed in the same release.** Frames
above the MTU lost 12–15% *on a link that loses nothing*, new with the slicing: a frame over
~1150 B goes out as one slice of two fragments, and `FragmentAssembler` kept at most eight partial
messages, evicting the oldest when a ninth began. Eight slices a tick, with jitter putting a
message's second fragment a tick behind its first, started eight new messages while the previous
tick's eight were still pending — and both fragments were acked, so the sender credited the slice.
Sized from the burst and pinned.

**Verified here on 3.14.5**, same rig, same seed, 20 s, one client and four bots:

| link | events, 3.14.4 | events, 3.14.5 |
|---|---:|---:|
| 40 ms, 8 ms jitter, 1% loss | 516 / 516 | 516 / 516 |
| 80 ms, 20 ms jitter, 2% loss | 403 / 474 (15% lost) | **474 / 474** |
| 150 ms, 40 ms jitter, 5% loss | 305 / 516 (41% lost) | **506 / 516 (2% lost)** |

The residual on the worst link is this port's own load rather than the engine's: 523 B of actions
per frame with four bots, 691 at p99 and 1005 at peak, against the 940 ceiling — so a burst of
explosions can still cross it. `test/net-latency.test.ts` now censuses that number every run and
fails if the mean approaches the ceiling, which turns a future regression into a bandwidth figure
instead of into missing gunshots.

**What is still open**, in meep's words rather than mine: the skip is silent and the credit is still
channel-level. Setting `max_packets_per_tick: 1` reproduces the old loss exactly — verified locally
at three deliberate swaps costing exactly three frames. Closing it properly means either a bounded
receiver-side hold for an out-of-order head, or crediting from the receiver's applied watermark
rather than from the channel; and either way, a frame skipped unapplied and a frame retired unsent
should each be counted somewhere a game can read them.

**A note on reproducing these.** The rig pins every seed and injects the transport's clock, so the
loopback and clean-latency cases reproduce exactly. The lossy cases do not: the engine reads
`performance.now()` on its fragment-retention and render-delay paths, so *which* packets are lost
varies between runs on one machine. Neither affects this loss.


## 4. Ergonomics

Observations that are not gaps — the facility exists and works — but cost time or attention.

- **`exports` is deep-import-only, and that is the right call, but it is undocumented.**
  `@woosh/meep-engine` has no root export: `exports` maps `./build/*`, `./src/*`, `./editor/*`
  and `./*.md`, so every import is a full path to a source file
  (`@woosh/meep-engine/src/engine/EngineHarness.js`). This is what makes the "molecular
  modularity" claim in the README real, and TypeScript resolved the paired `.d.ts` files
  without any configuration beyond `moduleResolution: "bundler"`. But nothing in the README
  says the package has no main entry, so the first instinct —
  `import { Engine } from '@woosh/meep-engine'` — fails with a bare
  `ERR_PACKAGE_PATH_NOT_EXPORTED`, and recovering means reading `package.json`.
- **Class-per-file with the filename as the export name makes the source navigable.** Finding
  the decal system meant `ls engine/graphics3/ | grep -i decal`. With 5953 modules and no
  index, this convention is doing a lot of work.
- **Systems run before application tick handlers, and nothing says which pose you are holding.**
  `Engine` subscribes `entityManager.update` to the ticker in its own constructor, so every system
  has already run by the time an application handler does — which means the camera entity's
  `Transform` and the camera the frame is drawn with are never the same value while the player is
  turning. That is a perfectly reasonable arrangement and there is no bug in it; the cost is that
  `graphics.camera.camera` and the camera entity look interchangeable from the outside and are a
  tick apart, so anything welded to the view — a first-person weapon, a screen-space marker, a
  reticle drawn in 3D — is wrong by one tick of mouse movement and reads as shaking. Found the
  expensive way (D-081). A sentence in `camera_sync_from_transform`'s docblock, which already
  exists to say the surprising thing about camera conventions, would cover it.

- **The docblocks explain *why*, not *what*.** `ShadedGeometrySystem3`'s header explains why
  the component and the renderer row are the same shape and why a model is not one of these;
  `Geometry.version` explains why nothing infers staleness. This is rare and it substituted
  successfully for the missing samples more than once.

### Added during phase 1

- **A scene with no environment map renders black, silently.** `make_default_environment`'s
  docblock is admirably clear — *"Shade assumes global illumination... a scene with no
  environment renders unlit. So the default is something the engine provides"* — but you only
  read it if you already suspect the environment. What you actually see is correct geometry,
  correct materials, correct textures, and a black screen; every instinct says material bug.
  `EngineHarness.buildBasics` sets one up for you, so this only bites the moment you stop
  using the harness's all-or-nothing helper and register systems yourself, which is the moment
  you stop being a beginner. **Cost: ~25 minutes.** A dev-mode warning on the first frame
  rendered with no environment would remove this entirely.

- **The camera uses the object convention (+Z forward), not the glTF/three convention.** This
  is a deliberate, defensible choice and `camera_sync_from_transform` documents it well,
  including that it was *measured* (64 of 64 instances in frustum one way, 0 of 64 the other).
  The problem is placement: that fact lives in the docblock of a function a consumer never
  calls, and nothing on `Camera` or `Transform` mentions it. A hand-built view quaternion that
  assumes -Z forward points the camera exactly backwards, and in a closed level that presents
  as *a dark scene*, not a reversed one — you are outside the geometry looking at culled
  backfaces. I diagnosed it as a lighting problem first. **Cost: ~35 minutes.** One line on
  `Camera` would have prevented it. Using `Quaternion.lookRotation` and letting the engine own
  the convention is the fix, and is what the port now does.

- **`exports` has no `./package.json` entry**, so `require.resolve('@woosh/meep-engine/package.json')`
  — the standard way for tooling to locate a package root — throws
  `ERR_PACKAGE_PATH_NOT_EXPORTED`. Found by crashing a Vite config. One line to fix.

- **`v3_displace_in_direction` normalizes and `v3_displace_in_direction_array` does not, and they
  carry the same docblock sentence.** Both say "Direction vector must be normalized". The scalar
  one enforces it — it computes `m = distance / direction_length`, so a non-unit direction still
  lands `distance` away. The `_array` one is a plain `result = origin + direction * distance` and
  cannot tell. Quake III's `VectorMA` is the second of those and is called with velocities as
  often as with directions, so the `_array` form is the exact primitive this port wants — but only
  by relying on it *not* doing what its own documentation says. This port therefore uses it only
  where the vector really is a unit direction and `vector_axpy_offset` elsewhere, which costs a
  copy at one site. Worth either making the two agree, or dropping the sentence from the `_array`
  one and naming it for the affine combination it computes. Found by porting `VectorMA` onto it
  (D-174).

- **`core/geom/vec3`'s array forms type their read-only inputs as writable, and inconsistently.**
  `v3_dot_array(a, a_offset, b, b_offset)` only ever reads `a` and `b`, but its generated `.d.ts`
  types them `number[]|Float32Array|Float64Array`, so `ArrayLike<number>` — the natural type for a
  parameter a function only indexes — is not an acceptable argument. Moving this port's vector
  maths onto the package (D-174) meant widening five signatures that had correctly been
  `ArrayLike<number>` for years, and introducing a `Vec3Like` alias to name the engine's shape.
  The set also varies between neighbours for no reason a caller can see: `v3_copy_array` accepts
  `Uint32Array|Int32Array` as well, `v3_dot_array` accepts `Float64Array` but not the integer
  arrays, and `v3_scale_array` and `v3_displace_in_direction_array` accept neither — so the
  narrowest common denominator across four functions doing the same kind of work is
  `number[]|Float32Array`. A `@param {ArrayLike<number>}` on the pure readers, and one shared
  typedef for the writable destinations, would cost nothing and let a consumer keep read-only
  types read-only. Found by porting ~100 call sites onto it.

- **The engine's own performance log is `console.warn`.** `FPS: 238.12, RENDER: 1.58ms,
  SIMULATION: 0.06ms` once a second, at warn level, on by default. During the GAP-003/GAP-004
  diagnosis the real errors scrolled out of the console behind it. `console.debug`, or off by
  default, would be better.

- **`EntityManager` has no `update`; the method is `simulate`.** Minor, but the ECS is the
  thing a consumer touches most and the name is not the conventional one. Discovered by
  enumerating the prototype.

### Added during phase 2

- **A design document says "no implementation yet" above 3,690 lines of implementation.**
  `engine/control/first-person/DESIGN.md` opens with *"Status: **Draft** — design doc. No
  implementation yet"*, and then lists the companion files as "(planned)". All of them exist and
  are substantial. This is the one place in the engine where the documentation actively
  misleads: I nearly skipped evaluating the controller entirely on the strength of that header.
  A stale status line is cheap to fix and expensive to leave.

- **~~`ShadeMaterial.draw_side` is the model to copy.~~ Withdrawn — it was the opposite.** I
  praised this field for a docblock that says it has no effect and spells out the workaround. The
  docblock is stale: `Front` and `Double` both work, and believing it cost the port double-sided
  surfaces for its whole life (GAP-007). *(Fixed in 3.14.3 — the comment now describes what the
  field does. The point below is about what a stale comment costs, and that is not undone by this
  one being corrected.)* The two entries above and below this one are about
  documentation that is *right*; this one belongs with the `DESIGN.md` header instead, as
  documentation that is confidently wrong. A stale comment is worse than a missing one, because
  it is believed by exactly the reader who checks first.

### Added during phases 3-5

- **Required registrations are discoverable only by reading the class you did not know to
  open.** Three times now: `ColliderObserverSystem` (GAP-014), the `x-meep/image-bitmap` loader
  that the glTF loader's *own dependencies* need, and `MeshSystem3`'s `load` callback. Each is
  documented where it lives and referenced from nowhere the consumer is already looking. The
  image-loader one is the mildest and the most instructive: the error arrives from inside
  `tiny-gltf`, once per texture, as an unhandled rejection naming a type the application never
  mentioned. Sixteen identical lines that do not name the model, the material or the file.

- **`BodyKind.KinematicPosition`'s docblock is the best thing I read in the package.** It says
  the kind is reserved and not implemented, explains precisely how it misbehaves ("pose-driven
  movers currently present to the solver as stationary walls that teleport"), explains *why* it
  is deferred rather than broken (deriving velocity from transform deltas would make a spawn snap
  read as an enormous velocity), and says what to use instead. That is four things most "TODO"
  comments do not say, and it turned a potential afternoon into a two-minute decision.

- **`ShadedGeometryFlags.DeferredBoundsUpdate` documents a trade rather than a feature.** It
  gives the rule for when to set it (a transform written more than once between reads), the rule
  for when not to (written exactly once), and the measured numbers on both sides -- 20-25% off a
  frame in one direction, 10-20% worse in the other. Bobbing items and moving doors set it on
  that basis rather than on a guess.

- **`ClipListPlayer` warns once per missing clip name and prints the model's real clip list
  beside it.** The right diagnostic, in the right place, at the right frequency. It is worth
  naming because GAP-015 makes it fire with an empty name, which is the one case where a good
  message does not help -- fixing the API would let this message do its job.

- **"clip must have at least one channel" is a good assertion in the wrong place.** It fires
  inside `MeshSystem3` and names neither the model nor the clip, so a fifteen-character roster
  becomes fifteen candidates. The condition it catches is real and worth catching -- the fix on
  this side was three separate defects in the exporter (D-057) -- but the message would be worth
  the model URL. Contrast `ClipListPlayer`'s missing-clip warning, which prints the model's whole
  clip list beside the name it could not find.

- **The engine's own docblocks argue with themselves productively.** `AudioEmitterSystem`'s
  explains why only looping events take the spatially-managed path, which is exactly the fact
  that decided this port plays one-shots through sopra directly. Reading it saved a design
  mistake that would have shown up as entity churn at ten allocations a second.

---

### Added during phase 8

- **`roughness_factor` and `metallic_factor` are multipliers over the ORM sample, and reading
  them as values is the natural mistake.** `StandardShadeMaterial` documents both as "a linear
  multiplier for the sampled values", and `fragment_gbuffer.js` is unambiguous:
  `orm_sample.g * material_info.roughness_factor`, `orm_sample.b * material_info.metallic_factor`.
  With no ORM bound the sample is `PIXEL_TEXTURE_ORM`, a white pixel, so the factors *are* the
  values -- and every material this port has shipped for eight phases set them that way and was
  right to. The trap is the moment an ORM appears: the numbers that were correct as values become
  a mask over the texture, and a material left at `metallic_factor = 0` multiplies every metal in
  its ORM back to a dielectric. Nothing fails; the map renders, and it renders with no metal in it.
  glTF has the same semantics and meep's own loader gets it right, so this is a papercut for a
  consumer arriving through `gltf_create_material` and a live trap for one building materials by
  hand. One line on `texture_orm`'s docblock -- "the factors below multiply this; set them to 1
  when it is bound" -- would close it.

- **The default ORM pixel is white, which quietly makes the R channel a decision.**
  `PIXEL_TEXTURE_ORM` is `(1, 1, 1, 1)` and the g-buffer computes
  `ambient = fma(orm_sample.r, ambient_factors.x, ambient_factors.y)`. So binding an ORM whose R is
  anything other than 1.0 changes the ambient term of a material that was not asking to change it.
  That is the right default and the arithmetic is documented where it happens, but the consequence
  -- that a conventional AO channel in R is not neutral, it is a change to a second term -- is not
  stated anywhere the person packing an ORM would look. This port writes R at 1.0 and lets GTAO
  own occlusion, which is what the engine is set up for, but the decision had to be reconstructed
  from the shader source rather than read.
- **`View.visible` writes `display: none`, so a view cannot be animated in or out.** It is the
  obvious property to reach for when a screen is shown and hidden, and it is the one thing a
  fade cannot be built on: `display` is not an animatable property, and a view that sets it is
  invisible for the whole of any transition on anything else. The port's menu therefore does not
  use `visible` for its own root — it toggles a class and moves `visibility` and `opacity` — while
  using `visible` for the individual pages inside it, where an instant switch is what is wanted.
  Having both mechanisms in one screen is not confusing so much as it is a thing that has to be
  explained in a comment. `View` could offer the second: a `fade` flag, or simply documenting
  that `visible` is the instant one.
- **The engine's `attachToStorage` and the engine's `options` were built for each other and
  cannot be used together.** Filed as GAP-026 because the consequence is a silent no-op, but the
  ergonomic half is worth stating separately: everything an application needs for settings
  persistence is present, correct, and assembled in an order that means an application cannot
  reach it. Three separate readings of `OptionGroup.js` were needed before the `finally` was the
  thing that mattered.
- **`Option.fromJSON` is `this.write(json)`, with no validation of any kind.** That is a
  reasonable primitive, but it means the *only* thing standing between whatever is in persistent
  storage and the engine is the application's own `write`. A field of view of `1e9`, a `null` left
  by an older build, a boolean where a number belongs: all of them arrive. Worth a sentence in the
  docblock, because the failure is delayed to the next load and lands on a user's machine rather
  than a developer's. The port's `coerce` is where this is stopped, and it is the most-tested
  function in the menu for that reason.
- **`OptionsView` is the only shipped view for the options model, and it is `dat.GUI`.** It
  needs a `Localization` for its labels, re-reads `system_option.<path>` keys on every locale
  change, and has to clear inline styles on `requestAnimationFrame` for as long as it is linked
  because "DAT.GUI sets styles directly on the element internally" — its own comment. That is an
  entirely sensible debug view and it is not a thing a game can put in front of a player. The
  model layer underneath it (`Option`, `OptionGroup`) is good and is what this port used; the
  gap is that the only worked example of using it is the one that cannot ship.
- **`Camera.fov` is the vertical angle and the field does not say so.** `PerspectiveCamera`'s
  private `#fov` is documented — "Vertical FOV angle (Y)" — and the ECS component the
  application actually writes is `fov = new Vector1(45)` with no comment at all, sitting beside
  `clip_near` and `clip_far`, whose meaning has no axis to get wrong. Every game's field-of-view
  cvar the port's author had met is horizontal, so `camera.fov.set(90)` for `cg_fov 90` looked
  finished, and it drew **121.7 degrees across where Q3 draws 90** on a 16:9 window: every object
  in the frame at 60% of its proper size, for nine phases, on a project whose whole business is
  comparing a picture against another picture. It was eventually reported as *the weapon model
  being too far away*, which is what it looks like — the gun is the one object whose distance a
  player already knows. The cost was not the fix (`2·atan(tan(fov_x/2)/aspect)`, one function)
  but the nine phases of looking at a wrong picture without seeing it. One line on the component
  — `/** Vertical field of view, degrees. */` — would have closed it. See D-135.
- **The aspect ratio is only knowable at render time, which makes an axis conversion a per-frame
  job rather than a setup one.** `GraphicsEngine3.render` sets `camera.aspect =
  renderer.aspect_ratio` on the way past, and that is the right place for it — a camera
  describing a viewport that has since changed shape is the classic stretched frame. The
  consequence for an application converting a horizontal cvar is that there is no correct moment
  to do it *except* every frame, reading back the value the renderer last used. That works and is
  cheap; it is worth a sentence somewhere, because the obvious implementation is to convert once
  at startup against a window size that has not been measured yet.
- **`frameThrottle` makes `LabelView` text unverifiable in a hidden tab, which is where automated
  checks run.** Every `LabelView` update goes through `requestAnimationFrame`, so in a
  backgrounded tab the model moves and the DOM does not, indefinitely — the pending flag is set
  before the frame is requested and only cleared when it runs. Correct for a game and a real
  cost for a headless check: the port verified label bindings by calling `updateTransform()`
  directly and reading the model, having first spent time on a "the readout does not update" that
  was the harness. Related to D-077, and the same lesson.


### Added during phase 11

- **`NetworkSession`'s generated declaration forgets the one option a game most needs to raise.**
  The constructor destructures `frame_capacity`; the class declares `readonly frame_capacity:
  number`; the docblock two lines above the parameter explains what it sizes and says outright to
  raise it for high-RTT links. The inline object type the parameter is annotated with does not list
  it. So `new NetworkSession({ ..., frame_capacity: 64 })` is `TS2353: 'frame_capacity' does not
  exist in type ...` while the runtime honours it exactly. Every other constructor option is
  present, which is what makes it a trap rather than a gap: the natural reading of one missing key
  is "this option was removed", and the reader then has to open the `.js` to discover it was not.
  This port routes every construction through `src/net/session.ts` so the cast lives once with its
  reason attached. The fix is one line in the `.d.ts` and the `.js` needs no change at all.
  **Second instance, same shape:** `SimulatedTransport`'s constructor destructures `random_seed` and
  seeds its loss generator from it, and the `@param` block that becomes the parameter type omits it
  — so the one option that makes a lossy run reproducible does not typecheck.

- **`NetworkSession.normalize_if_dirty` is tagged `@private` in its JSDoc and is not.** The method
  restores every remote-owned component from the interpolation log after the render pass has left
  blended bytes in it, and an application has to call it: `session.tick()` *ends* with that render
  write, so anything reading a remote component on the next fixed step -- a tracked body origin, a
  mover position, an item's presence -- reads a value that was interpolated for a picture. The
  class's own docblock lists the three places it is called from and `NETWORK_PLAN.md` §3.3 names it
  as the call an application makes at exactly that point. But the `@private` tag propagates into the
  generated declaration as `private normalize_if_dirty;`, so TypeScript refuses it and the caller
  needs a cast. Same class of defect as `frame_capacity` above and the same one-line fix: the tag
  means "internal to the framework", and the declaration reads it as "internal to the class".

- **The engine's own seeded PRNG cannot be called from TypeScript.**
  `core/math/random/seededRandom.js` returns a function that also carries `setCurrentSeed` and
  `getCurrentSeed`, and its JSDoc `@returns` writes that as
  `{(function():number)|{setCurrentSeed:...,getCurrentSeed:...}}` -- a union where it means an
  intersection. The generated declaration is faithful to the JSDoc, so
  `const random = seededRandom(1234); random();` is `TS2349: This expression is not callable. Not
  all constituents of type ... are callable`. The runtime object is a function with two properties
  on it and always has been; only the type says otherwise. One character in the JSDoc (`|` to `&`)
  fixes it, and the cost of not fixing it is more than a cast: reaching for `Math.random` or writing
  a nine-line mulberry32 is what a consumer does when the supported thing does not compile, and this
  port did exactly that before the duplication was pointed out (D-172).


## 5. Performance

> **On dating.** Numbers here were taken across five sessions and two engine versions, and the
> movement path was replaced part way through. Every table has since been re-taken on meep 3.2.0
> with the shipping configuration **except the frame-rate and CPU-per-frame figures**, which need
> a browser rendering frames and could not be: the browser available for the re-take could not be
> brought to the foreground, so its page stayed hidden, `requestAnimationFrame` never fired, and
> meep's `Ticker` suspends itself at `start()` when `document.visibilityState` is `hidden`
> (D-077). Those rows say so where they appear rather than being quietly carried forward.

### Phase 0 baseline — empty lit scene

Host: Windows 11, Chrome, WebGPU on `nvidia/lovelace`. Scene is `EngineHarness.buildBasics()`
with terrain on, water off, one directional light with a 2048 shadowmap. **meep 3.0.2, at phase
0, and not re-taken** — see the note under phase 1 for why the frame-rate figures in this section
could not be.

| metric | value |
|---|---|
| FPS | 222–238 |
| render | 1.58–1.87 ms |
| simulation | 0.06–0.07 ms |
| geometry build | 0.21 ms |
| BVH update | 0.14 ms |
| Vite dev-server ready | 271 ms warm, 1212 ms after a config change forces re-optimisation |
| ES modules fetched to first frame | 250 |

Two things worth flagging early:

- **250 module requests to first frame is fine in dev and would not be fine unbundled in
  production.** It is the direct cost of the molecular-modularity design and it is the right
  trade, but it means the "no build step" path is a development-only path. Nothing in the docs
  says so.
- **The engine's own performance reporting is on by default and goes to `console.warn`.**
  `FPS: 238.12, RENDER: 1.58ms, SIMULATION: 0.06ms` at warn level, every second, mixed in with
  real warnings. Useful data, wrong channel — this made reading the console for actual errors
  materially harder during the GAP-003/GAP-004 diagnosis, because the genuine failures scrolled
  away behind it.

### Phase 1 — converted Q3 levels

Same host. Frame cost is measured by timing `entityManager.simulate()` + `graphics.render()`
in a tight loop with the camera rotating, so it is **CPU submission cost**, not GPU frame time —
`render()` returns once the frame is submitted. It is the number that bounds how much CPU a
game has left, which is the one this port cares about.

> **These two frame-cost rows are from meep 3.0.2, before the movement rewrite and before the
> lightgrid lighting, and they have not been re-taken.** Taking them needs frames, and the
> browser available in the session that would have re-taken them could not be brought to the
> foreground, so its page stayed hidden, `requestAnimationFrame` never fired and meep's `Ticker`
> stayed suspended from `start()` — the engine's own overlay reporting `SIMULATION: 0.00ms`
> throughout (D-077). Quoting them undated would have been worse than quoting them dated. Every
> other table in this section has been re-taken on 3.2.0.

| map | triangles | meshes | point lights *(then)* | CPU ms/frame | implied FPS |
|---|---:|---:|---:|---:|---:|
| `aggressor` | 3,263 | 23 | 63 | 3.96 | 253 |
| `am_thornish` | 198,740 | 45 | 147 | 7.28 | 137 |

**147 dynamic point lights cost nothing measurable.** `am_thornish` is 60× the triangles of
`aggressor` and 2.3× the lights, for 1.8× the frame cost. The clustered lighting claim in the
README holds up: the cost scaled with geometry, not with light count. Since Q3's static
lighting had to be reconstructed as dynamic lights anyway (GAP-006), this is the difference
between the port being possible and not. Those maps now carry 329 and 90 lights respectively
(D-078) and the load-time table below was re-taken with them; what has not been re-measured is
whether the *frame* cost moved, and on the evidence of the original scaling it should not have.

Simulation cost with 53 entities was **0.003 ms/frame** — below the noise floor of
`performance.now()`, and from the same un-re-taken pass as the two rows above. The ECS is not
going to be the bottleneck.

Load time, cold, from the local dev server. **Re-taken on meep 3.2.0 with the lightgrid
lighting**, and now covering all six maps rather than three:

| map | triangles | lights | fetch | materials + textures | meshlet build | lights | total |
|---|---:|---:|---:|---:|---:|---:|---:|
| `oa_dm7` | 2,947 | 38 | 9 ms | 38 ms | 53 ms | 26 ms | 126 ms |
| `aggressor` | 3,263 | 90 | 8 ms | 43 ms | 86 ms | 3 ms | 140 ms |
| `oa_dm1` | 7,532 | 33 | 11 ms | 54 ms | 84 ms | 1 ms | 150 ms |
| `oa_dm4` | 4,089 | 44 | 21 ms | 62 ms | 64 ms | 3 ms | 150 ms |
| `oa_dm5` | 107,414 | 39 | 32 ms | 52 ms | **685 ms** | 2 ms | 771 ms |
| `am_thornish` | 198,740 | 329 | 50 ms | 71 ms | **1,156 ms** | 8 ms | 1,285 ms |

Meshlet construction is 89% of load time on the largest map and is synchronous — see GAP-008.
It is the only column here that would need work in a real title, and it is the only one that
tracks triangle count at all: everything else is within a factor of three across a 67× range of
geometry.

Instantiating the lights is not a cost worth a column — 8 ms for 329 of them on `am_thornish`,
1 ms for 33 on `oa_dm1`. The 26 ms on `oa_dm7` is one sample and does not reproduce; it is left
in rather than quietly re-run until it behaved.

### Phase 2 — collision and movement

Not meep's numbers — this is the port's own arithmetic, and it does not use meep's physics
(D-007). Included because the maintainer will reasonably ask what a fixed-physics shooter costs
in pure JavaScript, and because it bears on GAP-009.

Everything ran in `Math.fround`-wrapped float32 to match the C bit-for-bit until D-174, which is the
slowest reasonable way to write it:

| suite | work | wall clock |
|---|---|---|
| `CM_BoxTrace` differential | 100,000 randomised player sweeps across 5 maps, each run twice (port + WASM oracle) | 1.47 s |
| Position tests | 100,000 degenerate traces across 5 maps, twice | included above |
| `CM_PointContents` | 100,000 queries across 5 maps, twice | included above |
| `Pmove` differential | 3 maps x 6 patterns x 40 episodes x up to 240 frames, both implementations | 2.17 s |

Reading the trace figure: 200,000 box traces against real BSP geometry in well under a second,
including the WASM half. A movement frame issues roughly ten traces, so the collision budget for
a 125 Hz server tick is not a constraint even at this precision.

Peak horizontal speed reached in the movement suite was **523 units/s against a 320 base**,
which is the number that says strafe jumping is actually working rather than merely not
crashing.

### Phase 2b — meep physics as the collision backend

Same levels, same input, three configurations: the C oracle under Emscripten, the ported
`cm_trace`, and meep's `PhysicsSystem`. The ported clipmap was bit-exact against the oracle when
these were taken (control divergence reads exactly `0.0e+0`), so every figure below is
attributable to the physics backend. Since D-174 the control's own worst single-step disagreement
with the C is 1e-3 units, against a backend divergence measured in whole units, so the attribution
still holds by three orders of magnitude. Distances are Q3 units — one unit is about 3 cm, a player is 56 units tall.

**These are the phase 6 numbers, after the standoff and the per-brush rule were corrected**
(GAP-020, GAP-019). The phase 2b figures they replace are kept below them, because the delta is
what those two entries are ultimately about — and it stands whatever the entries are graded at.
Reproduce with `npm run divergence`.

| | `oa_dm1` | `aggressor` |
|---|---|---|
| solid brushes → static bodies | 575 → 529 | 835 → 820 |
| hull generation | 7 ms | 7 ms |
| body + collider construction | 12 ms | 8 ms |
| sweeps sampled | 20,000 | 20,000 |
| agree on hit/miss | **100.0%** | **100.0%** |
| sweeps the physics blocks and the clipmap does not | 5 | 1 |
| sweeps the clipmap blocks and the physics does not | **0** | **0** |
| contact normals agreeing | 99.5% of 1,120 valid-plane hits | 99.9% of 1,319 |
| sweep fraction error, median / p90 | 0.0 / **5.3e-8** | 0.0 / **1.3e-7** |

Against phase 2b's 88.2% / 89.6% hit-miss agreement and 1.5e-3 fraction error, that is three
orders of magnitude on the fraction and a clean sweep on the predicate. The direction matters
more than the size: **zero** sweeps where the physics passes through something Q3 blocks. That
asymmetry is the safety property — a backend that misses a wall puts a player inside geometry,
and a backend that invents one costs a little movement.

Position divergence after 240 frames of identical input, both maps:

| input pattern | `oa_dm1` median / p90 / ≤1u | `aggressor` median / p90 / ≤1u |
|---|---|---|
| strafe-jump | 0.00 / 38.15 / 77% | 0.00 / 9.20 / 88% |
| bunny-hop | 0.00 / 0.09 / 97% | 0.00 / 0.68 / 91% |
| walk-into-walls | 0.00 / 0.11 / 94% | 0.05 / 3.66 / 85% |
| chaos | 0.00 / 0.00 / 100% | 0.00 / 0.00 / 99% |
| *control (ported clipmap), max* | *0.0e+0* | *0.0e+0* |

Read the medians, not the maxima. Two runs that separate at frame 100 and then explore different
parts of a level produce an arbitrarily large number; that is chaos, not error, and the `first>1u`
frame in the tool's own output is the honest way to read it. What the medians say is that the
physics backend and Q3 now agree **exactly** on the typical frame — the median is zero, not
merely small — and that strafe-jumping, the pattern most sensitive to which plane a grazing
contact reports, is still the one that eventually separates. D-031 records what is still
different and why one plausible fix for it was 8× worse.

For the record, phase 2b's table before the two gaps were fixed: strafe-jump 0.17 / 271.0 / 62%,
bunny-hop 0.06 / 0.12 / 98%, walk-into-walls 0.09 / 2.60 / 89%, chaos 0.00 / 1.28 / 90%.

Cost of the swap, for a maintainer estimating similar work: ~14 hours to get it shipping, of
which roughly 2 were `brushHull.ts` (the plane-set-to-polyhedron conversion), 2 were GAP-012, and
the remaining 10 were building the three-way measurement harness — **plus a further ~6 hours in a
later session** for the standoff and the per-brush rule, which is the part worth flagging to
anyone estimating this work — and which GAP-021 argues should have been closer to one hour with
the engine's own solver read rather than assumed absent. The first fourteen hours produced something that measured well and could not be
played; the last six are what made it playable, and they arrived as four separate bug reports
from someone in front of the screen rather than from any number in the table above.

The harness is still why the whole thing was possible — without a control that close, "close
enough" is a matter of opinion — but the harness measured 88% agreement and called it acceptable
while a player was frozen in an open corridor. The lesson is not that measurement failed. It is
that *sweep agreement* was the wrong summary statistic: the disagreements were rare, and every
one of them was catastrophic rather than small.

### Phase 6 — what a match costs, and where the collision time actually goes

Reproduce with `npm run bench-match`. Six bots and one standing player, 30 simulated seconds at
125 Hz (Q3's `sv_fps`), no renderer, no engine boot. Node v24.15.0.

**Re-taken on meep 3.2.0, with movement on `KinematicMover` (D-071, D-072).** The earlier version
of this table measured `bg_pmove` driving `PhysicsTrace`, which is now the `?move=q3` path; both
are here because the difference is the point. **The per-frame and traces-per-frame rows are
pre-D-159** and are kept as taken; the correction below says what they were actually measuring.

| | `oa_dm1` | | `aggressor` | |
|---|---:|---:|---:|---:|
| movement + collision | Q3 motor on `KinematicMover` | ported `bg_pmove` on the clipmap | Q3 motor on `KinematicMover` | ported `bg_pmove` on the clipmap |
| static body construction | 18 ms | — | 13 ms | — |
| navigation graph build | 146 ms | 27 ms | 106 ms | 21 ms |
| **simulation, per frame** | **185 µs** | 32 µs | **262 µs** | 24 µs |
| traces per frame (6 bots) | **6.0** | same by construction | **6.0** | same by construction |
| distance walked, all bots | 28,685 | 31,073 | 24,391 | 25,003 |
| shots fired | **374** | 110 | **220** | 420 |
| pickups taken | **16** | 10 | **16** | 16 |

The trace count is the number to read: **6.0 a frame against the 30.4 the old arrangement needed**,
because `KinematicMover` resolves a move in one recover-slide-ground sequence where
`PM_SlideMove` through `PhysicsTrace` issued a sweep per bump plus a ground trace plus the
per-brush re-derivation. Frame cost roughly halved on `oa_dm1` (356 µs → 185) even though each
remaining query does more work.

> **Correction, D-159: the 6.0 was not `KinematicMover`'s.** It was the bots' line of sight — all
> of it. `KinematicMover` sweeps *inside* meep and never touches the `PhysicsTrace` seam this
> harness counts, so the only thing reaching that seam in a match was `Bots.perceive`, asking a
> ray through `pm->trace` with zero mins and maxs and getting a swept `BoxShape3D` for it. Asked
> as a ray, the same six-bot match on the same host goes:
>
> | | `oa_dm1` physics | `oa_dm1` clipmap | `aggressor` physics | `aggressor` clipmap |
> |---|---:|---:|---:|---:|
> | before, per frame | 218 µs | 37 µs | 277 µs | 31 µs |
> | after, per frame | **113 µs** | 37 µs | **139 µs** | 27 µs |
> | traces per frame, before | 6.0 | — | 6.0 | — |
> | traces per frame, after | **0.0** | — | **0.0** | — |
>
> (Median of three fresh runs; this host reads higher across the board than the series in the
> table above, so read the pair, not either number against the table.) Everything the section
> below says about the *per-trace* decomposition stands — that is a microbenchmark of
> `PhysicsTrace` and is unaffected. What does not stand is any reading of the per-frame figures as
> the cost of the shipping movement path: on the shipping path, after D-159, a match makes no
> `PhysicsTrace` call at all. How many queries `KinematicMover` issues internally is a question
> this harness has never been able to answer, and the 6.0 was never it.

For the record, the arrangement this replaced — `bg_pmove` driving meep's physics through
`PhysicsTrace`, measured on 3.0.2: 356 µs and 30.4 traces a frame on `oa_dm1`, 248 µs and 25.2 on
`aggressor`.

The two backends produce the same match — the bots walk the same distance to within 3%, take the
same pickups, fire a comparable number of shots — and one costs several times what the other does:
**six to eleven times** as this was first written (185 µs against 32 on `oa_dm1`, 262 against 24 on
`aggressor`), **three to five** once the line of sight stopped being a swept box (113 against 37,
139 against 27). A whole deathmatch at any of those figures is nothing next to a 16.7 ms budget, so
this is not a performance problem for this port. It is a *finding*, and it wanted decomposing:

| one trace on `oa_dm1`, meep 3.2.0 | |
|---|---:|
| `PhysicsTrace.trace` — the `?move=q3` path | 3.72 µs |
| `boxTrace` — ported clipmap, answering the entire question | 0.29 µs |
| of that path: `shape_cast` alone | 3.05 µs |
| of that path: `overlap_shape` alone | 1.12 µs |
| of that path: `traceBrushList` over 8 brushes | 0.21 µs |

Mean of 20,000 calls after a 2,000-call warm-up, shapes cached exactly as `PhysicsTrace` caches
them, so this is not measuring allocation.

**The part that decides the answer is the cheapest line in the table.** `traceBrushList` is the
ported `CM_TraceThroughBrush`: it produces the fraction, the contact plane, `startsolid` and
`allsolid`, and it costs 0.21 µs. `shape_cast` costs fourteen times that to find which body is
nearest, and its own fraction and normal are then discarded on every blocking contact (GAP-019,
GAP-012). The complete ported clipmap — BSP tree descent, leaf gather, every brush test — answers
the whole question for less than a tenth of what `shape_cast` costs on its own.

**This table is now about the road not taken.** It measures `?move=q3`, the configuration that
kept Q3's contact semantics on meep's broadphase. The shipping path does not do this any more: it
asks `KinematicMover` for a move and gets one — through no counted seam at all, see the D-159
correction above; "6.0 queries a frame instead of 30.4" was the bots' line of sight. The
decomposition is kept because it is the clearest statement of what reproducing another engine's
narrowphase costs, and because the ratio is the evidence behind GAP-021's argument that a consumer
should adopt the solver rather than rebuild around the queries.

Two things follow, and the maintainer should weigh them separately:

- **This is not a criticism of `shape_cast`'s implementation.** It is doing more: a general
  convex-vs-convex sweep against a broadphase that supports arbitrary shapes and moving bodies,
  where the clipmap is a BSP descent over axis-aligned brushes with precomputed planes and a
  fixed contents mask. Special-purpose beats general-purpose; that is what special-purpose is
  for. The number is here because a maintainer sizing "should the engine offer a character
  controller" needs to know the shape of the trade.
- **It is the cost of this port's own constraint, not a price the engine imposes.** An earlier
  version of this paragraph attributed the 11× to two gaps and said closing them would collapse
  three queries into one. That was wrong in a way worth correcting rather than deleting: meep
  ships `KinematicMover`, whose whole job is to be the one query, with the standoff and the
  depenetration built in. A consumer using it pays for a sweep. This port cannot use it, because
  `move()` *is* the slide loop and the brief makes `PM_SlideMove` fidelity non-negotiable — so
  what the 11× measures is **what it costs to keep Quake III's arithmetic while running on meep's
  broadphase**, which is a trade this port chose. See GAP-021.

  The residual engine-side ask is small and stands: a directional term on the sweep result — the
  separating-axis distance at `t = 0` signed against the sweep direction, already computed and
  discarded — would let a consumer distinguish "resting against" from "moving into" without the
  second `overlap_shape` query, which is the 1.12 µs row.

Two ratios in this section point in opposite directions and it is worth being explicit about
which is which. **Per trace**, the `?move=q3` path costs 13× the clipmap (3.72 µs against 0.29).
**Per frame**, the shipping path costs 3× the clipmap on `oa_dm1` (113 µs against 37, post-D-159)
— better than the per-trace figure, because `KinematicMover` resolves a move inside meep where
`PM_SlideMove` asked 30.4 separate questions. Fewer, more expensive queries beat many cheap ones
here, and that is the argument for the solver in one line. The second clause of that sentence used
to cite "6.0 questions a frame"; those six were the bots' line of sight and are gone — D-159.

One more thing about where the per-trace cost goes: the expensive branch of `PhysicsTrace` is the
one taken at a *resting* contact, where `shape_cast` reports `t ≈ 0` and the whole per-brush
re-derivation — `overlap_shape`, the neighbour gather, `traceBrushList` — has to run to decide
what kind of contact it is. A player standing on a floor is in that branch every frame; the
microbenchmark's mid-air sweeps mostly are not, so the per-trace number above understates it.

### Phases 3b-5 — items, movers, characters, audio, bots

Same host. Load-time figures are from `oa_dm1`, which is a small map; `am_thornish` is the large
one and is called out where it differs. Re-taken on meep 3.2.0 except where a row says otherwise.

| stage | cost | note |
|---|---|---|
| static bodies from brushes | 18-30 ms | 529 bodies on `oa_dm1`, 10 ms of it hull generation |
| items: place and build | 36-88 ms | 31 pickups, 55 drawn pieces, meshlets built lazily |
| movers | <1 ms | 6 brush entities, 6 kinematic bodies |
| navigation graph | 146-289 ms | 783 nodes, 1,975 links, 211 drops -- built through the *physics* trace, which is why it is not the 27 ms the clipmap takes. The range is headless to browser on the same map |
| characters | ~40 ms each, async | 15 models, 3 to 10 mesh nodes each; fetched and built off the critical path |
| sound bank | one fetch | 97 names over 77 files, 8.0 MB |

Per frame, measured by driving the simulation directly:

| | cost | taken on |
|---|---|---|
| 6 bots: perception, tree, `Pmove`, character placement (browser, with models) | 1.3-1.8 ms | 3.0.2, ported `bg_pmove`; **not re-taken** |
| 6 bots: the same simulation with no presentation layer (`npm run bench-match`) | **0.113 ms** on `oa_dm1`, 0.139 ms on `aggressor` | post-D-159; was 0.218 / 0.277 on this host when a bot's line of sight was a swept box |
| the same, on the ported path (`?move=q3`) | 0.037 ms / 0.027 ms | post-D-159 |
| of which planning, when it runs | one BFS plus one A* per bot, at most every 0.25 s | |

The headless row was 0.36 ms when the bots ran `bg_pmove` through `PhysicsTrace`; moving them
onto `KinematicMover` roughly halved it, for the reason the phase 6 table gives — 6.0 traces a
frame instead of 30.4.

The browser row is the one that could not be re-taken, and the gap between the two rows is why
it is still here rather than deleted. They are the same simulation code and they differed by a
factor of four: roughly three quarters of "bot cost" in the browser was `Character.place` writing
30 rigged parts' worth of `Transform`s and the clip player consuming them, not AI. That ratio is
the point, and it does not depend on which solver is underneath. A maintainer reading "bots cost
1.8 ms" should know they are reading the cost of drawing six animated characters as much as of
thinking for them.

The bot cost is worth two further notes. It started at 3.7 ms a frame for *six stationary bots*,
all of it A* failing to route to the same unreachable item every frame -- a reachability pass
before scoring fixed the behaviour and the cost together. And the planning rate limit is not a
tuning knob for performance so much as a correctness one: the planning branch is the tree's
fallback, so it runs on every frame a bot has nothing else to do.

The character pipeline is offline and worth recording for anyone estimating similar work: 15
characters, 30 rigged parts, 5.8 seconds total, including the skinning decomposition (k-means over
vertex trajectories, then Kabsch per cluster per frame, then reassign, six passes).

### Asset pipeline, for scale

Not meep's numbers, but they establish what the engine was fed. 4,370 files flattened from 8
pk3s in Q3 load order; 104 `.shader` scripts yielding 2,226 entries and 1,960 unique shader
names, with 250 name collisions across files and 36 parse warnings. The Q3 → PBR projection
drops, in total across the OA shader set: 1,588 `tcMod`, 925 non-benign `rgbGen`, 786 `tcGen`,
410 `alphaGen`, 376 `deformVertexes`, 90 `animMap`, 1 `videoMap`. That is
the measured lossiness of the material conversion — every one of those is a surface that animated
in Q3 and does not here.

**One category left this list rather than shrinking, and it is the only one that has.** The set's
single `alphaFunc LT128` was counted here until D-153, on the argument that an inverted alpha test
cannot be written as a cutoff. True of the transparency slot, which has one number to say it in;
untrue of the glow map that particular test was gating, which is a texture and states a per-texel
test exactly. It was OA's plasma gun, and dropping it had the port emitting all of `skin.tga`
where Q3 emits the 1.8% of it under alpha 128 — so the number was not measuring lossiness so much
as recording where a conversion had thrown away something it could have kept. Nothing else in the
list has that property: the remaining 4,176 are animation and view-dependence, and this projection
is static.

**Every number in that paragraph moved in D-083, and two of them moved for reasons worth
separating.** The entry and collision counts went *up* because the reader was mis-tracking brace
depth: a line ending in `}` never closed its stage, so the rest of that shader was swallowed into
it and the entry ran on past its own end. Thirty-six lines across five scripts are written that
way, and recovering them is where the 72 extra entries came from. The parse warnings are the same
36 lines, which the reader still cannot split back into separate directives and now says so.

The drop counts went *down* for the same reason — directives swallowed into an over-long stage
were being counted twice over — except `deformVertexes`, which went from 2 to **376**. That one
was never a measurement: `deformVertexes` is only ever written at shader level and the counter
only ever read stages, so the two it found were two that the brace bug had misfiled. It is the
largest single category of dropped *geometry* animation in the set — every flame that flickered,
every banner that waved, every sprite that faced the camera — and the report had it at two.

### Networking — what a match costs

`NETWORK_PLAN.md` §7's two tables. Both are taken with the rig (`test/net/rig.ts`), which runs a
real `Host` and real `NetClient`s in one process over real transports, on meep 3.14.5. No renderer
is involved in either.

**Six clients rather than the plan's eight.** `oa_dm1` has seven spawn points and the host gives one
to every bot as well, so eight humans and four bots do not fit the map. The figures are per client
and the trend across the rows is what the tables are for.

**The session runs at 30 Hz** (D-184). Both tables were first taken at 60 and are given at both
rates, because the comparison is the most useful thing in them.

#### Bandwidth, per client, six clients and four bots all moving and shooting

| link | 60 Hz down | 30 Hz down | 60 Hz up | 30 Hz up |
|---|---:|---:|---:|---:|
| loopback, 0 ms | 88.7 KB/s | **45.8 KB/s** | 2.9 | 1.5 |
| 80 ms RTT, 10 ms jitter, 1% loss | 540 KB/s | **201 KB/s** | 9.5 | 3.5 |

#### The same thing at sixteen players, which is what the protocol is sized for

Taken separately (`test/net-bandwidth.test.ts`), at 30 Hz, eight clients and eight bots all running
and firing, counting **every byte across the transport** — channel and fragment headers included,
which the rows above do not have. Latency is **one way**, so the 80 ms row is a 160 ms round trip.

| link | players | down / client | up / client | host out, total |
|---|---:|---:|---:|---:|
| loopback | 16 | **62.6 KB/s** | 1.5 KB/s | 501 KB/s |
| 80 ms each way, 20 ms jitter, 2% loss | 16 | **245 KB/s** | 9.8 KB/s | 1,960 KB/s |
| loopback | 10 | 46.3 KB/s | 1.5 KB/s | 278 KB/s |

**Upstream is not the problem and never becomes one**: a client sends its own command and nothing
else, so it does not grow with the population — only with the link, because the client re-sends its
unacked frames exactly as the host does. 1.5 KB/s clean, 9.8 on a real link.

**Downstream is the problem, and it is one payload under two multipliers.**

1. **A tick does not fit a packet.** Sixteen players' state is **2,136 bytes** to one client against
   a channel payload of **1,191** (MTU 1,200 less a 9-byte header), so every tick is fragmented —
   **93% of the downstream is FRAGMENT packets on a loopback**, where the re-send window is one frame
   deep and cannot be blamed. At ten players it is still 90%, so the crossing is below the population
   this port already supports.
2. **Every frame is on the wire once per frame of round trip.** `flush_outbound` packs
   `[last_acked + 1, current]` each tick, so the 160 ms link costs **3.9×** the loopback. This term
   is invisible on a loopback and dominates everywhere else.

**And none of that is a problem, which is the conclusion this section had been avoiding.** 245 KB/s
is **1.96 Mbit/s** down. That fits inside plain HSPA, is nothing on LTE or anything after it, and is
a quarter of the worst home broadband still being sold. The client side of this is fine and was fine
at ten players too.

**The 48 KB/s "budget" does not survive being looked at.** It appears exactly once, in
`NETWORK_PLAN.md` §7 — "the budget to assert is 48 KB/s downstream at 0 RTT" — with no derivation,
no target connection and no date. 48 KB/s is 384 kbit/s, which is a 1999 number: Q3's own `rate`
cvar defaulted to about 25 KB/s because it was written for modems. Measuring a 2026 port against it
and reporting "5× over budget" is arithmetic against a number nobody has justified, and it is the
same mistake as D-195 — treating a line in a plan as a specification instead of asking what it is
for. Every "inside the budget" and "over the budget" claim in this section should be read as "inside
or over an undated number", including the ones that pass.

**What is worth caring about, stated at its real size.**

- **Host egress**, and only at scale. 1,960 KB/s out is ~16 Mbit/s for eight connected humans. That
  is unremarkable for one match in a datacentre, awkward for a listen server on a home upstream, and
  it multiplies by the number of concurrent matches — so it is a hosting cost line, not an
  engineering blocker.
- **Metered connections.** 245 KB/s is ~880 MB an hour. A product decision about who the game is for,
  not a defect.
- **Packet rate is not a concern**, which is worth writing down because it looks like one: ~326
  packets/s per client at 80 ms is ~2,600/s out of the host for eight, and a server process handles
  that without noticing.

**So quantisation is demoted from "the lever" to "worth doing for a different reason".** Not
bandwidth — getting a tick under the MTU would take the fragment and reassembly path out of the hot
path and roughly halve the packet count, which is a simplicity and robustness argument. **27 of
`NetPlayerState`'s 70 bytes are `float32`** — position, velocity and ground normal — where Q3 sent
quantised 16-bit, and that alone is most of the way there at sixteen players. It is not urgent: no
measurement in this report currently blames fragmentation for anything, and the delivery census at
80 ms with 2% loss (`test/net-delivery.test.ts`) does not show reassembly failing.

**The 48 KB/s downstream budget is met at 30 Hz and was not at 60** — read with the caveat above
about where that number came from. Halving the rate halved the
clean-link cost, which is what a per-tick replication model should do, and cut the delayed-link cost
by 63% — more than half, because the action stream's owed range is counted in *frames* and there are
half as many of them between one acknowledgement and the next.

**It is met, and the structural problem is not solved.** Q3 delta-compresses each client's snapshot
against the last one *that client acknowledged*; meep sends every component that changed since the
last tick, with no per-client baseline. Ten moving slots is still ten players' worth of state to each
of six clients every tick, and `NetPlayerState` is still 70 bytes of `float32` where Q3 sent
quantised 16-bit positions. What the rate change bought is headroom, not a fix: the three levers —
**relevance culling**, a lower publish rate for remote slots than for the local prediction, and
**quantisation** — are all still the answer.

**One correction to the paragraph above, and one lever struck off it (D-195).**

**"No relevance filtering" was wrong about the engine.** meep has the hook and it is fully wired:
`NetworkSession` takes a `scope_filter`, `Replicator.pack_for_peer` consults
`is_entity_in_scope(peer_id, network_id)` for every record and writes no packet at all for a peer
with nothing in scope, and **component mutations are actions** — `net_mutate_component` becomes a
`ReplaceComponentAction` — so a filter would cover the whole of this traffic and not just the game's
own events. The half that was right is the baseline: there is no per-client delta, so filtering
removes entities and does not make the ones that stay cheaper.

**And "relevance culling" should not have been on the list of three levers at all, which is this
report's mistake and not the engine's.** A PVS filter was built against that line, measured at 55% of
the downstream on `oa_dm1` and 0.1% on `am_thornish`, and then **removed** — because saving bandwidth
by not telling a client about a player is the wrong trade in this genre, and the measurement was
answering a question that should not have been asked:

- **The information it withholds is the information you need earliest.** A player rounds a corner and
  shoots. Under a visibility filter they enter your set and are gone again inside a round trip, so the
  first you hear of an opponent is at the moment they are already shooting — and every PVS boundary in
  the level is exactly where a fight starts. A bandwidth lever whose error is concentrated at the
  corner of a room is not a bandwidth lever, it is a gameplay regression with a nice number attached.
- **It has no graceful degradation.** Quantisation and a lower remote publish rate lose *precision*,
  which shows up as a slightly coarser or slightly older opponent. A visibility filter loses the
  *entity*. One is a knob and the other is a cliff.
- **And it earns nothing on the rendering side**, which is where PVS pays for itself in an engine that
  needs it: Shade is GPU-driven with frustum and occlusion culling, so a precomputed cluster set adds
  a second, coarser, offline answer to a question the renderer already answers per frame.

The two levers that remain are the ones that degrade: **`NetPlayerState` is 70 bytes and 27 of them
are `float32` position, velocity and ground normal** where Q3 sent quantised 16-bit — and a **lower
publish rate for remote slots than for the local prediction**, since the local one is what the
short-circuit compares and the remote ones are only drawn. Neither has been built. The culling
measurement is kept in D-192 and D-195 because the numbers are real and someone will propose this
again.

#### Host CPU, `Host.step` alone

Clients' own simulation is not charged to the host: the rig runs it in the same process, and counting
it would make a dedicated server look six times more expensive than it is.

| clients | bots | 60 Hz mean | 30 Hz mean |
|---:|---:|---:|---:|
| 0 | 4 | 0.334 ms | 0.42 – 0.71 ms |
| 2 | 4 | 0.561 ms | 0.65 ms |
| 4 | 4 | 0.931 ms | 1.15 – 1.74 ms |
| 6 | 4 | 1.993 ms | 0.97 – 2.16 ms |

**Read the per-second row, not the per-frame one.** A host frame does the same work whatever the rate,
so the per-frame figures above are within run-to-run noise of each other and say almost nothing. The
30 Hz column is given as a range across five runs on purpose: the zero-client baseline alone drifted
from 0.42 to 0.71 ms between runs on a contended machine, and quoting a single figure from that would
be quoting the machine rather than the code.

What does change is CPU per second of match, by the ratio of the rates:

| | 60 Hz | 30 Hz |
|---|---:|---:|
| six clients, four bots | **120 ms/s** | **29 – 65 ms/s** |

**The superlinear trend survives the rate change and is the finding that matters.** At 60 Hz the
marginal cost of a client was 114 µs each for the first two, 185 for the next two and 531 for the
last two; at 30 Hz the shape is the same, roughly 184 µs per client from zero to four and 408 from
four to six. That is an `O(n²)` signature either way, with two candidates in the same place — every
slot's state replicated to every other client, and every character body a broadphase pair with every
other. Halving the rate halves the constant in front of it and does not change the exponent.

**The relevance culling this asked for independently was built and then removed (D-192, D-195).** It
did cut the packet count by a quarter on `oa_dm1` as well as the bytes by half, which is this table's
currency rather than the other one's — and it bought that by not telling a client about players it
might be about to fight, which is not a trade this genre can make. What the measurement does still
say is that the first candidate above (every player's state replicated to every other client) is
where the cost is, and that the second (every character body a broadphase pair with every other) was
never addressed at all — culling changed nothing about the broadphase, because the bodies exist
whether or not anybody can see them.

#### What else the rate change moved

- **Event delivery under loss became exact.** At 60 Hz the worst link delivered 506 of 516 event
  actions (GAP-043's residual, D-177); at 30 Hz all three links deliver everything — 224/224,
  144/144, 97/97. Halving the frame rate halves the owed range the action stream has to carry between
  acknowledgements, so it stops running out of packet before it runs out of frames.
- **Movement changed, and this is the cost.** `bg_pmove` is stepped at the session rate on the
  networked path, and `PmoveSingle` is not linear in its step. Measured on the same strafe-jump
  chain: top speed **466 u/s at 16 ms steps against 445 at 33, −4.5%**, with the same commands landing
  the player about **forty units apart after five seconds**. Single-player still steps on the engine's
  60 Hz fixed update, so the two halves of this port no longer run the same movement.
  `test/player-slot.test.ts` holds that split as an assertion rather than leaving it to be noticed.

Reproduce with `npm run bench-net`; the bandwidth figures are printed by
`test/net-bandwidth.test.ts` on every run.

---

## 6. Engine bugs

Behaviour that contradicts the engine's own documentation, its own package manifest, or its own
emitted types. Every reproduction here is the whole reproduction — no engine boot, no graphics
device, no application — and every one was re-run against **3.2.0** after the upgrade.

**Status after 3.2.0:** BUG-6 and BUG-7 are fixed. BUG-1 to BUG-5 still reproduce exactly as
written; the `.d.ts` error count moved from 664 across 152 files to **674 across 154**, which is
drift rather than change. **BUG-8, BUG-9 and BUG-10 are new and live on 3.2.0** — BUG-8 was found while
confirming BUG-7's fix, in the defect in BUG-7's own published reproduction, BUG-9 while
rebuilding the transparency route (D-083), and BUG-10 by a maintainer asking why collected
pickups were still lying on the floor (D-086) and then, the same day, why the weapon just switched
away from was still hanging in mid-air (D-088).

**Status after 3.8.0:** BUG-11 to BUG-16 were added after the paragraph above was written, and the
three physics defects among them were found and fixed inside four releases -- BUG-14 in 3.6.0,
BUG-15 in 3.7.0 (a regression that 3.6.0's own fix introduced), BUG-16 in 3.8.0. All three are kept
in full even though none of them reproduces any more: a reader's copy of the package may be older
than 3.8.0, and in each case the shape is the transferable part. BUG-12 is fixed as of 3.6.0; the
rest carry their own status lines.

These are separated from the gap register on purpose. A gap is "the engine does not do this"; a
bug is "the engine says it does this and does something else". The second kind is more expensive
per line of documentation, because the reader who checks first is the one who gets caught.

### BUG-1 (fixed in 3.15.0): `new Animation({ clips })` accepted the documented type and silently discarded it

**Fixed by removing the constructor argument entirely** -- `Animation.fromJSON(json)` or
`clips.add(clip)`, and the constructor asserts if it is handed anything. Kept in full because a
reader's copy of the package may be older, because the *shape* is the transferable part, and because
the migration has a sting in it: the argument is still typed `constructor(...args: any[])` in the
emitted `.d.ts` (BUG-5's family), so a TypeScript consumer gets no compile error and finds out at
runtime. See GAP-015's entry and D-198.

`Animation`'s constructor documents `@property {List.<AnimationClip>} clips` and its field is
`@type {List<AnimationClip>}`. It forwards to `fromJSON`, which rebuilds each entry with
`AnimationClip.fromJSON` — and that reads `json.name` only `if (typeof json.name === "string")`.
On a real `AnimationClip`, `name` is an `ObservedString`, so the branch does not fire.

```js
import { Animation } from '@woosh/meep-engine/src/engine/ecs/animation/Animation.js';
import { AnimationClip } from '@woosh/meep-engine/src/engine/ecs/animation/AnimationClip.js';

const clip = new AnimationClip();
clip.name.set('TORSO_STAND');
clip.repeatCount.set(-1);

const animation = new Animation({ clips: [clip] });
const stored = animation.clips.get(0);

stored instanceof AnimationClip;   // true
stored === clip;                   // false  <- rebuilt
stored.name.getValue();            // ""     <- name gone
stored.repeatCount.getValue();     // 1      <- -1 gone
```

Every diagnostic reports success: the list is the right length, the entry is an `AnimationClip`,
no error is thrown. The model is loaded, both skins are present, and nothing ever plays, because
no clip in the model matches a clip named `""`. Cost: about an hour, all of it spent looking at
the *model* pipeline, since the clip list looked correct.

Fix: accept both forms — `if (c instanceof AnimationClip) use it` before falling through to
`fromJSON` — or make the JSDoc say `Object[]`. Either is a two-line change. Filed at phase 4 as
GAP-015; restated here because it is a contradiction rather than an absence. *(3.15.0 took a third
option and removed the constructor argument, which resolves the contradiction rather than choosing
a side of it.)*

### BUG-2: `EngineHarness` hard-imports a peer dependency the package's own manifest marks optional

`@woosh/meep-engine/package.json` declares:

```json
"peerDependencies":     { "dat.gui": ">=0.7.0", "stats.js": ">=0.17.0" },
"peerDependenciesMeta": { "stats.js": { "optional": true } }
```

and `src/engine/EngineHarness.js` line 1 is:

```js
import Stats from "stats.js";
```

Top level, unconditional, in the module that is in practice the entry point. Install the package
without the optional peer and the documented on-ramp fails to resolve. The manifest and the
module disagree, and the manifest is the one a consumer reads.

Fix: dynamic `import()` inside `addFpsCounter`, or drop the `optional: true`. Filed as GAP-003.

### BUG-3: `exports` omits `./package.json`

```js
require.resolve('@woosh/meep-engine/package.json');
// Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: Package subpath './package.json' is not
// defined by "exports"
```

`exports` lists `./build/*`, `./src/*`, `./editor/*` and `./*.md`. Locating a package root by
resolving its `package.json` is what build tooling does; here it throws, and the error arrives
from inside a bundler config rather than from anything the consumer wrote. Node's own
documentation recommends exporting it for exactly this reason. One line. Filed as GAP-003.

### BUG-4: `Terrain` cannot be told where its worker lives

```js
// src/engine/ecs/terrain/ecs/makeTerrainWorkerProxy.js
export function makeTerrainWorkerProxy() {       // <- no parameters
    workerBuilder.importScript('bundle-worker-terrain.js');   // <- resolved against document origin
}

// src/engine/ecs/terrain/ecs/Terrain.js:99
__buildWorker = makeTerrainWorkerProxy();        // <- no argument
```

The file ships in `@woosh/meep-engine/build/`, which is not the web root of any application, and
there is no parameter to say so. The sibling case, `ThreadedImageDecoder`, *does* take a
`worker_path` — so the API shape exists and this one call site did not get it. Two uncaught
promise rejections per terrain, and terrain is on by default in `EngineHarness.buildBasics()`.
Filed as GAP-004.

### BUG-5: the emitted `.d.ts` files do not typecheck, and it is systematic

With this project's own import surface and `skipLibCheck: false`:

```bash
npx tsc --noEmit --skipLibCheck false
```

**674 errors across 154 `.d.ts` files** on 3.2.0 (664 across 152 on 3.0.2). The distribution
says what is wrong:

| errors | code | cause |
|---:|---|---|
| 544 | TS2304 / TS2552 | a name used in the type is never imported into the `.d.ts` |
| 79 | TS2339 | property does not exist on the declared type |
| 33 | TS2416 | an override is incompatible with the base class it declares |
| 8 | TS2425 | a class declares a property the base declares as a method |

The top undefined names are `BinaryBuffer` (58), `Class` (30), `Vector3` (26), `int` (21),
`AssetManager` (17), `View` (15). Two distinct generator faults, both mechanical: a JSDoc type
referenced without a matching `import` produces a declaration referring to a name that is not in
scope, and JSDoc pseudo-types (`int`, `Class`, bare `T`) are emitted verbatim as TypeScript
identifiers.

The consequence is not cosmetic. `skipLibCheck: true` is forced on the consumer, and it is not
scoped to one package — it disables declaration checking for **every** dependency in the project.
A TypeScript consumer of this engine cannot typecheck any of their other libraries.

Two individual cases cost this port real time and are worth naming, because they are the ones
where the emitted type contradicts working code rather than merely failing to resolve:

- **`LabelView`.** Its implementation is `constructor(model, { classList = [], ..., size, css } =
  {})` — the whole bag defaults, so every field is optional at runtime. Its JSDoc brackets four of
  the six and forgets `size` and `css`, so the emitted type declares those two **required**:

  ```ts
  new LabelView(new ObservedString('hi'), { classList: ['x'] });
  // TS2345: ... is missing the following properties: size, css
  ```

  A call the implementation explicitly supports is rejected at compile time.
- **`Collider.shape`** is `AbstractShape3D`, and `AbstractShape3D.equals` is declared
  `<T extends AbstractShape3D>(other: T) => boolean`. Every concrete shape narrows it to
  `(other: BoxShape3D) => boolean`, which is not assignable to the generic form — so *no concrete
  shape is assignable to the field that exists to hold one*. Filed as GAP-013.
- **`CheckboxView`**, found while building the menu, and the worst of the three because it is
  wrong in the direction that still compiles. The implementation is
  `constructor({ value, invert = false })`. The emitted declaration is
  `constructor(_: ObservedBoolean)` — the generator took the JSDoc's `@param {ObservedBoolean}
  value` for the whole parameter — so the call the class supports is *rejected* and a call that
  destructures to `{ value: undefined }` and throws is *accepted*:

  ```ts
  new CheckboxView({ value: model });  // TS2345: rejected. Works at runtime.
  new CheckboxView(model);             // accepted. Throws at runtime.
  ```

  `EmptyView`, `ButtonView` and `DropDownSelectionView` have the same fault with less
  consequence — the bag is typed as one of its own fields, so correct calls are rejected but the
  wrong call does not typecheck either. `EmptyView.group`, two lines below the constructor with
  the same shape, is typed correctly, because its options bag has an `@param` of its own. That is
  the whole difference, and it is a difference in how the JSDoc was formatted.

All of these are corrected in this port with narrow local types rather than `any`, per the brief:
`src/client/ui/meep.ts` and `src/client/PhysicsWorld.ts`.

### BUG-6 (fixed in 3.2.0): `ShadeMaterial.draw_side`'s docblock described a limitation that no longer existed

On 3.0.2:

```js
// src/shade/renderer/material/ShadeMaterial.js:26
/**
 * Does not affect the actual drawing. Drawing is always done with "Front" mode, with
 * backfaces always being culled.
 * If you want double-sided drawing - you need to clone the geometry and flip normals.
 */
draw_side = ShadeDrawSide.Front;
```

On 3.2.0 the same docblock reads *"Which faces of the geometry are drawn. Faces that are not drawn
are culled, back faces that are drawn are shaded with a flipped normal."* — which is what the code
does. Fixed.

`ShadeDrawSide.Double` works. Setting it is all that is required, and it is what Q3's `cull none`
surfaces need — grates, railings, banners, flags, flame sprites; five materials on `oa_dm1`,
eight on `oa_dm5`, seven on `am_thornish`.

The cost of this one is the clearest argument in the report for treating stale documentation as a
defect: double-sided surfaces went unimplemented for the whole port on the strength of a comment,
by a reader who checked before using the field. It was found only when a later pass questioned
the note. `Back` is the value that genuinely misbehaves on a hand-built material, and the docblock
does not say so. Filed, and withdrawn as a gap, as GAP-007 — whose docblock 3.14.3 has since
corrected.

### BUG-7 (fixed in 3.2.0): `raycast` reported an immediate hit for a ray starting inside a hull's AABB but outside the hull

**Reported against 3.0.2, fixed in 3.2.0, confirmed here.** Kept in full because the fix is the
end of the story rather than the whole of it, and because the reproduction I first published was
itself defective in a way worth reading.

Found in phase 6 by moving the port onto meep's own `KinematicMover` (D-071), which is the point:
three sessions of building character movement on `shape_cast` and `overlap_shape` found no engine
bug at all, and thirty minutes of using the engine's own solver found this one.

```js
import { PhysicsSystem } from '@woosh/meep-engine/src/engine/physics/ecs/PhysicsSystem.js';
import { RigidBody }    from '@woosh/meep-engine/src/engine/physics/ecs/RigidBody.js';
import { Collider }     from '@woosh/meep-engine/src/engine/physics/ecs/Collider.js';
import { BodyKind }     from '@woosh/meep-engine/src/engine/physics/ecs/BodyKind.js';
import { ConvexHullShape3D } from '@woosh/meep-engine/src/core/geom/3d/shape/ConvexHullShape3D.js';
import { SphereShape3D }     from '@woosh/meep-engine/src/core/geom/3d/shape/SphereShape3D.js';
import { Transform } from '@woosh/meep-engine/src/engine/ecs/transform/Transform.js';
import { Ray3 } from '@woosh/meep-engine/src/core/geom/3d/ray/Ray3.js';
import { PhysicsSurfacePoint } from '@woosh/meep-engine/src/engine/physics/queries/PhysicsSurfacePoint.js';

// A right-triangular prism -- a ramp. It fills half of its own AABB.
// Faces wound consistently outward; see the note below on why that matters.
const shape = ConvexHullShape3D.from(
    new Float32Array([-1,-1,-1,  1,-1,-1,  1,1,-1,  -1,-1,1,  1,-1,1,  1,1,1]),
    [0,2,1,  3,4,5,  0,1,4,  0,4,3,  1,2,5,  1,5,4,  0,5,2,  0,3,5]
);

const sys = new PhysicsSystem();
const body = new RigidBody(); body.kind = BodyKind.Static;
const collider = new Collider(); collider.shape = shape;
const transform = new Transform(); transform.position.set(0, 0, 0);
sys.link(body, transform, 1);
sys.attach_collider(1, collider, transform, 1);

// Inside the AABB, plainly outside the wedge (which only fills y <= x).
const p = { x: -0.9, y: 0.9, z: 0 };

sys.overlap(SphereShape3D.from(1e-4), p, {x:0,y:0,z:0,w:1}, new Uint32Array(8), 0);
// -> 0 bodies.  Correct.

const ray = new Ray3();
ray.setOrigin(p.x, p.y, p.z);
ray.setDirection(0, -1, 0);
ray.tMax = 5;
sys.raycast(ray, new PhysicsSurfacePoint());
```

| meep | result | |
|---|---|---|
| 3.0.2 | `t = 0.0000`, normal `(-1.00, 0.00, 0.00)` | wrong: the ray origin is not inside the hull |
| **3.2.0** | `t = 1.8000`, normal `(-0.71, 0.71, 0.00)` | exactly right: the slope, where it should be |


`overlap` and `raycast` disagree about whether the same point is inside the same body, and
`overlap` is the one that agrees with the geometry. The `t = 0` plus a face normal is the
signature of inside-body handling: the ray is being treated as originating within the shape, which
is true of its bounding box and false of the shape.

**Why it matters beyond a wrong number.** `KinematicMover._categorizeGround` decides walkability
with a centre raycast from `stepHeight` above the feet, and its docblock is explicit that a steep
normal there means a genuine slope and therefore *not grounded*. Above any brush that does not
fill its bounding box, that probe returns `t = 0` with a downward normal, so the player rests on
the surface and is never grounded: gravity keeps being applied and cancelled, `grounded` stays
false, and every consumer of it -- jump, animation, footsteps, the ground-stick -- is wrong.

Quake III levels are built from brushes and a large fraction of them are wedges, ramps and cut
corners, so this is not an exotic shape. **Measured across whole levels**, by casting the probe
`KinematicMover` casts at every node of the navigation graph:

| map | `t = 0` inside a body, 3.0.2 | 3.2.0 | real surface, 3.0.2 | 3.2.0 |
|---|---:|---:|---:|---:|
| `oa_dm1` | 1.3% | **0.0%** | 96.0% | 97.1% |
| `oa_dm4` | 4.5% | **0.0%** | 95.2% | 99.2% |
| `aggressor` | **10.4%** | **0.0%** | 84.0% | 92.5% |

The false hits are gone and the real ones went *up*, which is the shape a correct fix has.

**The downstream effect is the part worth quoting**, because it is what a consumer feels. Bots on
`aggressor` -- the map with the worst probe-failure rate -- over a 30-second match:

| | grounded | stuck | shots fired | pickups |
|---|---:|---:|---:|---:|
| 3.0.2 | 51.6% | 23.3% | 10 | 13 |
| **3.2.0** | **89.4%** | **4.4%** | **220** | **16** |
| ported `bg_pmove`, for reference | 92.5% | 2.6% | 420 | 16 |

D-072 recorded the mechanism as a *correlation* -- probe fails, bot is not grounded, accelerates
at `pm_airaccelerate` instead of `pm_accelerate`, crawls, reads as stuck, abandons its route --
and declined to call it a cause. Upgrading is the experiment that settles it: one changed line in
the engine moved every number in that table. The correlation was the cause.

**A defect in this report's own reproduction, which changes nothing and is worth knowing.** The
snippet above originally wound its faces inconsistently. `ConvexHullShape3D.from` accepted it
silently, and so did every query built on the support function -- `overlap` classified interior
and exterior points correctly, `support` returned correct extreme points, and `.volume` returned
the correct 4. Only `raycast`, which uses the face list, is winding-sensitive, and against the
malformed hull on 3.2.0 it returns a clean **miss** -- which reads exactly like a regression and
is not one. Re-running with correct winding is what produced the table above.

Two things follow. The bug was real and is fixed, on evidence that never depended on the bad
hull: the whole-level measurements were taken against `brushHull`'s output, which is correctly
wound — and `test/winding.test.ts` now asserts that over every brush of two maps rather than
leaving it as a claim. And there is a live finding underneath, which turned out to be worth its
own entry once it was measured properly rather than described: **a convex hull with inconsistent
winding is accepted without complaint and then behaves correctly under every query except
`raycast`**, where it silently reports nothing. See BUG-8, which also corrects what was written
here about `.volume`.

**Severity:** was major -- silent, plausible-looking, and in the walkability decision of the
engine's own character solver. **Fixed in 3.2.0**; this port now depends on `^3.2.0` for that
reason.

**Evidence:** the snippet above, run against 3.0.2 and 3.2.0; the whole-level probe over every
navigation-graph node; `test/meepmove.test.ts` ("grounds at every spawn point") and
`test/match.test.ts`, both of which now assert the correct behaviour unconditionally. D-071,
D-072, D-073.

### BUG-8: a `ConvexHullShape3D` with inconsistent face winding is accepted, works under every query except `raycast`, and silently returns nothing there

**Live on 3.2.0.** Found while confirming BUG-7's fix: the reproduction published in this report
was itself wound wrong, and the way that manifested is the finding.

`ConvexHullShape3D.from` takes vertices and a triangle index list. Winding is never checked. The
support function does not care — it takes a max over vertices — so `overlap`, `support` and every
GJK-based query behave correctly whatever the faces say. `raycast` uses the face list, and against
a badly wound hull it reports a **miss**.

```js
const verts = new Float32Array([-1,-1,-1, 1,-1,-1, 1,1,-1, -1,-1,1, 1,-1,1, 1,1,1]);
const good  = [0,2,1, 3,4,5, 0,1,4, 0,4,3, 1,2,5, 1,5,4, 0,5,2, 0,3,5];  // a ramp

// ...link it into a PhysicsSystem as in BUG-7 above, then fire a ray that
// must hit the slope:
ray.setOrigin(-0.9, 0.9, 0); ray.setDirection(0, -1, 0); ray.tMax = 5;
sys.raycast(ray, new PhysicsSurfacePoint());
```

Flipping faces of `good` and re-running, all on 3.2.0:

| index list | constructor | `overlap`, outside / inside | `.volume` | `raycast` |
|---|---|---|---:|---|
| consistent | accepts | 0 / 1 | **4.000** | hit, `t = 1.8` |
| one face flipped | accepts | 0 / 1 | 2.667 | **miss** |
| a different one face | accepts | 0 / 1 | 2.667 | **miss** |
| two faces flipped | accepts | 0 / 1 | 1.333 | **miss** |
| **every** face flipped | accepts | 0 / 1 | **4.000** | **miss** |

Two things in that table matter more than the headline.

**The last row is the trap.** A uniformly inverted hull — the easiest mistake to make, and the one
this report made, importing from a format with the opposite convention — reports the *correct*
volume. So the obvious self-check does not fire on the most likely error. `.volume` catches
partial inconsistency and misses total inversion, which is close to the least useful place to draw
that line. D-073 concluded from the inverted case alone that `.volume` could not be used to detect
winding problems at all; that was too strong, and the table is the corrected version.

**The consequence is not "rays are wrong", it is "characters cannot stand up".** `KinematicMover`
decides whether ground is walkable with a raycast, so a hull imported with the wrong winding
produces a player who falls through, or hangs above, floors that are geometrically fine — while
`overlap` insists the geometry is correct and every debug visualisation agrees with it. That is
the same symptom BUG-7 produced and it cost a session to trace.

- **Severity:** major. Silent, plausible, asymmetric across the query surface, and it lands in the
  one subsystem where the failure looks like something else.
- **Suggested fix:** check it in the constructor. The signed volume computed with the sign kept
  rather than discarded is one pass over the faces and detects total inversion (it comes out
  negative) as well as partial (it comes out wrong). Throwing is defensible; so is repairing, since
  a consistent orientation can be derived from the vertex set and the faces re-emitted. What is
  not defensible is the current arrangement, where the shape is accepted and one query out of
  several then disagrees with the others without saying so.
- **Cheaper alternative if a constructor check is unwanted:** have `raycast` fall back to the
  support function when the face list yields no intersection but the origin is inside the AABB.
  That converts a silent wrong answer into a slow right one.
- **Evidence:** the snippet above and the table, run against 3.2.0.
  `src/core/geom/3d/shape/ConvexHullShape3D.js`. This port's own hulls are consistently wound and
  `test/winding.test.ts` now asserts it over every brush of two maps — 6,256 and 9,310 faces —
  rather than claiming it in prose as D-073 did. Found in phase 7.

### BUG-9: `diffuse_color` tints an opaque material and is ignored on a transparent one

**Live on 3.2.0.** Found in phase 7 while trying to give a Q3 additive surface a black base
colour, so that its texture could carry coverage in alpha while the colour was emitted rather
than shaded (D-083).

`StandardShadeMaterial.diffuse_color` is documented, in full, as *"Gets multiplied with the
albedo"*, and it reaches the GPU as `albedo_color`, a `vec4f` in `MATERIAL_METADATA_STRUCT`.
Which parts of it are read depends on which pass draws the surface, and the two passes disagree:

| pass | `albedo_color.rgb` | `albedo_color.a` |
|---|---|---|
| deferred G-buffer (`fragment_gbuffer`) | multiplied into the albedo, as documented | not read |
| OIT forward (`chunk_forward_shade_standard_fragment_ibl`, `…_brick4`) | **not read** | `surface_alpha = t_diffuse.a * albedo_color.a` |
| visibility alpha test (`viz_rasterization_alpha_tested_pass_descriptor`) | not read | multiplied into the tested alpha |

So the same field means "tint" on an opaque material and "opacity" on a transparent one, and
setting a colour on a material whose `transparency_mode` is `Transparent` does nothing at all.
The forward paths compute `diffuse` from the texture alone —
`t_diffuse.rgb * vert.color`, un-premultiplied — and never bring the factor in.

- **Severity:** minor, and entirely about silence. Nothing crashes, nothing looks obviously wrong,
  and the workaround is to bake the colour into the texture, which is what this port does. The
  cost is the time spent assuming the documented behaviour and looking elsewhere for the reason it
  was not happening.
- **Suggested fix:** one line in each forward fragment —
  `diffuse * material_info.albedo_color.rgb` — which makes the field mean the same thing in both
  passes. If the omission is deliberate (a transparent surface's tint arguably belongs in the
  texture), then the docblock is the thing to fix: say that `diffuse_color`'s rgb applies to
  opaque materials only, and that its alpha is the opacity multiplier.
- **Evidence:** `src/shade/renderer/material/standard/fragment_gbuffer.js` line 280 against
  `src/shade/renderer/rasterize/native/oit/chunk_forward_shade_standard_fragment_ibl.js` line 82,
  both on 3.2.0. Port side: `src/client/map/bundle.ts`, which sets `diffuse_color` alpha to zero
  as a last-resort guard for a blended material with no albedo texture, and cannot use its rgb for
  anything.

### BUG-10: `ShadedGeometryFlags.Visible` is documented as hiding a mesh and is read by nothing

**Live on 3.2.0.** Found in phase 7, by a maintainer asking why collected pickups were still on
the floor.

```js
/**
 * If set to false will not render
 */
Visible: 16,
```

That is the whole docblock, and it is the only description of the flag anywhere in the package.
The flag is referenced in exactly two places in 5,953 source files, both inside
`ShadedGeometry.js` and neither of them a renderer:

```js
const DEFAULT_FLAGS = ShadedGeometryFlags.CastShadow
    | ShadedGeometryFlags.ReceiveShadow
    | ShadedGeometryFlags.Visible;

const FLAG_SET_EQUALITY = ShadedGeometryFlags.CastShadow
    | ShadedGeometryFlags.ReceiveShadow
    | ShadedGeometryFlags.DrawMethodLocked
    | ShadedGeometryFlags.Visible;
```

One sets it on by default; the other includes it when comparing two components for equality.
Nothing consults it when deciding what to draw. `grep -rn "ShadedGeometryFlags.Visible" src/`
returns those two lines and nothing else.

Verified against the running engine rather than by reading, because the two could have disagreed:

| action | flag afterwards | mesh in the Shade scene |
|---|---|---|
| `geometry.clearFlag(Visible)`, then three frames | off | **still there** |
| `dataset.removeComponentFromEntity(entity, ShadedGeometry)` | -- | gone |
| `dataset.addComponentToEntity(entity, geometry)` | -- | back |

The reason the flag cannot work as written is structural rather than an oversight in one pass:
visibility in Shade is *membership*. `ShadedGeometrySystem3.link` constructs a `Mesh`, hands it the
geometry and material, and calls `scene.add(node)`; `unlink` calls `scene.remove(node)`. `Node3D`
has no `visible` property either, so there is no bit for a renderer to read even if one wanted to.

- **Severity:** moderate, entirely because of how it fails. The flag is the obvious API for the
  job, it is the only one the enum offers, its docblock states the behaviour plainly, `setFlag`
  and `clearFlag` accept it, and `getFlag` reads back exactly what you wrote. Every observable
  agrees the mesh is hidden. This port shipped a pickup system on it and counted the arrangement
  as done for four phases.
- **What it looked like downstream:** a collected item that stayed on screen *and stopped moving*,
  because the same code skips the spin for an item that is not present. One dead flag, two
  symptoms, and they read as two unrelated bugs -- which is how it survived being looked at.
- **And again, in the other consumer.** This port reached for the flag twice, and finding it dead
  the first time did not find the second: `ViewWeapon` put a weapon away the same way, so the
  weapon you switched *away* from stayed in the scene, froze at the pose it was last drawn at, and
  crossed the map back into your hands when you selected it again. Same flag, same shape of
  symptom, reported the same day as the first and by the maintainer rather than found by the fix
  for the first (D-088). Recorded here because it is the honest measure of the severity above:
  a flag that reads back what you wrote does not get re-examined once it has been explained.
- **Suggested fix:** either implement it -- `ShadedGeometrySystem3` already owns the add/remove
  pair and could bind a flag-change handler the way it binds the three transform signals -- or
  delete it from the enum and say in `ShadedGeometry`'s docblock that hiding a mesh means taking
  the component off the entity. The second is cheaper and loses nothing; what is not defensible is
  an enum member that documents a behaviour the engine does not have.
- **Related:** `InView: 1` and `DrawMethodLocked: 8` in the same enum have no readers either. They
  are not filed separately because neither documents a behaviour a consumer would reach for.
- **Evidence:** `src/engine/graphics/ecs/mesh-v2/ShadedGeometryFlags.js` line 19,
  `src/engine/graphics/ecs/mesh-v2/ShadedGeometry.js` lines 18-27,
  `src/engine/graphics3/ShadedGeometrySystem3.js` `link`/`unlink`,
  `src/shade/renderer/scene/Node3D.js` (no visibility member). Port side:
  `src/client/ItemsView.ts` and `test/items-view.test.ts` (D-086), `src/client/ViewWeapon.ts` and
  `test/view-weapon.test.ts` (D-088).

### Not bugs, recorded so nobody re-files them

- **`shape_cast` reporting the minimum-penetration normal** (GAP-012) is a documented, defensible
  choice for a physics query. It is the wrong answer for character control, which is a gap in the
  API surface rather than a defect in the implementation.
- **`shape_cast` reporting contact for a graze** (GAP-019) is likewise correct for the question it
  is asked, and the engine's answer for a character controller that needs a different question is
  `KinematicMover`. The original entry treated this as a defect; it is not one (GAP-021).
- **`shape_cast` having no standoff parameter** was filed as GAP-020 and is withdrawn. The
  standoff exists, as `KinematicMover`'s `skin` option, which is where PhysX and Unity put theirs
  too.
- **The per-second FPS line on `console.warn`** is a design decision, not a bug, but it is the
  wrong channel: `FPS: 238.12, RENDER: 1.58ms, SIMULATION: 0.06ms` every second at warn level
  buries real warnings, and it did during the GAP-003/GAP-004 diagnosis. `console.info`, or off
  by default.

---

### BUG-11: any non-integer `pixelRatio` makes `updateSize` throw, and `pixelRatio` is a float

`GraphicsEngine3.pixelRatio` is a public `Vector1` — a float — and `updateSize()` multiplies it
into the viewport size and hands the product straight to the renderer:

```js
// GraphicsEngine3.js:691-701
updateSize() {
    const size = this.viewport.size;
    const pixel_ratio = this.pixelRatio.getValue();

    const css_width = max2(0, size.x * pixel_ratio);
    const css_height = max2(0, size.y * pixel_ratio);

    if (renderer !== null) renderer.resize(css_width, css_height);
```

```js
// Renderer.js:1443-1445
resize(x, y) {
    assert.isNonNegativeInteger(x, 'x');
    assert.isNonNegativeInteger(y, 'y');
```

**Reproduction**, in any window whose height is not a multiple of ten:

```js
engine.graphics.pixelRatio.set(0.9);
engine.graphics.updateSize();
// Error: y must be an integer, instead was 872.0999999999999
//   at Renderer.resize (Renderer.js:1445)
//   at GraphicsEngine3.updateSize (GraphicsEngine3.js:701)
```

969 is a real browser's inner height; 90% of it is not an integer, and neither is 90% of most
numbers. The only values that work are the ones where the ratio divides both viewport dimensions
— in practice, whole numbers.

**Severity: major, and it is worse than a throw.** Once a fractional ratio is stored,
`viewport.size.onChanged` fires `updateSize` on *every subsequent window resize*, and that call
throws inside meep's own signal dispatch — which catches, logs `Failed to dispatch handler`, and
carries on. The renderer is then never resized again for the life of the session, and the only
evidence is a console line naming a function.

**The fix is one word in each of two places**, and the renderer's own internals already show
which: `#update_output_resolution` does `Math.ceil(size.x * pixel_ratio)` for the renderer's
*own* pixel ratio, three hundred lines above the assertion that rejects the same arithmetic done
one layer up. Either `updateSize` rounds, or `resize` does.

**Found by a user, not by this port's tests, and that is the second finding.** The port's browser
check ran at 1280 x 720, where every render scale tried — 0.75, 1.5 — happens to multiply to an
integer on both axes. The fake in `settings.test.ts` was also too permissive: it recorded the
call and asserted nothing about the value. Both are now 1727 x 969, and the fake carries
`Renderer.resize`'s assertions verbatim.

**Related, and why the port no longer uses `pixelRatio` at all.** See GAP-027: nothing subscribes
to its `onChanged`, so even an integer ratio changes nothing until the window happens to move.
Between the two defects there is no usable route to an output-resolution scale, and the port's
render scale is now `internal_resolution_scale` instead — reached, for want of anything else,
through the closures `GraphicsEngine3` assigns into `DynamicResolutionScaling.set_scale`.
*(3.14.3 gives the facade a public `renderer` getter, so that reach-around is no longer the only
route — `graphics.renderer.internal_resolution_scale` is now a sanctioned call. The port has not
been moved onto it. `pixelRatio` itself is unchanged and still inert.)*

### BUG-12: `StaticSceneBVH.raycast_nearest` and `.raycast` pass their arguments in the wrong order, and throw on every scene with geometry in it

`bvh_query_user_data_ray` is `(result, result_offset, bvh, root, origin…, direction…)`, which is
what both of its callers in `core/` pass. Both of its callers in `StaticSceneBVH` pass
`(bvh, bvh.root, scratch_instance_hits, 0, …)` — the first two pairs swapped. `scratch_instance_hits`
is a plain `[]`, so `bvh.__data_float32` is `undefined` and the first AABB test reads `undefined[0]`:

```
TypeError: Cannot read properties of undefined (reading '0')
    at bvh_query_user_data_ray (core/bvh2/bvh3/query/bvh_query_user_data_ray.js:67)
    at StaticSceneBVH.raycast_nearest (shade/renderer/scene/bvh/StaticSceneBVH.js:392)
    at brick4_optimize_probe_placement (…/brick4/cpu/brick4_optimize_probe_placement.js:277)
    at brick4_bake_basic (…/brick4/gpu/bake/brick4_bake_basic.js:65)
```

The `root === NULL_NODE` early return does not save it: in the swapped call `root` is the literal
`0`, so an empty BVH takes the same path as a full one.

**What it costs:** the whole volumetric-lightmap bake. `brick4_bake_for_scene` — the engine's own
documented entry point for producing one — cannot complete on any scene, because probe placement is
not optional inside `brick4_bake_basic`.

**Status: fixed in 3.6.0**, which landed while this was being written up. Recorded anyway, because
the shape is worth having: two callers of a six-argument positional function disagreed about its
signature, and the one that was wrong is the one no test covered.

**Evidence:** `core/bvh2/bvh3/query/bvh_query_user_data_ray.js:21-50`,
`shade/renderer/scene/bvh/StaticSceneBVH.js:392,503` (3.5.0),
`core/geom/3d/tetrahedra/tetrahedral_mesh_carve_outside_surface.js:33` and
`core/geom/3d/topology/struct/binary/query/bt_mesh_sample_interior_grid_points.js:43` for the
correct order.

### BUG-13: `brick4_bake_basic` records a frame graph its own validator rejects, so the volumetric lightmap still cannot be baked

Two compute passes over one buffer: `Brick4 / Bake probes` writes `gr_cycle_trace_data`, and
`Brick4 / Resolve probes` reads it. The second pass is handed `gr_cycle_trace_data` — the handle as
imported, before the write — rather than the output the first pass returned. `FrameGraph.compile`
catches exactly this and refuses:

```
Pass 1 'Brick4 / Resolve probes' reads version 0 of 'encoded probe data', which pass 0
'Brick4 / Bake probes' has already superseded with version 1. Both versions name one resource,
so the read returns the newer contents.
Error: FrameGraph 'Brick4 Bake Probes': the recorded graph is invalid
```

The message is worth reading closely: the *data* was never wrong — both handles name the same
buffer — so this is an undeclared dependency edge rather than a wrong result. `graph_compute_pass`
returns its outputs named after the shader's resources, and threading the first pass's `output` into
the second pass's `input` is the whole fix:

```js
const bake_pass_outputs = graph_compute_pass({ /* … shader_brick4_bake_probes … */ });

graph_compute_pass({
    /* … */
    input: bake_pass_outputs.output,
});
```

**Status: live on 3.5.0 and 3.6.0.** With BUG-12 fixed upstream this is now the only thing standing
between the engine and a baked lightmap, and it is two lines.

**What it says about the path:** these two bugs are independent, sit on the only route that produces
a `VolumetricLightMap`, and the second is caught by the engine's *own* validator the first time the
graph is compiled. Nothing has run this code. That is worth more than either bug: the runtime half —
the component, `VolumetricLightMapSystem3`, the serialization adapter, the Brick4 render path — is
well built and worked first time against a real 1.12 MB bake, so what is missing is a single
end-to-end test that bakes a two-box scene and asserts a non-empty structure comes out.

**Workaround:** `meepBakePathFixes()` in `vite.config.ts` rewrites both on the way to the browser —
a dev-server transform, not an edit to `node_modules`. Each patch skips silently when its text is
absent, which is how the BUG-12 entry became a no-op when 3.6.0 arrived mid-session, and throws on a
partial match. With it, all six maps bake: 0.92 to 2.90 MB, two to six minutes each on a 4090.

**Evidence:** `shade/renderer/global_illumination/brick4/gpu/bake/brick4_bake_basic.js:145,179,189`,
`shade/renderer/shader/graph/compute/graph_compute_pass.js:15-17,61`, `vite.config.ts`,
`src/client/VolumetricLight.ts`

### BUG-14 (fixed in 3.6.0): `ContactBegin` was dispatched between a sphere and a `ConvexHullShape3D` separated by clear air, with the gap reported as penetration depth

3.4.0 and 3.5.0 dispatched `PhysicsEvents.ContactBegin` for a sphere and a convex hull up to
**0.01 m** apart, and gave the payload a *positive* `depth` equal to the separation -- against
`ManifoldStore`'s own layout comment, `depth (positive = penetration, negative = speculative gap)`.
Neither the event nor its payload distinguished a hit from a near miss.

**Reproduction.** Two bodies in a bare `EntityManager` with `PhysicsSystem` and
`ColliderObserverSystem` registered, gravity zeroed, no map data. The slab is an exact eight-vertex
box with twelve outward-wound triangles; the sphere is held clear of its +z face and never moves.

```js
// scene metres per Q3 unit; the port's world scale
const S = 1 / 32;

place(BodyKind.Static,  ConvexHullShape3D.from(boxVertices, boxIndices), 0, 0, 0);
place(BodyKind.Dynamic, SphereShape3D.from(0.5 * S), -198 * S, 64 * S, halfZ + 0.5 * S + gap * S);

ecd.addEntityEventListener(sphere, PhysicsEvents.ContactBegin, (c) => report(c.depth));
em.update(em.fixedUpdateStepSize);

// gap = 0.1 Q3 units (3.1 mm of clear air):
//   ConvexHullShape3D  3.5.0 -> depth  0.003125   <- positive, and exactly the gap
//                      3.6.0 -> nothing
//   BoxShape3D, same extents, both versions -> nothing
```

**Why the shape class mattered**, which is the whole diagnosis: `sphere_box_contact` is a closed
form that can answer "separated", while a hull falls through to GJK + EPA, and EPA run on a simplex
that does not enclose the origin returns a plausible axis and the separation as a depth. The
behaviour moved with *where over the face* the sphere sat -- GJK picks support vertices by
direction, so two placements hand EPA different simplices out of the same pair of shapes -- which is
what a simplex-quality problem looks like and is not what a wrong collider looks like. The package's
own `convex_convex_manifold` header already records EPA as unreliable for polytopes and routes
hull-versus-hull around it with SAT; sphere-versus-hull had no such route.

**What it cost, and why a consumer would not suspect the engine.** Every brush of every level in
this port is a `ConvexHullShape3D` and every missile is a sphere, so this was a centimetre of
phantom collision around every surface in the game: rockets detonating in mid-air in open corridors.
Four theories were tested against this repository's own pipeline before the engine was suspected,
and the negative results are worth having as a set -- the brush-to-hull conversion is faithful to
0.089 units at worst across all six shipped maps, hull winding is outward on all 43,330 triangles,
`MAX_MAP_BOUNDS` at 1,048,576 produces no escaped winding points, and speculative contacts are
otherwise not dispatched as `ContactBegin` at any gap or any speed.

**Evidence:** `test/convex-contact.test.ts` (the repro, now the regression test for the fix),
`src/client/Missiles.ts`, D-111.

### BUG-15 (fixed in 3.7.0): `KinematicMover` pinned a body against geometry with its velocity zeroed and `grounded === false`

3.6.0's fix for BUG-14 regressed the character solver. For one release, a body pressed against
geometry was pinned -- all velocity zeroed, position unchanged -- while `grounded` reported
`false`, and it never recovered: a player walking into a wall stopped dead, and one that reached
that state in the air hung there indefinitely.

**Reproduction:** walk a `KinematicMover` into level collision and keep issuing move commands. This
port's own tests are the smallest statement of it that exists here, and they caught it from two
directions on the upgrade -- `test/meepmove.test.ts` on the movement property (a strafe-jump chain
peaked at **140 units per second, against 386** on 3.5.0 and again on 3.7.0, where the solver's own
`ps.speed` base is 320) and `test/physics-wedge.test.ts` on the wedge property (a player pushed
into geometry from many directions must still be able to leave).

**Severity: major while it lasted, and the reason it is recorded after the fix** is that it is the
second-order kind: a correctness fix in one subsystem changed a behaviour another subsystem was
relying on, in the same release, with nothing in either changelog connecting them. A consumer
upgrading for BUG-14 would have taken this in exchange without knowing to look.

**Attribution method, since it is reusable.** The version was A/B-ed against a scratch copy of the
previous release rather than by reinstalling the package, because `node_modules` is shared with
other work in this tree; reinstalling to bisect a dependency is a change to somebody else's running
session.

**Evidence:** `test/meepmove.test.ts`, `test/physics-wedge.test.ts`, D-111.

### BUG-16 (fixed in 3.8.0): a body CCD stopped against a hull's *corner* raised no contact event, where the same stop against a *face* did

Through 3.7.0 the continuous-collision pass clamped a body correctly against any part of a
`ConvexHullShape3D` and reported it only for a face. A game reacting to impacts therefore never
learned about one while the body sat there blocked, for as long as it kept stepping.

**Reproduction.** A Q3 player box (30 x 30 x 56 units) as a hull at the origin, and a `Dynamic`
sphere with `RigidBodyFlags.CCD` fired at it from 120 units out at a rocket's 900 units per second.
Only the approach angle changes:

```js
fireAt(-1, 0);                        // square onto a face
fireAt(-Math.SQRT1_2, -Math.SQRT1_2); // onto the corner, same speed, same step

// 3.7.0  face:   stopped at 15.5 units (15 + 0.5), ContactBegin dispatched
//        corner: stopped on the same step, at 21.71 units (15 * sqrt(2) + 0.5),
//                and nothing was ever dispatched
// 3.8.0  corner: stopped on the same step, at 21.71 units, ContactBegin dispatched
```

**The sweep was never wrong**, which is what makes this a reporting defect rather than a collision
one: both approaches were clamped on the same step, each at its own correct geometric distance,
whether or not either said so. What a corner impact is, in manifold terms, is a contact at zero
depth against a feature with no face to clip against.

**What it cost:** ten of twenty-eight rockets in this port's 64-direction test caught a player on
the shoulder rather than square on, and ground there for their full ten-second lifetime doing
nothing. The workaround was an inference from Q3's own motion model (`TR_LINEAR` means constant
speed until something stops it, so a step that covered less than the missile's speed is a step in
which something did) plus `PhysicsSystem.overlap` a unit wider than the missile to find what --
because a body CCD has clamped is *touching*, and touching is not overlapping, so an exactly-sized
probe finds nothing at a corner and 0.75 units finds the body.

**Evidence:** `test/convex-contact.test.ts` (three cases: face, corner, and that both stop on the
same step), `src/client/Missiles.ts`, D-111.

### BUG-17: `SpriteSystemPE` throws on the second sprite to recycle a context, because `ParticleEmitter.dispose` empties the particle pool without clearing `Built`

Three engine facts that are individually defensible and together make the system unusable for more
than one sprite:

1. `AbstractContextSystem` pools its per-entity contexts. `link` takes one from an
   `ObjectPoolFactory` and `unlink` returns it, and the pool's reset callback is
   `(ctx) => { //ctx.unlink(); }` — commented out. A context comes back with all of its state,
   including the `ParticleEmitter` its constructor built.
2. `ParticleEmitter.dispose()` half-destroys that emitter. `ParticlePool.dispose()` is
   `this.attributes.length = 0`, and the emitter is left with `particles` non-null and
   `ParticleEmitterFlag.Built | Initialized` still set. `ParticleEmitterSystem3.unlink` calls it
   when the context destroys its hidden emitter entity.
3. `SpriteSystemPE.Context.link` rebuilds only when the flag is clear:
   `if (!emitter.getFlag(ParticleEmitterFlag.Built)) emitter.build();`

So the second sprite to recycle a context skips `build()` and writes into a pool with no attributes.
`emitter.particles?.` guards against `null`, which this is not:

```
TypeError: Cannot read properties of undefined (reading 'array')
    at ParticlePool.writeAttributeVector4 (…/emitter/ParticlePool.js:409)
    at Context.link (…/ecs/sprite/SpriteSystemPE.js:93)
    at SpriteSystemPE.link (…/ecs/system/AbstractContextSystem.js:93)
    at EntityComponentDataset.processObservers_ComponentAdded (…/ecs/EntityComponentDataset.js:1602)
```

**The reported symptom is the second-order one**, and is worse than the throw. `Context.link` adds
`__copy_transform` to `transform.position.onChanged` at line 69, twenty-four lines before it can
throw, and `AbstractContextSystem.link` throws before `this.__live_contexts[entity] = ctx`. So the
dead context stays subscribed to a live entity and is registered nowhere — not in the live map, not
back in the pool. Every later write of that transform re-enters it, and `Signal.send6` catches and
logs rather than propagating:

```
Signal.js:724 Failed to dispatch handler -22.089149475852242 TypeError: Cannot read properties of undefined (reading 'array')
    at ParticlePool.writeAttributeVector3 (ParticlePool.js:369)
    at Context.__copy_transform (SpriteSystemPE.js:49)
    at Signal.send6 (Signal.js:722)
    at Vector3.set (Vector3.js:181)
    at integrate_position (integrate_position.js:73)
    at PhysicsSystem.fixedUpdate (PhysicsSystem.js:2197)
```

`-22.089…` is not an error code: `console.error("Failed to dispatch handler", f, e)` prints the
signal's sixth argument, which for a `Vector3.set` is the previous z.

**Reproduction**, against the running app on 3.9.0 — the second build is enough:

```js
const mk = () => new Entity().add(new Transform()).add(sprite()).build(ecd);
const a = mk();  // 12 attributes on the pool, emitter entity built, draws
destroy(a);      //  0 attributes, Built still set, context returned to the pool
const b = mk();  // TypeError
```

Measured on the live system: 12 attributes after the first link, **0** after the context is
released, and a throw on the next one. Because a broken context leaks rather than returning to the
pool, the pool drains and the next sprite gets a fresh one — so with sprites created one at a time
the failure alternates exactly: bolt 0 fine, 1 broken, 2 fine, 3 broken.

**What it costs:** every second sprite is invisible — `__emitter_entity.build(this.getDataset())` is
line 103, past the throw, so the emitter never reaches `ParticleEmitterSystem3` — plus one
`console.error` per transform write for the rest of that entity's life, and one leaked `Context`,
`ParticleEmitter` and `ParticleLayer` each time.

**The fix is one line and the engine already knows it.** `ParticleEmitterSystem3.rebuild` does
`emitter.clearFlag(ParticleEmitterFlag.Built | ParticleEmitterFlag.Initialized)` immediately before
`emitter.build()`; `dispose()` should clear the same pair, or null `particles`. Verified by patching
the captured `unlink` callback on the live system to clear those flags: six consecutive sprites, all
with 12 attributes and one live particle, emitter entity built, position written, zero errors, and
the context pool recycling properly.

Separately, `Context.link` subscribing the transform before it can throw is what turns a one-time
link failure into a permanent per-frame one, and is worth fixing whether or not the flags are.

**Status: fixed in 3.10.0**, both halves, including the one this entry filed as secondary.
`ParticleEmitter.dispose` now nulls `particles` and clears `Built | Initialized` — verified
headlessly on 3.10.0: build gives 12 attributes, dispose leaves `Built=false` and `particles=null`,
and the recycle path that used to skip `build()` rebuilds to 12 attributes again. And
`SpriteSystemPE.Context.link` now subscribes `__copy_transform` to the transform's signals *below*
the build rather than twenty-four lines above it, under a comment naming this failure — read from
the source rather than run, because exercising it needs a renderer. This port still does not
register the system: the plasma bolt was its only consumer and is now an emissive sphere with a
point light, which is a better picture regardless (D-130), so the fix changes nothing here beyond
retiring the entry.

**Evidence, on 3.9.0 where the bug is:** `engine/ecs/system/AbstractContextSystem.js:44-56,93`,
`engine/graphics/ecs/sprite/SpriteSystemPE.js:49,69,83-103`,
`engine/graphics/particles/particular/engine/emitter/ParticlePool.js:199-220,468-470`,
`engine/graphics/particles/particular/engine/emitter/ParticleEmitter.js:549-569,1111-1114`,
`engine/graphics3/ParticleEmitterSystem3.js:159-208` for the flag pair `rebuild` clears and
`unlink` does not. **On 3.10.0 where it is fixed:** `ParticleEmitter.js:1116-1123` (the clear, and
a docblock naming the recycle it protects) and `SpriteSystemPE.js:96-102` (the subscriptions, now
below `__copy_transform`'s first call).

### BUG-18: `uint8_array_hash`'s `offset` parameter is only correct when it is zero

`core/collection/array/typed/uint8_array_hash.js` takes `(array, offset, length)` and bounds its
main loop by `length` where it means `offset + length`:

```js
let i = offset;
const overflow = length & 3;
for (; i < offset + overflow; i++) { ... }   // this one honours the offset
for (; i < length; i += 4) { ... }           // this one does not
```

With `offset = 0` the two agree and the function is correct, which is why it works everywhere it is
currently called. With any other offset it hashes `ceil((length - offset) / 4)` words instead of
`length / 4`, reads up to three bytes past the requested range, and returns a value that depends on
where the range *starts* rather than on what is in it.

**Reproduction**, whole:

```js
import { uint8_array_hash } from '@woosh/meep-engine/src/core/collection/array/typed/uint8_array_hash.js';

const a = new Uint8Array([1,2,3,4,5,6,7,8,9,10,11,12]);

uint8_array_hash(a, 4, 8);              // 134678269
uint8_array_hash(a.subarray(4, 12), 0, 8); // 82109100
```

Both spellings ask for the same eight bytes. The first hashes four of them (`i` starts at 4, the
loop stops at 8) and never looks at the other four.

- **Severity:** minor today and sharp-edged tomorrow. Nothing in the engine passes a non-zero
  offset, so nothing is currently wrong; the failure mode when something does is a hash that
  silently agrees for inputs that differ, which is the worst shape a hash can fail in -- a
  deduplication that drops a distinct entry, or a change-detection pass that reports "unchanged".
  This port hashes AUTH_STATE payloads to decide whether to reconcile and would have had exactly
  that: two different predicted states hashing equal, the correction skipped, the client left
  wrong with no symptom but drift.
- **Workaround:** pass `offset = 0` and slice, which is what `src/client/net/NetClient.ts` does.
- **Suggested fix:** `for (; i < offset + length; i += 4)`. One token. The sibling
  `computeStridedIntegerArrayHash` gets the same loop right, so this is a slip rather than a
  convention.
- **Evidence:** `node_modules/@woosh/meep-engine/src/core/collection/array/typed/uint8_array_hash.js`,
  `src/client/net/NetClient.ts` (`hashBytes`)


## 7. What worked well

Specific things that would be a loss to regress.

- **Type coverage is near-total and correctly paired.** 5949 `.d.ts` for 5953 `.js`, emitted
  next to the sources with `.d.ts.map` alongside, so editor go-to-definition lands in the real
  JavaScript with its docblocks rather than in a synthesised stub. Modulo GAP-001, consuming
  a pure-JavaScript engine from strict TypeScript worked on the first attempt, which is not
  the usual experience.
- **`EngineHarness` is a genuinely good on-ramp.** `bootstrap()` → `buildBasics()` gets a lit
  scene with a camera, a controller, a sound listener and an FPS counter in two calls, and
  each of `buildCamera` / `buildLights` / `buildTerrain` is separately callable when the
  defaults stop fitting. The escape hatch is present at every level.
- **The package is honest about what is not finished.** The README states plainly that
  `NavigationMeshAgent` is a placeholder and that runtime obstacle carving is not implemented.
  `ShadeMaterial.draw_side` says in its own docblock that it does nothing. Discovering these in
  the source rather than three days into the work is worth a great deal; phase 5 is planned
  around the navigation one from the start, and GAP-007 would have been a major finding rather
  than a minor one without the second.

### Added during phase 1

- **Clustered lighting delivers exactly what the README claims.** 147 dynamic point lights on
  a 198k-triangle level cost 7.28 ms of CPU per frame; the 3.2k-triangle level with 63 lights
  cost 3.96 ms. Light count was not a factor in either. This is the single most important thing
  that went right in this port: q3map2 strips every `light` entity from a compiled BSP, and
  meep cannot import Q3's baked lightmaps (GAP-006), so *the only* route to a lit level was to
  reconstruct the lighting as real dynamic lights and hope the engine could take it. It could,
  without tuning, without batching work on my side, and without a fallback plan.

  Reinforced in phase 7, when the lightgrid route added 182 more lights to `am_thornish` for 329
  in total and 39 to a map that had none. Nothing about that needed thinking about: no budget, no
  culling scheme, no pooling. An engine where "how many lights" is not a question the content
  pipeline has to answer is what made two entirely different lighting reconstructions viable
  one after the other.

- **Building geometry from raw arrays is four calls and no ceremony.** `new Geometry()`,
  `Attribute.from(array, itemSize, StandardAttributes.X)`, `geometry.index = ...`,
  `meshlet_geometry_build_from_geometry(...)`. `make_box_geometry` in the primitives folder is
  a complete worked example of exactly this. For an engine with no samples, having the
  primitive builders written in terms of the public API — rather than reaching into internals —
  is what made phase 1 possible at all. Whatever else changes, keep the primitives honest.

- **Deep imports resolved into strict TypeScript with zero configuration.** `moduleResolution:
  "bundler"` and nothing else. Every one of the ~30 deep paths this port imports found its
  paired `.d.ts`, and `.d.ts.map` meant go-to-definition landed in the real JavaScript with its
  docblocks — which, given GAP-002, is where all the documentation actually is.

- **Photometric light units.** Filed as GAP-005 for the missing guidance. The design is right
  and worth defending — a real unit is what let the lighting be *measured* against q3map2's own
  bake at all, and an ad-hoc 0-to-1 intensity scale would have had nothing to measure.

  The claim originally made here, that `q3map_surfacelight`'s values map to lumens almost 1:1
  with no per-map tuning, was wrong and is retracted. The directive is a per-unit-area quantity;
  reading it as a per-fixture flux gave one `oa_dm1` shader a thousand times another's radiance
  and left `am_thornish` delivering five times the light q3map2 baked. It looked 1:1 because
  `oa_dm1` and `oa_dm4` are where it was checked, and `oa_dm1` is the map it happens to be right
  on. See D-105 for what replaced it.

### Added during phase 3

- **`DecalSystem3` registers its own asset loader.** `startup` checks
  `assets.hasLoaderForType(GameAssetType.Image)` and registers an `ImageRGBADataLoader` if one
  is missing, so decals work without the consumer knowing that an image loader is a thing that
  exists. Small, and exactly the right instinct — a system that needs a facility should acquire
  it rather than fail with "no loader for type image".

- **Error messages name the thing that is wrong.** `Failed to add track with name 'Scale', no
  parameter exists with that name` (GAP-010) told me what to fix without reading any engine
  source. `ERR_PACKAGE_PATH_NOT_EXPORTED` at a Vite config crash pointed straight at the
  missing `./package.json` export. `Only URLs with a scheme in: file, data, and node`... came
  from Node rather than meep, but the meep-side ones held up under pressure.

- **Building an effect out of ECS components composes without ceremony.** An explosion here is
  a `Light` entity, two `ParticleEmitter` entities and a `Decal` entity, each with a
  `Transform`, each independently removable on its own timer. No effect system, no particle
  manager, no registration step. That is the ECS claim in the README actually paying off on a
  concrete task.

### Added during phases 3-5

- **The glTF loader took everything a hand-written exporter threw at it.** Two skins, 64 joints,
  25 clips, 3,000 animation channels, `JOINTS_0` as unsigned short, external `.bin` and external
  PNGs -- loaded first time, with no tolerance-tuning and no format quirks to work around. That
  is not a small thing: a loader that accepts the specification rather than a subset of it is
  what made an offline character pipeline possible at all, and it is the single facility this
  port leaned on hardest.

- **Behaviour trees are exactly the size they should be.** `SelectorBehavior`,
  `SequenceBehavior`, `ConditionBehavior`, `ActionBehavior` and a `Behavior` base with
  `initialize` / `tick` / `finalize`. Six imports and two subclasses replaced botlib's
  `ainode_t` function-pointer state machine, and the resulting tree is three lines that read in
  priority order. The one sharp edge is that a finished tree must be restarted by the driver
  (D-052), which is true of every behaviour tree and is not written down here.

- **Clustered lighting, again, at a different scale.** 147 dynamic lights was the phase-1
  headline; adding items, movers, characters and their effects on top changed nothing about the
  frame budget, and phase 7's lightgrid fit took the same map to 329 without that changing either.
  The thing about a facility that scales is that it stops being interesting, which is the
  compliment.

- **`shape_cast` and `overlap_shape` are the right two primitives.** Between them they answered
  every collision question this port asks -- swept contact, resting contact, "am I inside
  something", "what else is touching me" -- for the player, for bots, for item placement and for
  navigation-graph construction. GAP-012 is about what `shape_cast` *reports*, not about what it
  can do.

- **The physics broadphase tracks kinematic transforms without being asked.** Doors are
  `KinematicVelocity` bodies whose transforms are written directly, and `shape_cast` finds them
  where they are on the frame they are there. That collapsed Q3's entire `SV_ClipMoveToEntities`
  loop -- world trace, then every solid entity by hand -- into one query.

### Added during phase 6

- **The physics engine runs headless, and this turned out to be the single most valuable
  property in the package.** `new PhysicsSystem()`, `link`, `attach_collider`, `shape_cast` and
  `overlap_shape` need no graphics device, no `Engine`, no entity manager and no DOM. That is
  what made the three-way differential harness possible in phase 2, and in phase 6 it is what
  made "a real match is playable" a test rather than an opinion: `test/match.test.ts` runs six
  bots for thirty simulated seconds against the shipping collision backend, in Node, in under a
  second. Most physics engines cannot be driven this way -- they own a world object that owns a
  scene that owns a device -- and the difference between "can be regression-tested in CI" and
  "must be verified by a human looking at it" is the difference between the four player-reported
  bugs in this project's record being caught in CI and being caught by a player.

  Worth stating as a design property to protect, because it is easy to lose by accident: the
  queries take the system, not a world; the shapes are plain data; nothing reaches for a device.

- **The simulation seam is real, and nothing had to be built to prove it.** `WeaponSystem`,
  `ItemSystem`, `MoverSystem` and `BotRuntime` all take plain interfaces -- `WeaponEvents`,
  `DropTrace`, `BotWorld` -- and `BotRuntime.spawn` already accepted a null `Character`. Swapping
  the entire presentation layer for a counter in `test/match.test.ts` needed no change to any
  shipping file. That is partly this port's own design, but it was possible because meep's ECS
  never demanded to own the game state: components are attached to entities the application
  builds, systems are registered by the application, and there is no framework lifecycle to
  inherit from. An engine that required `extends GameObject` would have made the headless match
  a rewrite.

- **`AudioEmitter` routes on exactly the two axes Q3's sound API varies on, so one component
  expresses all four of its sound syscalls.** Q3 has `S_StartSound` (positional one-shot),
  `S_StartLocalSound` (2D one-shot), `S_AddLoopingSound` (positional loop) and
  `S_StartBackgroundTrack` (2D loop on a music bus). `AudioEmitterSystem` picks its routing once,
  at link, on `is3D` and on whether the event is finite — and a looping 3D emitter goes into the
  `LiveEmitterSet` where only the nearest in range are promoted to voices, which is precisely what
  `S_AddLoopSounds` does by rebuilding its set every frame. This port initially kept a second,
  direct code path for one-shots on cost grounds and then deleted it (D-065), because the
  component route arrives at the same `sopra.playEvent` one link later and the second path was
  buying nothing but a second answer to every question. That the four Q3 calls collapse onto one
  component is not luck; it is the component having been designed around the right two axes.

- **The networking composed, and it composed into far less code than the problem deserves.** Q3's
  client-side prediction loop is one of the harder things in the original sources -- a command ring,
  a snapshot ring, `CL_PredictPlayerState`'s replay from the last acknowledged snapshot, and the
  error decay that hides the correction. On meep it is `SimAction` for the command,
  `RewindEngine` + `ActionLog` for the replay, and `AUTH_STATE` for the acknowledgement, and this
  port's whole client is about seven hundred lines including its comments. A client standing still
  short-circuits **98%** of reconciliations; over a real socket a walking one predicts 600 frames
  bit-exact. Nothing about that was fought for; it worked the way the docblocks said it would.
- **`LoopbackTransport` and `SimulatedTransport` turn a netcode into a unit test**, and that is the
  single most valuable thing in the network stack. `SimulatedTransport` takes an injected `clock`
  and a seed, so 80 ms of latency with 20 ms of jitter and 2% loss is *deterministic*: the same run
  twice is the same run. Eight of this port's test files exercise a real host and real clients over
  real transports with no sockets, no timers and no flake — including the ones that measure
  bandwidth in bytes and prove a forged command cannot move somebody else's player. Most engines
  make you choose between "tested" and "networked".
- **The pieces are separable, which is what made the failures findable.** Every defect this port hit
  in the network stack was localised in an afternoon or less, and each time because the layering let
  a measurement sit between two named things: a hash ring against an authoritative payload
  (D-179's `weaponTime`), a per-frame trace against a published component (D-181), a transport's own
  `getStats()` against a wall clock (D-183). An engine that had bundled prediction, replication and
  transport into one object would have made all three of those unanswerable.
- **And the counter-example is worth stating in the same breath.** What did *not* compose is the
  thing Q3 does that meep does not: per-client delta compression against an acknowledged baseline,
  and relevance filtering. Their absence is not a bug and does not show up as one -- it shows up as
  a bandwidth table that is 1.85x over budget at 60 Hz and a host cost that grows superlinearly in
  players. Section 5 has the numbers. A maintainer reading this section for what to build next
  should read that one first.

- **The engine turned out to have more than this port needed, and being able to say which parts
  were idle is worth as much as the coverage number.** The phase 6 audit separates 31 facilities
  this port actually exercises from 18 that exist, would plainly have done the job, and were
  never reached: fonts, 2D image drawing, UI tinting, the clipboard, the cvar/options system, the
  console, `DebugDrawSystem3`, `ArrayBufferLoader`, `R_ModelBounds`. A maintainer prioritising
  work should know that a Quake III port never touched any of them — not as a criticism of those
  facilities, but because "what did a real consumer actually lean on" is a different and more
  useful question than "what does the engine have".

---

## 8. Docs and samples gaps

This is the section the maintainer can act on most cheaply, so it is specific about what was
being attempted at the moment each one bit.

**Nothing runnable ships.**

- No runnable engine sample of any kind in the package (GAP-002). `samples/` contains
  procedural-generation fixtures and `exports` has no `./samples/*` entry, so the folder cannot
  even be imported from a consumer project.
- No document names the entry point. `EngineHarness` is the real worked example and is
  discoverable only by reading a directory listing. Half a page saying "start here, call
  `bootstrap()`, then `buildBasics()`, then register the systems you need" would have removed the
  first two hours of this project.
- The README links to `meep.company-named.com/docs` and to a GitLab quick-start template. Neither
  is inside the package, so an engineer working from `node_modules` — which is exactly where you
  end up when the samples are not useful — has neither.
- No stated import convention. That the package is deep-import-only is inferable from `exports`
  and from a failed import, and from nowhere else.

**No document says which systems you must register.** This is the highest-value missing page in
the package. `PhysicsSystem` without `ColliderObserverSystem` gives you bodies that are present
in the broadphase, report sane AABBs, and are completely intangible (GAP-014); `AnimationSystem3`
without `MeshSystem3` by reference cannot drive a clip; a system constructed with a different
`Scene` than the harness draws renders into nothing. Every one of those fails silently and
succeeds at every diagnostic you reach for. A table of "system → what it needs registered
alongside it → what breaks if you forget" would have saved this port perhaps three hours across
four separate incidents, and it can be generated from the existing constructors.

**Nothing says an albedo texture's alpha channel is load-bearing on an *opaque* material.**
`StandardShadeMaterial.texture_albedo` is documented as *"If there is transparency, it is encoded
into Alpha channel (RGBA)"*, which reads as "alpha is where transparency goes if you have any".
What it does not say is the other direction: uploads are premultiplied
(`texture_write_to_gpu`, whenever `color_space !== ColorSpace.None`) and both shading paths
divide the colour back out by that alpha, so a texel at alpha 0 shades **black** whatever
`transparency_mode` says. Feed the engine an image with a leftover alpha channel — which a great
many Quake III textures have, since Q3's blend equations mostly ignored it — and an opaque surface
comes out with black patches in the shape of a mask nobody meant to apply. Nineteen of this port's
albedo images were in that state (D-083). The contract is stated, precisely, in a comment inside
`fragment_gbuffer`'s WGSL; it is not on the field a consumer assigns. Same shape as GAP-023, and
the same one-sentence fix.

**No reference values for photometric lighting.** `PointLight.intensity` is candela, falloff is
inverse-square in scene units, and the design is right (see section 7). What is missing is a
five-row table: a candle, a 60 W bulb, an office ceiling, overcast daylight, direct sun. Without
it, "my scene is black" and "my scene is white" are both unactionable, and both happened here —
90 minutes on the first (GAP-005) and ten on the second (GAP-011). The absence also makes world
scale silently load-bearing, which nothing says anywhere.

**No document about the semantics of the physics queries**, as opposed to their signatures.
`shape_cast` returns the minimum-penetration normal (GAP-012), reports contact for a graze against
a resting surface, has no standoff, and `skip_initial_overlaps` `continue`s rather than `break`s.
All four are correct, defensible choices, and all four were established by reading the
implementation.

The document that answers most of this **exists** and is good: `DESIGN_COLLISION.md`, 365 lines,
with a constants table citing Quake 3, Source and Fauerby for each value. It is filed at
`engine/control/first-person/DESIGN_COLLISION.md`, under a component I had already ruled out, and
I never opened it (GAP-021). So the ask here is not "write the page" — it is **put the page where
someone looking for it will be**, next to the queries or next to a `character/` directory. That
one move would have saved this port about six hours and two wrong fixes, and it is the single
highest-value item in this section.

**No note that `Animation`, and things like it, take JSON rather than components.** BUG-1 is a
one-line `@see`.

**No worked example of a hand-built (non-glTF) skinned model.** The glTF path is excellent and
took everything thrown at it (section 7). The port needed a *converter* to that path, which meant
establishing offline what meep expects — joint counts, weight normalisation, clip naming, how
tags become nodes. All of that was inferred from the loader source. `make_box_geometry` is the
model for what would help here: a small, honest, public-API-only example of the thing.

**No statement of what is deliberately not finished.** The README is unusually honest about
`NavigationMeshAgent` being a placeholder and runtime obstacle carving being absent, and that
honesty was worth a great deal — phase 5 was planned around it from the start. The same treatment
for the rest of the package would be worth as much: `ShadeMaterial.draw_side`'s docblock (BUG-6)
is the counter-example, and it cost a feature.

---

## Appendix: environment

| | |
|---|---|
| meep | `@woosh/meep-engine@3.17.0` (peer dependency, never vendored). Findings recorded against 3.0.2 and 3.2.0 are dated as such; BUG-7 was fixed in 3.2.0. The gap register was last re-verified **in full** against 3.14.3 — see the status table at the top of section 3 for what closed. Since then 3.15.0 closed GAP-045 (D-193), 3.16.0 moved the engine onto `Transform64`, opening GAP-049 and GAP-050 (D-206), and 3.17.0 renamed the transform's change announcement (D-207), closing neither — the files behind both gaps are byte-identical across 3.16.0 and 3.17.0. The rest of the register has not been re-walked against any of the three. |
| Node | v24.15.0 |
| TypeScript | 5.9, `strict: true` |
| Bundler | Vite 6 |
| Test runner | Vitest 3 |
| OA gamecode | `OpenArena/gamecode` @ `5478aad23b12857d265103f6aa2f5258c78799c8` |
| ioquake3 | `ioquake/ioq3` @ `588393618dbc82e7207c21c6ddecca229944a03a` |
| Oracle toolchain | Emscripten 6.0.8 (`aeb67926e7de656da38bc807d83050af93578758`) |
| Host | Windows 11, WebGPU via Chrome |
| Test suite | 1,188 tests across 59 files (38 skipped); `npm run check` typechecks, verifies the trap matrix and balance tables against their sources, and runs all of them. Three files need artefacts a fresh clone does not have — `cm-trace.diff`, `pmove.diff` and `physics-divergence` want `oracle/build`, and the trap matrix wants `.refs/` — so a checkout reports those as failures until `npm run setup` and the oracle build have run |

Every number in this document has a command that reproduces it:

| claim | command |
|---|---|
| collision and movement divergence from the C oracle | `npm run divergence` |
| match simulation cost, and the per-trace decomposition | `npm run bench-match` |
| `NavigationMesh` routability from a Q3 level, three ways | `npm run navmesh-probe` |
| what the two collision backends say at one point, or along a walk | `node tools/trace-compare.ts <map> point <x,y,z>` |
| the `trap_` matrix, and that every citation in it still resolves | `node tools/trap-matrix.mjs --check` |
| lighting coverage, asset integrity, a played match | `npm test` |
