# Milestone 1 – POC stabilisation

The fixed-step Rapier simulation is a suitable baseline for the next milestone. The rubber ball compresses, bulges and recovers. The aluminium can buckles and retains its folds after unloading. Both use simulated geometry and the same press controller. Milestone 2 can make each workpiece own its runtime state before Milestone 4 enables simultaneous placement and stacking. The two existing deformation models have different contact and solver requirements.

## Lifecycle and ownership

- `App` creates one `PressSimulation` after Rapier initialises, polls readings every 150 ms, and clears the interval and disposes the simulation on unmount. The viewport advances physics on its render loop. The simulation owns its world and one reusable Rapier event queue.
- A reset builds the replacement world and binds its surface before freeing the previous world. If surface binding or replacement setup fails, it frees the candidate and the active trial can continue. Same-workpiece resets reuse their surface arrays. The settled-state cache has one serialized snapshot per non-empty specimen and is reused across simulations.
- The workpiece component creates its Three.js geometry and disposes it on unmount. React Three Fiber disposes the declarative material. The scene keeps one active workpiece mesh, updates its positions and normals by revision, and switches the mesh and material when the selected specimen changes.
- The production simulation and the diagnostic spike duplicated the choice of visible Rapier mesh. They now share that lookup. Ball tetrahedra and can shell constraints represent different material behaviours and have separate setup code.

## Single-workpiece assumptions and contact

| Area | Current assumption |
| --- | --- |
| Trial lifecycle | One selected specimen and one optional soft body or rigid block. Replacing it rebuilds the shared press world. |
| Presentation and readings | One deformable surface, one reference height and one compression reading. The rendered mesh is keyed by specimen type. |
| Rig and cycle | Both deformable specimens spawn centred on the lower plate. Selecting the can changes the press travel limit and world-level soft-body recovery settings. Automatic cycles track one workpiece. |
| Contact reporting | The diagnostic rigid block has a filtered platen–block contact-force reading. The ball and can currently expose deformation and gap readings. |

Both deformables contact the rigid plates in Rapier. The ball uses a tetrahedral Neo-Hookean material with skin collision. The can uses a plastic spring shell with particle surface colliders, self-contact and crossing recovery. Those paths establish press–workpiece contact for one centred body. Force transfer through workpiece stacks and fragment-to-deformable contacts still need integration evidence before multi-object acceptance.

## Numerical stability

- The outer tick is fixed at 120 Hz, with optional subdivisions. A long render stall contributes at most 50 ms of catch-up time, and invalid or non-positive frame deltas are ignored.
- The can uses a minimum gap of 0.36 simulation units. At the sampled loaded and unloaded states, `pnpm spike` reported zero shell crossings with self-contact and 362 loaded and 307 unloaded with self-contact disabled. The crossing counts describe the sampled geometry. The minimum gap and recovery settings are part of the current can baseline.
- Regression tests check finite surfaces and bound penetration at representative loads. The shell can have local crossings, and the press's force-limited phase is inferred from low plate velocity over consecutive ticks. Parameter sweeps, sustained high-pressure loading, mixed contacts and solver-fault diagnostics remain open.

## Performance baseline

Run `pnpm benchmark` from the repository root. The benchmark drives the application simulation for two seconds lowering and two seconds raising at the default speed and force, using synthetic 60 Hz render deltas. It warms each scenario once, then collects 720 frame samples and three warm resets per specimen. `advance` timings include the fixed-step simulation and surface synchronisation. Browser rendering and normal recomputation are outside these timings.

Recorded on Apple M2 Pro, macOS 26.6.2 arm64, Node 26.15.0 and Rapier 0.21.0, using one substep and four solver iterations.

| Specimen | Advance p50 | Advance p95 | Reset p50 |
| --- | ---: | ---: | ---: |
| Empty press | 0.017 ms | 0.029 ms | 0.221 ms |
| Rubber ball | 3.578 ms | 5.823 ms | 0.464 ms |
| Aluminium can | 2.709 ms | 5.094 ms | 0.343 ms |

## Verification

- The Vitest suite exercises manual travel, force limiting, play speed, pause and reset, rubber compression and recovery, can plasticity, automatic cycle phases, bounded catch-up and 100 physics-world replacements. It also checks that a failed replacement leaves the active trial running and that final disposal releases the event queue.
- A headless Brave WebGL smoke check drove 100 swaps through the workpiece selector. It observed 100 geometry disposal events, 100 material disposal events, and a constant renderer geometry count of 52. Same-specimen Reset reused the rendered mesh. The Lower and Raise controls compressed the ball by 32.7% and then let it recover. The can could be paused and resumed and retained 63.9% compression after the press reopened.
- `pnpm spike` provides the lower-level contact and material cross-check. `pnpm build` validates the static application build.
