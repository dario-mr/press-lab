# Press Lab — holistic repository review

**My recommendation is to pause catalogue expansion for a short stabilization and refinement phase.** The project has reached a level of sophistication where improving the underlying systems will pay off across every existing object and make future development considerably easier.

The foundations are good. I would keep React, Three.js, Rapier, the fixed-step simulation, the procedural fracture system and the current asset pipeline. I see no justification for a rewrite.

The biggest opportunities are in **state consistency, physics independence, rendering efficiency and separating object-specific behavior from the simulation engine.**

I reviewed the repository at commit `65f7833`, ran the existing verification suites, and performed additional targeted experiments. I made no source changes.

---

## Follow-up to the review of `72cd571`

The original findings and measurements below describe the starting point. The status notes record subsequent changes. The follow-up covers distant shells (§2.3), edits during loading (§2.6), worker startup (§2.7), crowded-scene timing and resource lifetime (§4.4–4.5), capture safety (§6.2) and keyboard focus (§7.5).

The production build, 689 unit tests, 28 browser tests, calibration against the unchanged baseline and the extended soak test passed. A six-stage brick capture also ran against the existing images.

### Crowded shells after `8264d2b`

Rapier spent most of the slow ticks detecting contacts and solving constraints between folds. Reducing solver iterations produced more wall crossings. Instead, crowded flat-head strokes use 98 particles per can (previously 262) and 81 per PET bottle (previously 271). See [architecture](architecture.md) for the selection rules. This changes individual folds and rebound. The single-object calibration and detailed render models stay unchanged.

These M2 Pro results compare `pnpm benchmark --shells` runs before and after the change. The benchmark supplies 60 frames per second and caps each direction at five simulated seconds. It excludes drawing and the one-time mesh replacement at stroke start.

| Scene | Direction | Solver speed before → after | Frame p95 before → after |
|---|---|---:|---:|
| Four stacked cans | Lower | 0.59× → 0.91× | 20.91 → 9.40 ms |
| Four stacked cans | Raise | 0.49× → 0.96× | 17.98 → 9.82 ms |
| Three PET bottles | Lower | 0.47× → 0.99× | 27.77 → 11.60 ms |
| Three PET bottles | Raise | 0.47× → 1.00× | 19.78 → 8.22 ms |

Across both directions, frames exceeding 16.7 ms fell from 95 to zero for the cans and from 589 to zero for the bottles. The cans still ran below real time because the simulation clock skips a second tick when it expects to exceed its 12 ms physics budget.

## 1. Overall assessment

| Area | Assessment | Main opportunity |
|---|---|---|
| Physics architecture | 🟢 Strong | Isolate object-specific solver adjustments |
| Physical realism | 🟡 Good, uneven | Improve consistency between materials and loads |
| Rendering | 🟢 Sophisticated | Reduce startup cost and resource consumption |
| Code clarity | 🟢 Generally good | Split classes with growing responsibilities |
| Extensibility | 🟡 Increasing friction | Centralize object behavior and registration |
| State management | 🟠 Needs attention | Fix inconsistencies between placement, sharing and restoration |
| Performance | 🟡 Good baseline | Address complex scenes and mobile devices |
| User experience | 🟡 Good | Improve discoverability, feedback and accessibility |
| Automated testing | 🟢 Excellent foundation | Expand integration and regression coverage |
| CI/CD | 🟡 Incomplete | Gate deployment on successful verification |
| Documentation | 🟢 Good object workflow | Document engine architecture and design decisions |

### Original verification results

| Check | Result |
|---|---|
| TypeScript | ✅ Passed |
| Production build | ✅ Passed, with chunk-size warnings |
| Unit tests | ✅ 486 passed across 37 files |
| Browser tests | ✅ 24 passed |
| Performance tests | ✅ Three consecutive isolated passes |
| Working tree | ✅ Clean |

The initial performance run exceeded the ball budget while browser tests were running concurrently. Three subsequent isolated runs passed comfortably.

The passing test suite is encouraging. The additional experiments also revealed several real bugs that the current tests do not catch.

---

# 2. Confirmed bugs and correctness issues

These are the first changes I would make.

## 🔴 2.1 Moving a deformable object corrupts its shared placement

> ✅ **Fixed in Phase 1.**

**Priority — High**

This is the most significant correctness bug I found.

I placed objects, allowed them to settle, moved them horizontally, shared the scene and reopened it. I measured the bottom of each object's bounding box before and after the operation.

| Object | Before sharing | After loading |
|---|---:|---:|
| Can | 0.008 m | 0.589 m |
| PET bottle | 0.008 m | 0.577 m |
| Spring | 0.008 m | 0.559 m |
| Ball | 0.008 m | 0.006 m |

A moved can reappears approximately **58 cm above its intended position**.

The cause is a discrepancy between the coordinate systems used to author and manipulate deformable objects.

- New shells are authored from their base.
- Existing deformable bodies report their center of mass.
- Repositioning saves that center of mass as the new placement.
- Sharing reconstructs the object using the authored coordinate system.

There is already a compensating calculation for duplication, which reinforces the diagnosis.

**Relevant code**

