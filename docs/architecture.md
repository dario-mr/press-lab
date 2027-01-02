# Architecture

Press Lab is one simulation object that owns the physics, and a React scene that draws it. The UI and the tests use the same entry point, [PressSimulation](../src/simulation/PressSimulation.ts).

## Folders

| Folder | Owns | May import |
|---|---|---|
| `objects` | What each object is: definition, material, shape, how it breaks, its live instance | Types and measurements of the press heads |
| `simulation` | The press, the world, placement, history, replay, sound triggers. No React or drawing | `objects` |
| `rendering` | Models, materials, cracks, debris and particles. Reads the simulation, never changes its physics | `objects`, `simulation` |
| `audio` | Recorded sounds for the simulation's sound events, and the saved volume | Types from `objects` and `simulation` |
| `scene` | The React Three Fiber scene, the camera, dragging and the gizmo | Everything above |
| `ui` | Panels and controls | Everything above |

Particles add landed drops and dust to `residue` so scenes save them. The liquid of a lava lamp is simulated instead, on fixed ticks, so saves and seeks reproduce it. A fracture policy returns a pour, and [lampPour.ts](../src/objects/lampPour.ts) moves it as a particle fluid plus loose drops. The bed and workshop floor use the same depth solver in [bedLiquid.ts](../src/simulation/bedLiquid.ts). The bed has one fixed grid. Floor grids grow around spills and merge when they overlap. Their origins stay aligned to whole cells so the liquid keeps its position as a grid grows. Other objects don't feel the liquid. Paint is a third kind. [bedPaint.ts](../src/simulation/bedPaint.ts) keeps it as a grid of depths in `residue` and moves it on the same ticks. What leaves a raised tube is kept beside the grid until it has fallen to the bed. On lift the flat plate exchanges pigment with the cells it touched. The film on the plate uses the same grid coordinates. Each lift replaces that grid so snapshots can share earlier films.

## Inside the simulation

`PressSimulation` decides when something may happen, records it for undo and passes the work on.

| Module | Owns |
|---|---|
| [trial.ts](../src/simulation/trial.ts) | A Rapier world with its press and objects. Reset, undo and loading build a new one before they dispose the old one |
| [PressController](../src/simulation/PressController.ts) | The ram, its limits, the fitted head and fixture |
| [PressCycle](../src/simulation/PressCycle.ts) | The phases of a stroke |
| [SimulationClock](../src/simulation/SimulationClock.ts) | Turning frame time into fixed ticks |
| [ContactPolicy](../src/simulation/ContactPolicy.ts) | Every solver setting that changes after a world is built |
| [compression.ts](../src/simulation/compression.ts) | One tick: solve, read the loads, break what gave way |
| [PlacementController](../src/simulation/PlacementController.ts) | The open draft, and finding and checking where objects can go |
| [ReplayController](../src/simulation/ReplayController.ts) | Recording a crush and playing it back |
| [ChallengeAttempt](../src/simulation/ChallengeAttempt.ts) | The objectives, verdict and star score of one attempt |
| [sceneState.ts](../src/simulation/sceneState.ts) | Saving and restoring a world, and undo history |
| [DebrisMonitor](../src/simulation/DebrisMonitor.ts) | Whether anything still moves, so the display can stop |

Rapier applies solver settings to the whole world, so an object that needs its own also changes the objects beside it. `ContactPolicy` keeps those cases in one place and uses a load threshold for stiff rigid contacts. For shell recovery it checks height and horizontal overlap with the fitted head, including the shell’s contact skin. These bounds approximate contact. Pressing a tile and a brick together still gives the brick the tile's stiffer contacts.

The solver shortens its contact prediction distance to one tick of travel at the default press speed when two or more shells are under the head and one is loaded. It does the same for two or more piles with at least 100 fragments in total, counting materials with stiff contacts or densely packed fragments. The usual 20 mm margin would add many contacts between nearby small parts.

When a stroke starts from the top with at least three cans, PET bottles, toothpaste tubes or paint tubes under the flat head, `PressSimulation` asks each intact, nearly stationary shell to use fewer collision triangles. Presets make this choice before settling so the first stroke leaves resting objects in place. The fold pattern and rebound can change with mesh resolution. The visible models, mass, material, solver iterations and 120 Hz step stay the same. A shell keeps its mesh once it yields. Before that, a smaller group or a narrow head can switch it back on the next stroke. Copies, resizes and shared setups use the catalogue definition and the user's placement. Saved scenes and replay retain the live collision mesh.

A shared link can wait for model downloads. `SceneControls` tracks which request is newest and checks `PressSimulation.editRevision` before applying it. History operations and changes to ram speed or force advance that counter. The renderer uses `sceneRevision` to detect mesh changes during a frame.

## A frame

1. The scene calls `simulation.advance(delta)`.
2. The clock runs as many 1/120 s ticks as are due. It drops ticks that would take too long, so a heavy scene slows down instead of freezing.
3. The scene updates particles and sound, then draws. When nothing moves, it stops asking for frames. An intact lava lamp is the exception: `simulation.flow` moves its wax between ticks, so the scene keeps drawing.

Each tick:

1. `ContactPolicy` adapts the solver to the objects.
2. `stepCompression` steps the world, then breaks whatever carried too much. Bodies are only replaced after the solve.
3. `DebrisMonitor` tracks translation and rotation separately. For bent fragments it measures translation at the centre of mass. A loose sheet can still have its origin at the centre of its former parent.
4. Each object updates what the solver doesn't know, such as buckling or an apple's stalk. Then paint and spilled liquid flow.
5. Sounds are collected, and the press advances its stroke.
6. During a challenge, the attempt checks its objectives and tracks minimum gap and peak thrust. Live commands count downstrokes. Replay leaves the verdict and score unchanged.
7. Record the tick or advance the replay cursor and apply inputs for the next tick. Inputs at tick zero run when playback starts.

Replay stores the starting scene, timed inputs, the first contact and fracture ticks and, in a challenge, the tick that decided it. Rigid contact comes from tool force events. Soft contact is estimated from surface points and their contact skin within the head footprint. Seeking forward runs fixed ticks in batches with a 12 ms frame budget. Seeking backward restores the starting scene first. Seek batches discard transient audio. The renderer holds the previous frame until the seek completes and React commits the new meshes. Playback pauses at the end. When a stroke continues, `WorkpieceInstance.captureIdle` records drift since the last tick using the checkpoint’s Rapier body handles. Exiting replay restores the live scene and its speed.

The same start and inputs give the same result, which replay depends on. Keep the order in which bodies and colliders are created, adopt the ones a restored world already has instead of rebuilding them, and use no clock or unseeded random numbers in `objects` or `simulation` where they affect physics.

## Drawing the workshop

[Workshop](../src/scene/Workshop.tsx) owns the scene graph. After the simulation and mesh updates, [workshopRenderer](../src/rendering/workshopRenderer.ts) draws the cached hall backdrop, bed and platen reflections, ambient lighting and main view in that order. Warm-up and thumbnails reuse the last reflection. The floor and backdrop register when the hall loads. Nothing is drawn or warmed up before then, because materials compile different programs without its reflections.

[App](../src/App.tsx) mounts the Workshop when the player first enters a mode, then keeps it hidden and paused behind the main menu and the Campaign page. Shared materials hold on to every renderer that drew them, so unmounting it would leak the whole view.

[routes.ts](../src/ui/routes.ts) maps the address to a mode or a campaign level, such as `/campaign/save-the-egg`. A locked or unknown level becomes `/campaign`. `App` loads a level when its route changes. If loading fails, the address returns to what is still open. Back and Forward follow the same rules as the **Main menu** button: they ask before ending an attempt and do nothing while the sandbox press moves. GitHub Pages has no rewrites, so the build workflow copies `index.html` to `404.html`, which Pages serves for every address but the root.

Put solid objects in the reflected group. Its effects group holds previews, particles and the vortex, which appear in the mirror but do not occlude the scene. The ambient pass skips transmissive material groups individually so opaque parts of the same mesh still cast shade. It also skips materials that do not write depth, such as crack lines. Overlays stay outside both passes.

Material compile hooks and frame draws share ambient and mirror resources keyed by WebGL renderer. The workshop disposes them on unmount. The ambient textures are only bound for the main view, including its refraction pass. This keeps them out of their own inputs.

## Coordinates

Lengths are in metres, Y is up and X runs along the bed. The top of the bed is at y = 0 and the workshop floor at −0.65. The `gap` is the height of the lowest point of the fitted tool. The body of the plate is centred `plateHalfHeight` above that.

Most of these spaces share the same types, so the compiler can't tell them apart. Convert with the functions below.