- [WorkpieceInstance.ts — pose](../src/objects/WorkpieceInstance.ts#L235)
- [WorkpieceInstance.ts — reposition](../src/objects/WorkpieceInstance.ts#L488)
- [PressSimulation.ts — sharing](../src/simulation/PressSimulation.ts#L91)
- [PressSimulation.ts — duplication](../src/simulation/PressSimulation.ts#L253)

**Recommendation**

Introduce an explicit distinction between the authored placement pose and the live physics pose. Centralize conversions so duplication, movement, restoration, rotation and sharing use the same rules.

Add regression tests covering moved, rotated and resized deformable objects, including objects resting on other objects.

The restore-damaged operation also consumes the saved placement and should be checked for the same issue.

---

## 🔴 2.2 The application can generate links it refuses to open

> ✅ **Fixed in Phase 1.**

**Priority — High**

I reproduced this with ten stacks of poker chips.

Each stack creates eleven independent objects. Ten stacks produce 110 objects and a perfectly valid encoded link of only 984 characters.

The decoder rejects it because it imposes a 100-object limit.

There is also a coordinate discrepancy. Interactive placement permits positions within approximately ±32.5 m, while shared scenes reject position components beyond ±20 m.

| Operation | Object limit | Position limit |
|---|---:|---:|
| Interactive placement | No corresponding 100-piece limit | ±32.5 m horizontally |
| Scene sharing | No corresponding validation | No corresponding validation |
| Shared scene decoding | 100 | ±20 m |

**Relevant code**

- [sharedScene.ts](../src/simulation/sharedScene.ts#L14)
- [placementDraft.ts](../src/simulation/placementDraft.ts#L155)
- [SceneControls.tsx](../src/ui/SceneControls.tsx#L72)

**Recommendation**

Define a single set of sharing constraints and enforce them before copying a link. Preserve sensible resource limits and give the user meaningful feedback when a scene exceeds them.

Also improve decoder validation.

- Verify that IDs and scales have the expected primitive types.
- Bound decompression as data is read. The current size check occurs after allocating the decompressed text.
- Catch encoding failures as well as clipboard failures.
- Add a round-trip test for every catalogue object and combinations of valid placement operations.

A useful invariant for this project would be that every link successfully produced by the application can be reopened by that same version.

---

## 🔴 2.3 An unrelated object changes the physics of a crush

> ✅ **Fixed in Phase 4 and follow-up.** The first shell check used height alone. A 1.5× bottle at (6, 6) on the floor changed a catalogue bottle’s accumulated plastic strain by 33% at 1,200 N. [ContactPolicy](../src/simulation/ContactPolicy.ts) now checks the fitted head’s footprint too. The [regression test](../tests/multipleWorkpieces.test.ts) compares strain and height after release. Objects pressed together still share Rapier’s global settings.

**Priority — High for realism**

The presence of a ceramic tile anywhere in the scene changes global Rapier contact settings.

[ContactPolicy.ts — updateRigid](../src/simulation/ContactPolicy.ts#L42)

| Solver parameter | Without tile | With tile |
|---|---:|---:|
| Contact natural frequency | 30 | 120 |
| Soft body contact stiffening | 4 | 1 |

I tested a brick under the press, then repeated the experiment with a tile placed separately on the workshop floor, away from the press.

| Experiment | Gap at first fracture |
|---|---:|
| Brick alone | 0.4614 m |
| Brick with distant tile | 0.4755 m |

The brick fractured at a gap approximately **14 mm larger** with the distant tile present.

The workaround addresses a genuine problem with lightweight ceramic plates. Its global scope creates a new problem for a sandbox where arbitrary objects can be combined.

A similar concern exists in shell recovery, where the presence of multiple shells changes the world's prediction distance.

**Recommendation**

- Establish a regression test for physically unrelated objects.
- Investigate per-body and per-material adjustments.
- Where global solver settings are unavoidable, scope them to relevant interactions.
- Compare candidate solutions against every affected material before adopting them.

I would investigate this carefully before changing any solver constants. The present catalogue has clearly received substantial tuning.

---

## 🟠 2.4 Undo can silently change simulation time

> ✅ **Fixed in Phase 1.**

**Priority — Medium, currently mostly affecting experimental settings**

I reproduced the following sequence.

1. Place an object.
2. Select three substeps and eight solver iterations through the simulation API.
3. Undo the placement.
4. Inspect the restored Rapier world.

| Setting | Reported by simulation | Actual restored world |
|---|---:|---:|
| Substeps | 3 | Equivalent to 1 |
| Solver iterations | 8 | 4 |

The simulation continues executing three substeps using a timestep intended for one. Consequently, it can advance approximately three times the intended physical duration.

The experimental settings are not currently exposed in the main UI, which limits immediate user impact.

**Relevant code**

- [PressSimulation.ts — restore](../src/simulation/PressSimulation.ts#L66)
- [PressSimulation.ts — solver settings](../src/simulation/PressSimulation.ts#L543)
- [sceneState.ts](../src/simulation/sceneState.ts#L29)

**Recommendation**

Choose a single owner for solver settings. Reapply session settings on every world replacement, or restore them alongside the saved state. Cover undo, redo, loading and replay with the same tests.

---

## 🟠 2.5 A press head can be changed while the ram is moving

> ✅ **Fixed in Phase 1.**

**Priority — Medium**

I confirmed that during a lowering stroke, the simulation reports the following.

- Object placement is disabled.
- Fixture changes are disabled.
- Head changes are allowed.

Changing to the point head moved the tip from a gap of 1.920 m to 1.760 m and immediately stopped the ram.

This creates a discontinuity in a system otherwise designed around continuous physical motion.

[PressSimulation.ts — canFitHead](../src/simulation/PressSimulation.ts#L417)

**Recommendation**

Require a stationary press before changing heads, consistent with fixture fitting. Retain the current ability to change heads at intermediate stationary heights when clearance permits.

---

## 🟠 2.6 Asynchronous scene loading can overwrite newer work

> ✅ **Fixed in Phase 1.** The latest requested scene wins. The follow-up separates user edits from mesh changes so adjusting force or speed also cancels a pending link. [Browser coverage](../tests/sandbox.browser.ts) delays the tile download and checks both settings independently.

**Priority — Medium**

This is a code-review finding that I have not reproduced interactively.

Shared links are decoded asynchronously, followed by asset loading. There is no request identity or cancellation mechanism.

A possible sequence is that a large shared scene begins loading, the user opens a second scene or starts editing, and the original request eventually completes and replaces the newer work.

[SceneControls.tsx — openShared](../src/ui/SceneControls.tsx#L49)

**Recommendation**

Use a monotonically increasing load request identifier. Only the current request should be allowed to commit. Decide explicitly what happens when the user edits during loading.

Test it using deliberately delayed model responses.

---

## 🟡 2.7 Fragment workers have no failure recovery

> ✅ **Fixed in Phase 2.** A failed worker is replaced and its outstanding pieces are sent again, twice at most. After that, pieces are meshed on the main thread. If the browser refuses to construct a worker, the app immediately uses that same fallback and terminates any other lane. [Worker tests](../tests/pieceWorkers.test.ts) cover initial and replacement failures. Work queued for a deleted object still runs, because a whole object takes about 150 ms.

[pieces.ts — worker management](../src/rendering/pieces.ts#L78)

The worker implementation handles successful messages, but there is no corresponding error handling, failed-request cleanup or retry policy.

If a worker fails, outstanding cells can remain in the `waiting` map and rough placeholder fragments can remain visible.

I would add:

- Worker error handling.
- Cleanup of abandoned requests.
- Deduplication of requested cells already being processed.
- A bounded recovery mechanism.
- An explicit way to request a frame when detailed geometry arrives after the simulation has gone idle.

This is particularly relevant as more objects adopt asynchronous meshing.

---

# 3. Architecture and extensibility

## 3.1 The project is approaching a natural architectural boundary

There are approximately 14,600 lines of TypeScript and TSX across the main source subdirectories, plus the root application, styling, scripts, generators and tests.

The organization is already reasonably clear.

```text
src/
├── audio/
├── objects/
├── rendering/
├── scene/
├── simulation/
└── ui/
```

I would preserve this basic structure.

The growing concern is that the behavior of an individual object is distributed across increasingly many engine-level files.

The current system is excellent at accommodating unusual objects. The cost of accommodation is growing.

### Classes worth reviewing

| File | Lines | Responsibilities |
|---|---:|---|
| [PressSimulation.ts](../src/simulation/PressSimulation.ts) | 874 | Simulation, placement, history, replay, solver settings, sound, press configuration |
| [WorkpieceInstance.ts](../src/objects/WorkpieceInstance.ts) | 603 | Runtime state, damage, fracture, geometry, persistence, lifecycle |
| [SandboxInteraction.ts](../src/scene/SandboxInteraction.ts) | 591 | Camera, gestures, picking, dragging, gizmos, selection |
| [fractureParticles.ts](../src/rendering/fractureParticles.ts) | 557 | Particle effects, residue, emission and rendering |
| [workpieceDefinitions.ts](../src/objects/workpieceDefinitions.ts) | 509 | Catalogue, definitions, scaling, classification and exceptions |

Line counts alone are not a problem. The concern is how many independent reasons each file has to change.

## 3.2 Keep `PressSimulation` as the public interface

> ✅ **Done in Phase 3.** Replay, contact policy and placement have their own classes behind the same interface. World replacement stays in `PressSimulation`, because it touches almost every part of it and `sceneState.ts` already does the saving and restoring.

I would retain its existing interface and gradually extract cohesive responsibilities behind it.

```text
PressSimulation
│
├── PressController          Existing
├── PressCycle               Existing
├── SimulationClock          Existing
├── DebrisMonitor            Existing
├── SoundMonitor             Existing
│
├── SceneHistory             Existing
├── ReplayController         Extract
├── PlacementController      Extract
├── ContactPolicy            Extract
└── SceneSession             Extract if justified
```

Suggested extraction order:

1. Replay recording and playback.
2. Solver and contact policy management.
3. Placement, duplication and resizing.
4. World replacement and scene lifecycle.

The existing API would remain the entry point for the UI and tests. Each extraction can be verified independently.

I would avoid adding a framework, dependency injection library or generalized entity-component system. The existing modules and TypeScript types are sufficient.

## 3.3 Move specialized behavior closer to its object

> ✅ **Done in Phase 3** for every row below. Most of it became data in the definitions and materials. The laptop, bulb, dolls and disco ball share a small [FracturePolicy](../src/objects/fracturePolicy.ts), and the apple keeps its own state. The [architecture notes](architecture.md#behaviour-of-a-single-object) list the few checks that remain elsewhere.

Some examples of object-specific knowledge in generic systems include:

| Generic system | Specialized knowledge |
|---|---|
| `PressSimulation` | Laptop minimum gaps, tile contact stiffness, can scale |
| `compression` | Disco ball rim failure, nested doll behavior |
| `WorkpieceInstance` | Apple stalks, laptop hinges, bulb stages, tile secondary fracture |
| `DebrisMonitor` | Springs, bottles, magnetic balls, mirror strips |
| `RigidWorkpiece` | Apple deformation, crate selection, glass outlines |

These details are legitimate. Their location makes maintenance progressively harder.

I would gradually introduce small, typed object-specific policies.

For example, the laptop's secondary fracture rules could live in `objects/laptop.ts`, with the generic fracture code responsible for applying the result.

```typescript
interface FractureDecision {
  threshold: number
  requiredDuration: number
}

interface FractureBehavior {
  secondaryFailure?(
    context: FragmentLoadContext,
  ): FractureDecision | undefined
}
```

The exact interface should emerge from extracting two or three existing implementations.

Avoid creating a large plugin system with dozens of optional hooks. Preserve simple objects as simple data definitions.

### The desired outcome

Adding an ordinary new brittle object should typically require:

- An object definition.
- Material and geometry data.
- A visual asset or procedural model.
- Sound configuration.
- Tests.

Changes to the generic simulation engine should be exceptional.

---

## 3.4 Establish one source of truth for physical dimensions

> ✅ **Done in Phase 3.** Obstacles come from `rig.mjs`. The old boxes predated the current press model, so objects can now stand about 5 cm closer to the columns, and the beam above the flat plate no longer overlaps them.

An example is the press frame.

[rig.mjs](../src/simulation/rig.mjs#L13) defines its physical dimensions, while [placementDraft.ts](../src/simulation/placementDraft.ts#L102) independently defines obstacle boxes with hard-coded coordinates.

Some boundaries already differ.

There are also repeated assumptions about bed dimensions, head clearance, press travel and support heights.

I would derive placement obstacles from the rig definitions wherever possible. Where conservative clearance is intentional, express it as a named margin.

This is particularly worthwhile after the recent improvements to piston movement and press geometry.

---

## 3.5 Separate authoring, physics and visual coordinate systems

> ✅ **Done in Phase 3** as documentation. The [architecture notes](architecture.md#coordinates) name each space, its conversion functions and the rules between them. Separate types were left out: the conversions already exist, and tests cover the bug that prompted this.

The confirmed deformable placement bug is a symptom of a broader issue.

Press Lab has several coordinate spaces.

- Authored model coordinates.
- Rest geometry.
- Physics center of mass.
- Current deformed vertices.
- Placement and gizmo pivots.
- Fragment-local coordinates.
- World coordinates.

Many are represented with the same `Vector3`, quaternion and pose types.

I would add named conversion functions and document their invariants. A small amount of additional type information would prevent an entire category of bugs.

---

# 4. Performance

## 4.1 The largest easy win is thumbnail optimization

> ✅ **Done in Phase 2.** The thumbnails are 256 × 256 WebP files totalling 253 KB. A unit test limits each one to 32 KB.

This was one of the more surprising findings.

The catalogue contains **24 thumbnails, each 1024 × 1024 pixels**, totaling 16,685,572 bytes.

They are normally displayed at about 42–60 CSS pixels.

| Metric | Current |
|---|---:|
| Thumbnail count | 24 |
| Resolution | 1024 × 1024 |
| Combined PNG size | 15.9 MiB |
| Potential decoded RGBA footprint | 96 MiB |
| Typical displayed width | 42–60 px |

The decoded footprint is a theoretical full-resolution estimate. Actual browser memory usage depends on its image decoding strategy.

**Relevant code**

- [bakeThumbnails.js](../scripts/bake/bakeThumbnails.js#L19)
- [ObjectCatalogue.tsx](../src/ui/ObjectCatalogue.tsx#L5)
- [styles.css](../src/styles.css#L142)

**Recommendation**

Continue rendering the thumbnails at high resolution to preserve edge quality, then downsample the distributed versions.

I would start with:

- 192 × 192 or 256 × 256 output.
- Transparent WebP, compared against optimized PNG.
- Visual comparison at desktop and mobile display sizes.
- A build-time size budget.

At 256 × 256, the theoretical decoded footprint drops from 96 MiB to 6 MiB.

This is a substantial potential improvement with very little gameplay risk.

---

## 4.2 Startup is increasingly expensive

> ✅ **Done in Phase 2.** The press and hall load first, then the catalogue in order, with requested objects ahead of the rest. At 25 Mbit/s the press appears after 3.3 s, down from 16.4 s. `pnpm benchmark:startup` measures it.

The production build produced the following JavaScript chunks.

| Chunk | Minified | Gzipped |
|---|---:|---:|
| Physics | 4.33 MB | 1.64 MB |
| Renderer | 1.18 MB | 325 KB |
| Application | 739 KB | 244 KB |
| **Total** | **6.25 MB** | **2.21 MB** |

Additionally, the source asset directory contains approximately 50 MB of models, textures, thumbnails and audio.

This does not mean all 50 MB must be downloaded before interaction. However, the application eagerly initiates loading of imported catalogue models and performs substantial shader and fracture preparation.

The existing shader warm-up is valuable. The browser test ensuring that shaders are compiled before use is especially good.

I would preserve that capability while introducing explicit priorities.

| Priority | Resources |
|---|---|
| 1 | Physics, camera, press, workshop |
| 2 | Visible catalogue thumbnails and basic interactions |
| 3 | Models for visible or requested catalogue objects |
| 4 | Remaining models and shader variants |
| 5 | Expensive fracture preparation |

The scheduler should prioritize a newly requested object immediately, even when background preparation is underway.

[Current warm-up implementation](../src/rendering/warmUp.ts)

Measure the following before and after:

- Time to first visible press.
- Time to first usable interaction.
- Time to first successful placement.
- First-crush frame time.
- Bytes transferred before interaction.
- Peak memory during warm-up.

---

## 4.3 UI snapshots repeat expensive geometry calculations

> ✅ **Done in Phase 2.** Each object is measured once per snapshot. Three broken glasses now take 0.9 ms, where one took 4.95 ms.

This is a concrete optimization opportunity.

`PressSimulation.snapshot()` calculates which heads and fixtures can be fitted. Those checks repeatedly calculate bounding boxes by traversing fragments and their vertices.

In a local Node microbenchmark after crushing a single object, I measured:

| Object | Fragments | Average `snapshot()` | Average `saveScene()` |
|---|---:|---:|---:|
| Brick | 80 | 0.95 ms | 0.30 ms |
| Ice | 46 | 0.95 ms | 0.11 ms |
| Glass | 63 | 4.95 ms | 0.28 ms |

These measurements are indicative and hardware-dependent. They exclude browser rendering.

For the glass case, reading the application state was considerably more expensive than capturing an entire physics snapshot.

**Relevant code**

- [PressSimulation.ts — snapshot](../src/simulation/PressSimulation.ts#L647)
- [placement.ts — occupiedBounds](../src/simulation/placement.ts#L33)

**Recommendation**

Calculate bounds once per workpiece per relevant update, then reuse them for head clearance, fixtures, placement and selection.

Start with caching local to a single snapshot operation. It is straightforward and avoids the invalidation complexity of a persistent cache.

Later, consider caching across frames for sleeping objects.

---

## 4.4 The physics benchmark is healthy, but too narrow

> ✅ **Done in Phase 2.** `pnpm benchmark` and `pnpm test:performance` cover every scenario below. The [crowded shell follow-up](#crowded-shells-after-8264d2b) reduced the CI p95 budget for both scenes from 65 to 25 ms per tick. Run `pnpm benchmark --shells` on an idle machine to measure lowering and raising separately. The solver speed divides simulated seconds by the sum of each frame’s time allowance or actual solver cost, whichever is greater. It accounts for dropped ticks and overruns, excluding drawing. Passing the CI tick budget does not guarantee real-time playback.

My three isolated runs produced the following p95 ranges.

| Specimen | Measured p95 | Budget |
|---|---:|---:|
| Empty | 0.016–0.017 ms | 0.1 ms |
| Ball | 2.038–2.097 ms | 4 ms |
| Can | 2.742–2.780 ms | 6 ms |
| Glass | 0.500–0.516 ms | 2 ms |

These are good results on the tested Apple M2 Pro.

The existing benchmark measures simulation advancement. It does not reflect the entire cost of rendering, interaction, worker scheduling and UI updates.

I would add representative scenarios.

| Scenario | What it exercises |
|---|---|
| Four stacked cans | Shell self-contact and solver pressure |
| Multiple PET bottles | Crossing recovery |
| Three glasses | Fragment proliferation |
| Mixed brick, ice and apple | Worker concurrency |
| Several magnetic ball sets | Interaction scaling |
| Three chip stacks | Many independent rigid bodies |
| Workshop after multiple crushes | Persistent debris and residue |
| Repeated undo and replay | Snapshot restoration and resource lifetime |

Track median, p95 and worst frame, along with simulated time per real second.

The last metric matters because `SimulationClock` intentionally discards overdue ticks to protect responsiveness. A stable display frame rate can conceal a substantial simulation slowdown.

---

## 4.5 Audit memory lifetime over extended sessions

> ✅ **Done in Phase 2.** `pnpm test:soak` crushes every catalogue object over 40 simulated and 48 browser cycles. The follow-up cycles through Low, Medium and High with restored debris before measuring each round. The thresholds cover the sampled sessions only. Longer sessions, rapid scene loading and clearing during worker activity remain useful stress cases.

Several optimizations deserve a dedicated resource-lifetime review.

- GPU materials retained for shader warm-up.
- Fragment geometry caches.
- Worker queues.
- Batched mesh buffer capacity.
- Saved physics snapshots.
- Undo and redo history.
- Residue accumulation.
- Audio sample decoding.

The current history limit of 48 MiB is a good starting point. However, it only counts serialized world bytes when recording history. It excludes other saved data, and history traversal can accumulate snapshots on the opposite stack without applying that same calculation.

[sceneState.ts — SceneHistory](../src/simulation/sceneState.ts#L54)

I would create a repeatable soak test that performs 30–50 crush, clear, undo and replay cycles.

Track:

- JavaScript heap.
- WebAssembly memory.
- Renderer texture and geometry counts.
- Worker pending requests.
- Snapshot bytes.
- Frame-time degradation.

I found reasons to investigate memory retention. I have not established an actual memory leak.

---

# 5. Physical realism

Press Lab already has a stronger physical foundation than many browser-based destruction simulations. The use of real rigid bodies, deformable shells, material-dependent fracture, progressive damage and persistent debris is worth protecting.

The next improvement should be **consistency of physical response**.

## 5.1 Establish a physical calibration suite

> ✅ **Done in Phase 4.** `pnpm calibrate` crushes every catalogue object under up to 21 conditions in about 45 s and compares 15 measurements with [a recorded baseline](../tests/calibration.json). It is not part of CI.

The existing tests cover many individual behaviors. I would supplement them with a small set of standardized experiments for every crushable object.

| Measurement | Purpose |
|---|---|
| Resting height | Detect sinking and collider mismatch |
| First contact gap | Verify alignment |
| First visible damage | Calibrate material response |
| First fracture load | Compare brittleness |
| Peak resistance | Compare force response |
| Final compressed height | Compare ductility |
| Recovery after release | Compare elasticity |
| Ejected fragment speed | Identify excessive energy |
| Settling time | Identify jitter and unnatural motion |
| Residual deformation | Verify permanent damage |

Run each representative material under variations of:

- Scale.
- Ram speed.
- Force limit.
- Head type.
- Fixture.
- Object orientation.
- Centered and offset placement.

The goal is to preserve credible relative behavior and repeatability. Real-world engineering accuracy would require separate material measurements and calibration.

## 5.2 Review fracture scaling

> ✅ **Done in Phase 4.** Two reversals turned up and are fixed. Small brittle objects sank into the bed instead of breaking, and large shells were too stiff to crush. Shells now follow the same area rule as brittle objects, and catalogue sizes behave as before.

The application already makes a sensible distinction between mass scaling with volume and many fracture thresholds scaling with area.

[workpieceDefinitions.ts — scaledWorkpiece](../src/objects/workpieceDefinitions.ts#L443)

This deserves systematic verification across all materials.

A uniformly scaled object can have different failure modes.

| Failure mode | Important physical factors |
|---|---|
| Crushing | Loaded cross-section |
| Buckling | Wall thickness, geometry and slenderness |
| Bending | Section geometry and support distance |
| Puncture | Local contact patch and thickness |
| Brittle fracture | Stress concentration and flaws |
| Elastic compression | Material stiffness and geometry |

A single scaling rule will inevitably be an approximation across these modes.

I would begin with consistency tests at 0.5×, 0.75×, 1×, 1.5× and 2×, looking for discontinuities and unexpected reversals.

## 5.3 Improve the relationship between tool shape and damage

> ✅ **Done in Phase 4** for the wedge on flat-faced objects. Under a slowly rising force, a brick breaks at about 290 N on its rim and 380 N in the middle, and concrete at 390 N and 540 N. Centred hits barely changed. Round and hollow objects keep the fixed multiplier, because they touch the wedge only in points.

The current heads apply concentration multipliers.

| Head | Concentration |
|---|---:|
| Flat | 1 |
| Cylinder | 1.4 |
| Wedge | 2 |
| Point | 3 |

[pressHeads.ts](../src/simulation/pressHeads.ts#L17)

This is a practical approximation and produces recognizable differences.

A future refinement could incorporate the actual contact patch into fracture decisions. For example, a wedge contacting an object's corner should behave differently from a wedge supported across its entire cutting edge.

Rapier contact data already provides some of the information needed.

I would prototype this on one brittle material and compare the results against the current system before generalizing.

## 5.4 Make force readings more transparent

The analog pressure gauge is a particularly nice detail. The current implementation reconstructs actuator thrust from motor behavior because direct solver force information is incomplete for some interactions.

[PressController.ts — measureThrust](../src/simulation/PressController.ts#L69)

There are several distinct quantities involved:

- Requested force limit.
- Estimated actuator thrust.
- Contact force on the object.
- Local effective load used for fracture.
- Hydraulic pressure displayed by the gauge.

These should remain explicitly distinguished in naming and documentation.

An optional instrument display could provide significant value:

- Actual ram speed.
- Current gap.
- Estimated actuator force.
- Peak force during the stroke.
- Force-versus-displacement graph.
- First failure marker.

This would give the product a stronger experimental identity and make it easier to tune materials internally.

## 5.5 Improve realism through secondary details

> ✅ **Done in Phase 4** for the low-risk rows that were missing: a contact sound for objects that break (since removed), dust from the first cracks, and a hydraulic sound that follows the load. Cracking already sounded different from breaking. Creases, fragment rolling, debris on residue, machine vibration and indentation before puncture are left out.

Once physical consistency is established, I would prioritize these visual and acoustic refinements.

| Improvement | Expected impact | Risk |
|---|---|---|
| Material-dependent contact sounds at low speeds | High | Low |
| Distinguish initial cracking from catastrophic failure | High | Low |
| Small dust emissions immediately before brittle failure | Medium | Low |
| More visible permanent creases after unloading | High | Medium |
| Fresh fracture faces contrasted with worn exterior surfaces | High | Low |
| Pressure-dependent hydraulic sound | High | Low |
| Debris interacting with existing residue | Medium | Medium |
| Material-dependent fragment rolling and sliding | High | Medium |
| Subtle machine vibration under load | Medium | Low |
| Progressive local indentation before puncture | High | Higher |

Several of these capabilities already exist in some form. The opportunity is to bring their quality and consistency across the catalogue.

I would keep camera shake minimal or optional. The current stable camera is useful for observing the experiment.

---

# 6. Rendering quality and visual design

## 6.1 Preserve the current visual identity

The repository has a coherent visual direction.

- Industrial workshop environment.
- Physically grounded materials.
- A detailed press.
- Real-time reflections.
- Strong material differentiation.
- Object-specific fracture surfaces.
- Minimal interface competing with the experiment.

I would refine this identity without redesigning it wholesale.

## 6.2 Introduce repeatable visual regression captures

> ✅ **Done in Phase 4.** `pnpm capture` photographs nine representative objects at the six stages below, and `--all` covers the catalogue. `--against` puts an earlier capture beside the new one. Capture names must be nonempty and contain only letters, digits, underscores or hyphens. The tool stages screenshots and the report together and replaces the destination only on success. Inspect the comparison visually. Pixel differences are reported for review.

The object workflow already recommends capturing four stages of a crush. I would automate that recommendation.

For each representative object, capture:

1. At rest.
2. First contact.
3. Initial failure.
4. Maximum compression.
5. Immediately after release.
6. Settled debris.

Use fixed camera, lighting, head, scale and simulation-step positions.

This would make it much easier to determine whether a change improved the can while inadvertently degrading the bottle, lighting, glass or neighboring objects.

I would use a small representative set for routine validation and the entire catalogue for periodic reviews.

## 6.3 Add adaptable rendering quality

> ✅ **Done in Phase 2.** The settings menu offers High, Medium and Low. The app starts at High and remembers the choice on the device. The level never changes by itself.

The bed reflection is visually valuable, but requires another rendering pass. Shadows, transmission, refractive materials and fragment detail can also become expensive on mobile devices.

Consider three internal quality levels.

| Feature | High | Medium | Low |
|---|---|---|---|
| Bed reflection | 512 | 256 | Reduced or disabled |
| Shadow resolution | 2048 | 1024 | 512 |
| Pixel ratio cap | 1.5 | 1.25 | 1 |
| Particle density | Full | Reduced | Minimal |
| Secondary visual debris | Full | Reduced | Minimal |

The most important principle is preserving physical outcomes between quality settings.

Use sustained frame-time measurements and conservative transitions. Avoid continuously changing quality during a crush.

## 6.4 Review fragment geometry transitions

The fallback geometry shown while worker-generated fragments arrive is a sensible performance technique.

Potential refinements include:

- Prioritize large visible fragments.
- Prioritize pieces close to the camera.
- Avoid spending immediate worker time on hidden secondary fragments.
- Ensure settled fragments receive their detailed replacements.
- Reclaim obsolete work after clearing or replacing a scene.

---

# 7. User experience

## 7.1 Improve feedback when placement fails

> ✅ **Done in Phase 5.** Pointer and keyboard previews report what blocks the placement. Keyboard edits require a valid position when confirmed. Dragging an existing object still remembers the last valid position.

The application currently contains sophisticated placement validation. Much of its reasoning is invisible to the user.

I would change the validation result internally from a simple boolean to something that can also explain rejection.

Examples:

- Insufficient clearance under the press.
- Collision with the frame.
- Collision with another object.
- Outside the workshop.
- Object cannot be resized after deformation.
- Fixture obstructed.

The UI could display a small contextual message near the placement preview.

This would make the existing system feel more predictable without adding much permanent UI.

## 7.2 Make useful controls easier to discover

> ✅ **Done in Phase 5.** The header help button and `?` open the shortcut guide. The catalogue gives placement instructions on demand.

The README documents several powerful features that are easy to miss inside the application.

- Shift-click selection.
- G, R and E transformations.
- Duplication.
- Camera focus.
- Camera reset.
- Undo and redo.
- Touch-and-hold placement.
- Exact rotation.

A compact shortcut panel activated with `?` would be worthwhile.

I would also consider a dismissible first-use hint for catalogue placement and press operation.

## 7.3 Clarify the scene operations

> ✅ **Done in Phase 5.** Scene controls and the save dialog distinguish saved damage from shared setups. See [Saving and sharing](../README.md#saving-and-sharing).

The application has several related operations with substantially different semantics.

| Operation | Intended behavior |
|---|---|
| Save scene | Preserve the current physical scene |
| Share scene | Share the original setup |
| Replay | Reproduce the last crush |
| Restore object | Replace a damaged object |
| Reset press | Raise the ram |
| Clear scene | Remove workpieces and residue |

Those distinctions are powerful. They deserve clearer descriptions, particularly sharing.

For example, the sharing tooltip could explicitly say that the link recreates the setup before crushing.

## 7.4 Improve audio controls

> ✅ **Done after Phase 4.** The settings menu has a mute button and a volume slider, and the browser remembers both. Machine and object sounds share one volume.

Spatial audio is a meaningful part of Press Lab's experience. The sound engine already has voice limiting, idle suspension and material-specific samples.

I would add:

- Mute.
- Master volume.
- Remembered local volume preference.
- Optional separation of machine and object sounds.

These are low-risk improvements and especially useful for a browser application that may be used in shared environments.

## 7.5 Accessibility

> ✅ **Phase 5 pass complete.** See the [keyboard paths](../README.md#shortcuts) for placing, selecting and editing individual objects. Disabled tools explain common constraints. Reduced motion skips camera interpolation and the decorative clearing vortex. Group selection still uses Shift-click.

The existing use of semantic buttons, ARIA labels, dialogs and keyboard shortcuts is a good starting point.

Areas worth improving:

- ✅ Focused sliders keep native arrow-key behavior. The Settings popover suppresses global shortcuts while open.
- ✅ Focused press buttons support Enter and Space.
- ✅ Keyboard placement includes a live preview, confirmation and cancellation.
- ✅ Tooltips and accessible descriptions explain common disabled states.
- ✅ Camera and clearing effects respect reduced-motion preferences.

[PressControls.tsx](../src/ui/PressControls.tsx#L31)

I would retain the global press shortcuts whenever focus is outside editable controls.

---

# 8. Testing and release engineering

## 8.1 Existing testing is a major strength

The project's test coverage is substantially more developed than is typical for a browser physics sandbox.

Particularly valuable areas include:

- Object-specific fracture behavior.
- Replay.
- Camera interaction.
- Physics performance.
- Mobile controls.
- Model-loading failures.
- Shader compilation.
- Geometry clipping.
- Placement and resizing.

Protect these investments.

## 8.2 Deployment can currently publish a failing commit

> ✅ **Fixed in Phase 1** for unit and performance checks. Browser tests still run only locally, because WebGL is too slow on the Linux runner.

**Priority — High**

The repository has two separate workflows.

- [build.yml](../.github/workflows/build.yml)
- `deploy.yml`, since merged into `build.yml`

The first runs build, unit tests and performance checks.

The second independently builds and deploys pushes to `main`.

Consequently, a commit that builds successfully but fails its unit or performance tests can still be deployed.

Browser tests are also absent from the workflows.

**Recommendation**

Use one verified release pipeline with job dependencies.

```text
Install and type-check
          │
          ├── Unit tests
          ├── Performance checks
          ├── Browser smoke tests
          └── Production build
                    │
             All checks pass
                    │
             Deploy artifact
```

Run the performance job with sufficient isolation to avoid contention.

Start with a small browser smoke suite in CI if software-rendered WebGL makes the full suite too expensive. Run the complete browser suite periodically.

Build the production artifact once and deploy that exact artifact.

## 8.3 Add invariant-based regression tests

Existing tests frequently verify individual specimens. The next step is testing guarantees shared across the catalogue.

| Invariant | Example |
|---|---|
| Placement round trip | Move, share, load and compare position |
| Unrelated-body independence | Distant objects should not materially affect a crush |
| Snapshot consistency | Restore and compare actual solver configuration |
| Valid geometry | No NaN or infinite vertex positions |
| Mass conservation | Fragment masses match the source within tolerance |
| Energy stability | No unexplained extreme fragment velocities |
| Replay consistency | Compare key events at different playback speeds |
| Cleanup | Repeated clear operations release transient resources |
| Catalogue completeness | Every visible object has required assets and behavior |
| Scale consistency | No abrupt unexpected failure at neighboring scales |

I would use deterministic, parameterized tests before introducing an additional property-testing dependency.

## 8.4 Add a static catalogue audit

> ✅ **Done after Phase 4** as [a test](../tests/assets.test.ts), so it blocks a broken deployment. It checks for unused or oversized files, silent or missing sounds, faulty geometry in models and broken pieces, and models that don't fit their object. It found missing normals on the bulb and the cardboard box, now fixed. The Shiba's model is 14% wider than its body, which squeezes it a little on screen. That is left as a known exception.

A simple validation script could verify:

- Missing thumbnails.
- Unreferenced GLBs.
- Missing material mappings.
- Missing audio sample references.
- Invalid default dimensions.
- Invalid mass or density.
- Duplicate catalogue identifiers.
- Missing fracture material layers.
- Inconsistent baked model and collision data.
- Oversized assets.

This would complement the existing object workflow and catch errors before starting the application.

## 8.5 Introduce lightweight code consistency checks

The repository uses strict TypeScript, which is an excellent baseline.

I would add:

- Unused import detection.
- Unused local variable checks where practical.
- React hook validation.
- Formatting conventions for new changes.
- A check for accidental circular dependencies between simulation and rendering.

Avoid a repository-wide formatting commit during this phase. It would create substantial review noise while offering little immediate benefit.

---

# 9. Documentation and maintainability

The existing [object authoring guide](adding-objects.md) is unusually useful. It captures real knowledge accumulated through implementation, including previous physics problems and their solutions.

I would complement it with four short documents.

| Document | Contents |
|---|---|
| `architecture.md` | Module ownership, dependencies and frame lifecycle |
| `physics.md` | Units, coordinate systems, solver settings, material calibration and approximations |
| `performance.md` | Frame budgets, benchmark scenarios, profiling and resource lifetime |
| `scene-state.md` | Placement, snapshots, undo, replay, sharing and object restoration |

The physics document is especially important.

The source contains many carefully chosen values that embody previous experimentation. Future contributors need to understand which are:

- Physical quantities.
- Material properties.
- Numerical stability adjustments.
- Visual approximations.
- Performance compromises.

That knowledge is more valuable than replacing the constants with elaborate abstractions.

---

# 10. What I would deliberately leave alone

There are several systems I consider worth preserving.

| System | Recommendation |
|---|---|
| Rapier | Keep |
| React Three Fiber | Keep |
| Fixed-step simulation | Keep |
| Demand-driven rendering | Keep |
| Procedural fracture geometry | Keep |
| Object-specific Blender generators | Keep |
| Worker-based fragment preparation | Keep and strengthen |
| Binary physics snapshots | Keep |
| Shader warm-up | Keep and prioritize |
| Existing catalogue and visual identity | Keep |
| No backward-compatibility policy | Keep |

I would also avoid premature adoption of:

- A new physics engine.
- A generalized ECS architecture.
- A global application state library.
- A comprehensive object plugin framework.
- Moving the entire simulation into a worker.
- A new rendering backend.
- A wholesale UI redesign.

Any of these could be investigated later if concrete profiling or maintainability evidence warrants them.

---

# 11. Recommended refinement roadmap

I would organize the work into small, independently verifiable changes.

## ✅ Phase 1 — Correctness and safety (done)

| # | Task | Effort | Risk |
|---|---|---|---|
| 1 | ✅ Add regression tests for the confirmed bugs | Small | Very low |
| 2 | ✅ Fix shared placement of moved deformable objects | Medium | Low |
| 3 | ✅ Unify sharing constraints and validation | Small | Low |
| 4 | ✅ Fix solver configuration after restoration | Small | Low |
| 5 | ✅ Prevent head changes during movement | Small | Low |
| 6 | ✅ Protect asynchronous scene loading from stale results | Small | Low |
| 7 | ✅ Gate deployment on passing checks | Small | Low |

## ✅ Phase 2 — Performance and resilience (done)

| # | Task | Effort | Risk |
|---|---|---|---|
| 8 | ✅ Optimize distributed thumbnails | Small | Very low |
| 9 | ✅ Reuse bounds during snapshot calculations | Small | Low |
| 10 | ✅ Expand complex-scene benchmarks | Medium | Very low |
| 11 | ✅ Add resource-lifetime soak tests | Medium | Very low |
| 12 | ✅ Improve worker error handling | Medium | Low |
| 13 | ✅ Prioritize startup and background preparation | Medium | Medium |
| 14 | ✅ Introduce rendering quality levels | Medium | Medium |

## ✅ Phase 3 — Architecture (done)

| # | Task | Effort | Risk |
|---|---|---|---|
| 15 | ✅ Document architecture and coordinate systems | Small | Very low |
| 16 | ✅ Centralize rig and placement dimensions | Medium | Low |
| 17 | ✅ Extract replay management | Medium | Low |
| 18 | ✅ Extract contact policy management | Medium | Low |
| 19 | ✅ Extract placement management | Medium | Medium |
| 20 | ✅ Consolidate specialized object behavior | Larger | Medium |

## ✅ Phase 4 — Physics and realism (done)

| # | Task | Effort | Risk |
|---|---|---|---|
| 21 | ✅ Establish standardized crush calibration | Medium | Very low |
| 22 | ✅ Automate visual regression captures | Medium | Very low |
| 23 | ✅ Investigate global solver coupling | Larger | Higher |
| 24 | ✅ Review fracture and deformation scaling | Larger | Medium |
| 25 | ✅ Improve contact-dependent fracture behavior | Larger | Higher |
| 26 | ✅ Refine material-specific secondary effects | Medium | Low |

## Phase 5 — Experience

- ✅ Better placement feedback.
- ✅ Shortcut discovery.
- ✅ Audio controls.
- ✅ Accessibility improvements.
- ✅ Clearer sharing and restoration semantics.
- Optional experimental instrumentation.

---

# 12. My top ten priorities

If we restrict this stabilization phase to ten actions, I would choose these, in order.

1. ✅ **Fix deformable object placement and sharing.**
2. ✅ **Guarantee that generated scene links can be reopened.**
3. ✅ **Prevent deployment when verification fails.**
4. ✅ **Reduce thumbnail size and decoded memory consumption.**
5. ✅ **Fix world restoration and solver configuration consistency.**
6. ✅ **Eliminate repeated bounding-box calculations within snapshots.**
7. ✅ **Establish complex-scene performance and memory benchmarks.**
8. ✅ **Establish repeatable physical and visual calibration tests.**
9. ✅ **Investigate object-dependent global solver settings.**
10. ✅ **Begin extracting specialized behavior from the core simulation classes.**

---

## Final assessment

Press Lab has progressed from a physics demonstration into a fairly sophisticated interactive simulation. Its strongest qualities are the diversity of material behavior, the attention to visible fracture detail, the combination of physical and procedural techniques, and the unusually comprehensive automated tests.

Its greatest architectural risk is that every new object introduces another exception into shared systems. Its greatest realism risk is that those exceptions occasionally influence unrelated objects. Its greatest immediate performance opportunity is asset delivery and repeated geometric calculations.

**I would spend the next development cycle making the existing 24 objects work better together before adding the 25th.**

The project is in a good position to do that incrementally. The current test suite provides a strong starting point for making these improvements without losing the behavior that already works.