| Space | Origin | Where it appears |
|---|---|---|
| World | Middle of the bed's top | Bodies, `surface.positions`, bounds |
| Authored | The origin the object's geometry was made around: the centre of a rigid object, usually the foot of a shell | `definition.geometry()`, `defaultPose`, `lastPlacement`, `authoredPose` |
| Live | The authored origin of a rigid object, or the centre of mass of a soft one | `workpiece.pose` |
| Rest | Authored, before anything bent it | `surface.restPositions` |
| Draft | The draft's `initialPose`. For a resize, the middle of the fresh shape | `draft.positions` |
| Fragment | The piece's own `center`, which is measured from the whole object's origin | `FragmentGeometry.vertices` |
| Tool contact | The object's origin, at its normal size | `ToolContact`, and the cuts made from it |

| To go from | To | Use |
|---|---|---|
| A live object | The pose that makes a fresh copy there | `workpiece.authoredPose` |
| A pose picked by the user | A moved object | `workpiece.reposition(pose)`, with a **live** pose |
| A draft and a pose | World bounds | `placedBounds(draft, pose, factor)` |
| The anchor of a group | Another member's pose | `translatedPose(anchor, pose, other)` |
| An object | World bounds, with its contact skin | `boundsFor(workpiece)` |
| A world contact | The unscaled object | `toolContact` in `compression.ts` |
| A normal size | Another size | `scaledWorkpiece(definition, factor)`, `scaleFragment(cell, factor)` |
| A resize pivot | The authored origin | `PlacementController.moveSource` |

Rules that keep them apart:

- Creating an object takes an authored pose. Moving one takes a live pose. They are equal for rigid objects only.
- Only authored poses are shared or used to put back a damaged object. `lastPlacement` is always authored.
- `scaledWorkpiece` always starts from the normal size, so scales don't multiply.
- Breaking force grows with area. So does the force that folds a shell, because its frequencies fall as it grows. Write both for the normal size, not the catalogue size.
- `ToolContact` stays at the normal size, so a saved crack still fits after a resize.
- `restPositions` keep their order and values through a crush. Textures and folds depend on them.

## Dimensions

[rig.mjs](../src/simulation/rig.mjs) holds the size of the bed, plate, frame and floor. Colliders and placement obstacles both come from it. Head shapes are in [pressHeads.ts](../src/simulation/pressHeads.ts) and fixtures in [bedFixtures.ts](../src/simulation/bedFixtures.ts). The Blender model has to match all three.

Where something should keep more distance than its shape needs, give the margin a name beside its use, like `ramClearance` or `toolClearance`.

## What breaks an object

A rigid object breaks once its load has stayed above `forceThreshold` for `sustainedSeconds`. The load is the force from the head times the head's `concentration`, or the reaction from below if that is larger. When the load drops, the time runs back instead of starting over.

A wedge concentrates more when only part of its edge is supported, up to the point's value at a corner. This applies to the flat-faced objects listed in `compression.ts`. Round and hollow ones meet the edge in a few points wherever it lands, and their thresholds already allow for that.

## Behaviour of a single object

Take the first of these that is enough:

1. **Numbers in its material or definition.** `fracture`, `damping`, `stiffContacts`, `press`, `settling` and `showsFolds` cover most objects. The simulation reads the field and never asks which object it is.
2. **A [FracturePolicy](../src/objects/fracturePolicy.ts)** in the object's own module, when its pieces break again in a way numbers can't say. The laptop, keyboard, toy car, alarm clock, lava lamp, bulb, dolls and disco ball have one. Its `give` can also bend a piece a little on every tick before it breaks.
3. **State of its own**, like [Apple](../src/objects/apple.ts), the dents of [Soap](../src/objects/soap.ts), the `crush` of a [toy car](../src/objects/toyCar.ts), the `bent` of an [alarm clock](../src/objects/clockDeformation.ts) or the [wax](../src/objects/lavaWax.ts) of a lava lamp, when something lasts between ticks. Add it to `saveState` and `fromState`, or undo will lose it.

For a piece that stays with its parent or flies off in a particular direction, set `FragmentGeometry.release`. Use `'inherit'` to keep the parent's motion, or add a velocity in the parent's frame and a spin in local or world coordinates. The same geometry can set damping and the collider scale (`clearance`) used by both placement and physics.

If a deforming surface folds around a loose part, `allowOverlap` records that surface in `trappedBy`. The simulation filters only that pair until it separates. Other objects, including copies of the same model, still collide with both parts. Saved scenes store the collider handle so the pair survives undo.

A few checks on a named object remain in shared code: the cuts in `contactFracture.ts`, how pieces fly apart in `fracturePhysics.ts`, sound triggers in `soundEvents.ts`, and size corrections in `scaledWorkpiece`. Each has one or two users. Move one out when a further object needs it.
