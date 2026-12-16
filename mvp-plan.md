# Press Lab — MVP Implementation Plan

## 1. Objective

Evolve the existing hydraulic press POC into a playable, extensible physics sandbox.

The MVP should allow users to experiment with multiple objects, materials, object configurations and compression settings while providing satisfying, physically driven destruction.

The primary goals are:

- Expand the range of simulated material behaviours.
- Introduce brittle fracture and fragmentation.
- Support multiple simultaneously simulated objects.
- Enable interactive object placement, rotation and stacking.
- Improve visual and audio feedback.
- Introduce real-time physical measurements.
- Preserve simulation stability and browser performance.

The application should remain entirely client-side and deployable as a static website.

## 2. Technical constraints

- Retain the existing technology stack and physics implementation wherever possible.
- Do not rewrite working POC functionality without a demonstrated technical reason.
- Keep physics simulation independent of React and rendering.
- Maintain a fixed physics timestep.
- Avoid storing high-frequency simulation data in React state.
- All object deformation and destruction must be driven by simulation.
- Precomputed fracture geometry is acceptable; predefined destruction animations are not.
- Prefer reusable simulation behaviours over object-specific physics implementations.
- Prioritise convincing physical behaviour over scientifically accurate engineering simulation.
- Introduce additional dependencies only when justified.

## 3. Milestone 1 — POC stabilisation

Before expanding functionality, review the existing implementation and establish a reliable baseline.

### Tasks

- Review simulation lifecycle and resource ownership.
- Identify assumptions that restrict the simulation to a single object.
- Review collision handling between rigid and deformable bodies.
- Verify that simulation reset correctly disposes of physics and rendering resources.
- Identify duplicated object-specific simulation logic.
- Establish baseline performance measurements.
- Add regression tests for existing rubber ball and aluminium can behaviour.
- Identify known numerical stability issues.

### Acceptance criteria

- Existing objects retain their current behaviour.
- Existing press controls continue to function.
- Repeated object replacement does not cause resource leaks.
- Baseline performance measurements are recorded.
- Existing functionality is covered by appropriate regression tests.

Avoid speculative architectural changes during this milestone.

## 4. Milestone 2 — Extensible object and material system

Refactor the object system to accommodate multiple material types, simulation behaviours and object instances.

### Object definitions

Separate immutable object definitions from runtime object instances.

An object definition should describe:

- Unique definition identifier.
- Display name.
- Description.
- Catalogue category.
- Geometry.
- Dimensions.
- Mass or density.
- Material configuration.
- Supported simulation behaviours.
- Default orientation.
- Visual appearance.

An object instance should contain:

- Unique runtime identifier.
- Reference to its object definition.
- Position and orientation.
- Physics handles.
- Rendering handles.
- Current deformation state.
- Damage state.
- Lifecycle state.

Multiple instances must be able to share the same object definition without sharing mutable simulation state.

### Material behaviours

Introduce reusable simulation capabilities:

| Behaviour | Responsibility |
|---|---|
| Rigid | Conventional rigid-body dynamics |
| Elastic | Reversible deformation |
| Plastic | Permanent deformation |
| Brittle | Fracture after structural failure |
| Mechanical | Constraint-driven compression and movement |

These behaviours may be combined where supported by the simulation.

Material parameters should include applicable properties such as density, stiffness, damping, friction, restitution, plastic yield threshold and fracture resistance.

Do not force all materials into a single universal physics representation. Volumetric bodies, thin shells and rigid fragments may require different internal implementations.

### Object lifecycle

Support the following lifecycle operations:

- Spawn.
- Activate.
- Deform.
- Fracture.
- Remove.
- Reset.
- Dispose.

### Acceptance criteria

- Multiple instances can be created from a single object definition.
- Adding an object does not require modifying the main simulation loop.
- Existing objects use the new object system.
- Material configurations are reusable.
- Removing one object does not affect unrelated objects.
- Object-specific simulation resources are disposed of correctly.

## 5. Milestone 3 — Brittle fracture and fragmentation

Introduce brittle material behaviour using a brick as the initial implementation.

### Fracture strategy

Use a pre-fractured object composed of irregular convex fragments.

Initially, the object behaves as an intact rigid body or bonded rigid-body cluster.

When its structural failure threshold is exceeded, relevant bonds break or the intact body is replaced by independently simulated fragments.

Prefer progressive bond failure when practical.

### Fragment generation

Investigate:

- Voronoi-based fracture geometry.
- Procedurally generated irregular fragments.
- Convex collision shapes.
- Internal fracture surface materials.
- Deterministic generation using a random seed.

Fracture geometry should be generated at build time or object initialisation rather than during every simulation step.

### Failure detection

Evaluate fracture using available physical measurements:

- Contact force.
- Contact impulse.
- Estimated compressive stress.
- Accumulated damage.
- Localised bond stress, where available.

Use sustained loading or accumulated damage where appropriate to avoid accidental fracture from minor numerical impulses.

Fracture thresholds must be configurable per material.

### Fragment simulation

After fracture:

- Fragments become independently simulated rigid bodies.
- Total mass should approximately match the original object.
- Existing linear and angular momentum should be preserved where practical.
- Fragments interact with the press, floor and other objects.
- Internal fracture surfaces become visible.
- Fragments remain in the scene until removed or reset.

Do not introduce arbitrary explosive impulses merely to make destruction more dramatic.

### Initial brick behaviour

The brick should:

- Resist compression while intact.
- Exhibit sudden or progressive structural failure.
- Break into irregular fragments.
- Continue fragment interaction under additional compression.
- Remain permanently destroyed after unloading.

Secondary fracture of existing fragments is optional.

### Acceptance criteria

- A brick remains intact under insufficient load.
- Increasing compression eventually causes fracture.
- Fragments originate from the original brick geometry.
- Fragments interact physically with their surroundings.
- Fracture does not cause uncontrolled energy generation.
- Identical seeded configurations produce reasonably repeatable behaviour.
- Repeated fracture operations do not cause numerical instability.

## 6. Milestone 4 — Multiple objects

Remove the single-object restriction from the simulation.

### Tasks

- Introduce an object instance registry.
- Support spawning multiple objects.
- Support multiple instances of the same object.
- Support individual object removal.
- Support clearing all objects.
- Support resetting the complete experiment.
- Ensure all active objects participate in collision detection.
- Ensure rigid bodies and deformable bodies interact wherever supported.

### Mixed-material interactions

Validate combinations such as:

- Multiple aluminium cans.
- Multiple rubber balls.
- Brick on top of a rubber ball.
- Rubber ball between two bricks.
- Aluminium can underneath a brick.
- Brick fragments interacting with deformable objects.

Objects must transfer forces through physical contact rather than being compressed independently according to press position.

### Collision handling

Pay particular attention to:

- Deformable-to-deformable collisions.
- Deformable-to-rigid collisions.
- Self-collision.
- Fragment-to-deformable collisions.
- Stable stacking.
- High-pressure contact resolution.

Avoid disabling important collision interactions merely to improve performance.

### Acceptance criteria

- At least five simultaneously active objects can be simulated.
- Multiple copies of the same object behave independently.
- Objects can be stacked.
- Compression transfers through stacked objects.
- Fracture fragments interact with surrounding objects.
- Removing an object leaves the remaining simulation intact.
- Reset removes all objects, fragments and associated resources.

## 7. Milestone 5 — Interactive object manipulation

Allow users to construct their own experiments.

### Object spawning

Provide an object catalogue from which users can:

- Spawn an object.
- Drag an object into the workspace.
- Spawn multiple instances.
- Duplicate an existing object.

New objects should spawn at a valid position without intersecting the press or other objects.

### Object selection

Users must be able to select objects directly in the 3D viewport.

Selected objects should display a subtle outline or selection indicator.

### Transformation controls

Support:

- Translation along individual axes.
- Rotation around individual axes.
- Free positioning on the compression plate.
- Vertical positioning for stacking.
- Reset orientation.
- Delete.
- Duplicate.

Use existing Three.js transformation utilities where appropriate.

### Placement mode

Introduce an explicit placement mode to avoid conflicts between manipulation and active physics simulation.

While manipulating an object:

- The press must stop moving.
- The object may temporarily become kinematic or the simulation may pause.
- Its intended position should be visually represented.
- Invalid placement should be detected or corrected.
- Physics state must be synchronised before simulation resumes.

Do not teleport active dynamic objects into overlapping configurations.

### Camera interaction

Ensure object manipulation does not conflict with:

- Orbit controls.
- Camera zoom.
- Camera panning.
- Object selection.

### Acceptance criteria

- Objects can be positioned without modifying application code.
- Users can construct stable stacks.
- Objects can be rotated into different crushing orientations.
- Selection and manipulation are intuitive.
- Invalid placements do not destabilise the simulation.
- Manipulated objects resume normal physical behaviour.

## 8. Milestone 6 — Expand the object catalogue

Introduce additional objects incrementally, reusing existing simulation capabilities.

### Target catalogue

| Object | Material behaviour |
|---|---|
| Rubber ball | Elastic |
| Aluminium can | Plastic thin-shell deformation |
| Brick | Brittle fracture |
| Sponge | Highly compressible elastic material |
| Metal spring | Mechanical constraints |
| Plastic bottle | Elastic and plastic thin-shell deformation |
| Ceramic tile | Brittle fracture |
| Wooden block | Direction-dependent fracture |

### Sponge

Implement a highly compressible deformable body.

Expected behaviour:

- Large compression under relatively low force.
- Less strict volume preservation than rubber.
- Gradual recovery after unloading.
- Stable repeated compression.

### Metal spring

Implement a mechanically constrained spring.

Expected behaviour:

- Predictable compression resistance.
- Stored elastic energy.
- Rebound after unloading.
- Physical interaction with other objects.

Permanent spring deformation is optional.

### Plastic bottle

Reuse thin-shell simulation capabilities where possible.

Expected behaviour:

- Initial structural resistance.
- Irregular buckling.
- Partial recovery after unloading.
- Residual permanent deformation.

Use an empty, open bottle initially to avoid internal air-pressure simulation.

### Ceramic tile

Reuse the brittle fracture system.

Expected behaviour:

- Minimal deformation before fracture.
- Irregular sharp-looking fragments.
- Material-specific fracture thresholds.
- Different failure behaviour from the brick.

### Wooden block

Introduce directional material resistance where practical.

Expected behaviour:

- Different resistance depending on orientation.
- Splitting along the simulated grain direction.
- Progressive structural failure.

The wooden block may be deferred if directional fracture requires disproportionate implementation complexity.

### Acceptance criteria

- At least six distinct objects are available.
- Objects exhibit visibly different physical behaviours.
- New objects reuse existing simulation capabilities where appropriate.
- Every object supports spawning, selection, positioning and removal.
- No object relies on predefined crushing animations.

## 9. Milestone 7 — Press and simulation controls

Improve the existing controls to support more complex experiments.

### Press controls

Provide:

- Lower.
- Raise.
- Stop.
- Adjustable movement speed.
- Adjustable maximum force.
- Maximum travel limit.
- Automatic stop at travel or force limits.

Support continuous operation through press-and-hold controls or an explicit movement toggle.

### Simulation controls

Provide:

- Play.
- Pause.
- Step forward by one physics timestep.
- Normal speed.
- Half speed.
- Quarter speed.
- One-tenth speed.
- Reset experiment.
- Clear workspace.

### Keyboard shortcuts

Suggested defaults:

| Shortcut | Action |
|---|---|
| Space | Pause or resume |
| Arrow down | Lower press |
| Arrow up | Raise press |
| Escape | Stop press or cancel manipulation |
| Delete | Remove selected object |
| R | Reset experiment |
| D | Duplicate selected object |

Keyboard shortcuts must not interfere with text inputs or other interactive UI elements.

### Acceptance criteria

- Press operation remains predictable with multiple objects.
- Simulation speed does not alter physical material properties.
- Pausing preserves the current simulation state.
- Reset restores a clean experiment.
- Force limits remain effective under high-resistance loading.

## 10. Milestone 8 — Visual improvements

Transform the existing functional scene into a coherent industrial environment.

### Environment

Improve:

- Workshop floor.
- Background.
- Hydraulic press structure.
- Piston and compression plates.
- Lighting.
- Shadows.
- Metallic reflections.

Use physically based materials and environment lighting.

Prefer procedural geometry and reusable textures over large external assets where practical.

### Object appearance

Introduce material-specific rendering:

- Metallic reflections for aluminium.
- Rough surfaces for bricks.
- Porous texture for sponges.
- Transparency for plastic bottles.
- Visible grain for wood.
- Distinct internal fracture surfaces.

Deformed meshes should maintain visually correct surface normals.

### Visual effects

Introduce event-driven effects:

- Dust during brittle fracture.
- Small decorative debris.
- Subtle camera vibration.
- Brief material failure effects.
- Optional automatic slow motion during major fracture events.

Decorative particles must remain separate from physically significant debris.

### Camera

Support:

- Default workshop view.
- Close-up crushing view.
- Side view.
- Camera reset.
- Optional automatic framing of the active experiment.

### Acceptance criteria

- Objects are visually distinguishable by material.
- Deformation is clearly visible.
- Fractured objects expose appropriate internal surfaces.
- Visual effects do not significantly degrade simulation performance.
- Camera effects can be disabled.

## 11. Milestone 9 — Audio feedback

Implement an event-driven audio system using the Web Audio API or a lightweight audio library.

### Sound categories

- Hydraulic motor.
- Piston movement.
- Metal creaking.
- Metal buckling.
- Rubber compression.
- Brittle cracking.
- Fragment impacts.
- Object placement.
- Mechanical spring movement.

### Event integration

Generate audio events from physical state changes:

- Press movement started or stopped.
- Contact established.
- Contact impulse exceeded a threshold.
- Plastic deformation increased.
- Structural fracture occurred.
- Fragment impacted a surface.

Map physical intensity to sound volume and variation.

Introduce cooldowns, thresholds and concurrency limits to avoid excessive simultaneous sound playback.

### Audio controls

Provide:

- Master volume.
- Effects volume.
- Mute.
- Persistent audio preferences.

### Acceptance criteria

- Audio responds to simulated events.
- Different materials produce distinguishable sounds.
- Repeated contacts do not generate excessive audio.
- Pausing stops continuous simulation sounds.
- Audio can be completely disabled.

## 12. Milestone 10 — Laboratory mode

Introduce optional scientific-style instrumentation.

Laboratory mode should enhance the sandbox without introducing a separate simulation implementation.

### Live measurements

Display available measurements:

- Press displacement.
- Press velocity.
- Applied force estimate.
- Peak applied force.
- Object height.
- Compression percentage.
- Permanent deformation.
- Mechanical work estimate.
- Fragment count.
- Active body count.

### Force–displacement graph

Record force and displacement throughout an experiment.

The graph should support:

- Live updates.
- Pause and resume.
- Peak force indication.
- Fracture event markers.
- Loading and unloading curves.
- Clearing previous measurements.

Record data at a controlled sampling frequency rather than on every rendered frame.

### Measurement accuracy

Use SI units wherever the simulation is calibrated accordingly.

Distinguish between:

- Direct solver measurements.
- Derived measurements.
- Approximate values.
- Unavailable measurements.

Mechanical work may be estimated by integrating force over displacement.

Do not label arbitrary solver coefficients as real-world forces or material properties without appropriate calibration.

### Data export

Support CSV export containing available measurements, including:

- Simulation time.
- Press displacement.
- Press velocity.
- Estimated applied force.
- Compression.
- Fracture events.

### Acceptance criteria

- Measurements update independently of rendering frequency.
- Recorded data corresponds to actual simulation state.
- Graph rendering does not interfere with physics performance.
- CSV export contains consistent timestamps and units.
- Approximate measurements are clearly identified.

## 13. Milestone 11 — Performance and numerical stability

Establish performance budgets for increasingly complex experiments.

### Benchmark scenarios

| Scenario | Contents |
|---|---|
| Baseline | Empty press |
| Elastic | Five rubber balls |
| Plastic | Five aluminium cans |
| Brittle | Three fractured bricks |
| Mixed | Rubber balls, cans and bricks |
| Stress | Maximum supported object and fragment count |

### Performance targets

Initial targets on a modern desktop browser:

| Metric | Target |
|---|---|
| Preferred rendering framerate | 60 FPS |
| Minimum acceptable rendering | 30 FPS |
| Physics timestep | Fixed, retain POC baseline |
| Simultaneous primary objects | At least 5 |
| Target active rigid fragments | At least 100 |
| Continuous simulation | 10 minutes |
| Reset cycles | 100 without unbounded resource growth |

Adjust these targets based on measured hardware and solver capabilities.

### Optimisation strategy

- Profile before optimising.
- Reuse geometry buffers and typed arrays.
- Share immutable object assets.
- Reduce unnecessary collider complexity.
- Cache pre-fractured geometry.
- Use instancing for suitable repeated rigid meshes.
- Avoid unnecessary React updates.
- Use sleeping rigid bodies where appropriate.
- Limit decorative particle counts.
- Cap simulation catch-up steps after long browser stalls.
- Introduce Web Workers or additional WASM modules only when profiling justifies them.

### Stability requirements

Prevent or detect:

- NaN and infinite physics values.
- Unbounded velocities.
- Excessive collision penetration.
- Uncontrolled energy generation.
- Exploding deformable meshes.
- Invalid object transformations.
- Resource leaks.
- Unbounded fragment creation.

When the simulation cannot safely continue, pause it and provide a clear diagnostic rather than silently corrupting the experiment.

## 14. User interface

Organise the application around the 3D viewport.

### Desktop layout

- Main 3D viewport.
- Collapsible object catalogue on the left.
- Press and simulation controls near the viewport.
- Selected object properties panel.
- Optional laboratory panel.
- Compact simulation status indicator.

### Design principles

- Keep the 3D scene as the primary focus.
- Avoid unnecessary dashboard-style cards.
- Use compact controls.
- Maintain a consistent industrial visual identity.
- Keep advanced physics settings hidden by default.
- Clearly differentiate simulation, placement and paused states.
- Avoid introducing navigation between multiple pages.

The application should feel like an interactive sandbox rather than an administrative interface.

## 15. Testing strategy

### Unit tests

Cover:

- Object definitions.
- Material configuration validation.
- Object registry.
- Object lifecycle.
- Selection state.
- Transformation validation.
- Press state transitions.
- Measurement calculations.
- Fracture threshold logic.
- Audio event generation.

### Physics integration tests

Cover:

- Elastic compression and recovery.
- Permanent plastic deformation.
- Brittle structural failure.
- Mass preservation during fracture.
- Multi-object collision handling.
- Stacked object compression.
- Mixed-material force transfer.
- Fragment interactions.
- Press force limiting.
- Repeated simulation reset.
- Numerical stability.

Use deterministic seeds, fixed timesteps and tolerance-based assertions where possible.

### Browser tests

Cover complete user workflows:

- Spawn an object.
- Select and reposition an object.
- Rotate an object.
- Duplicate an object.
- Construct a stack.
- Operate the press.
- Pause and resume.
- Remove an object.
- Reset an experiment.
- Export laboratory measurements.

### Manual visual validation

Compare simulated behaviour with real hydraulic press footage.

Evaluate:

- Buckling patterns.
- Elastic recovery.
- Fracture behaviour.
- Fragment movement.
- Material appearance.
- Collision penetration.
- Overall visual satisfaction.

## 16. Delivery phases

### Phase A — Core sandbox

Complete milestones 1–5.

Deliver:

- Stable existing simulation.
- Extensible object system.
- Brittle fracture.
- Rubber ball, aluminium can and brick.
- Multiple simultaneous objects.
- Interactive placement and stacking.

This phase represents the first playable sandbox release.

### Phase B — Content and experience

Complete milestones 6–9.

Deliver:

- Expanded object catalogue.
- Improved press controls.
- Improved rendering.
- Material-specific audio.
- Destruction effects.

This phase represents the first polished public MVP.

### Phase C — Instrumentation and hardening

Complete milestones 10–11.

Deliver:

- Laboratory mode.
- Live graphs.
- CSV export.
- Performance benchmarks.
- Improved simulation stability.

Performance and stability work should also take place throughout earlier phases rather than being exclusively postponed to Phase C.

## 17. Out of scope

The MVP will not include:

- Backend services.
- User accounts.
- Multiplayer.
- Online leaderboards.
- Campaign mode.
- Achievements.
- Currency or progression systems.
- Monetisation.
- Custom model uploads.
- Full fluid simulation.
- Scientifically validated finite element analysis.
- Mobile-specific controls.
- Video recording or replay.
- Photorealistic rendering.

These features should only be reconsidered after validating the core sandbox experience.

## 18. Definition of done

The MVP is complete when:

- Users can freely construct experiments involving multiple objects.
- At least six distinct crushable objects are available.
- Elastic, plastic, brittle and mechanical material behaviours are represented.
- Objects can be positioned, rotated, duplicated, stacked and removed.
- Destruction results from physical simulation.
- The press transfers forces through interacting objects.
- Material failure produces appropriate visual and audio feedback.
- Experiments can be paused, slowed down, reset and repeated.
- Laboratory measurements can be viewed and exported.
- Performance remains acceptable during representative experiments.
- The application runs entirely in a browser.
- The codebase supports additional objects without substantial changes to the core simulation architecture.

## 19. Implementation approach

Implement milestones incrementally.

Each milestone must:

1. Review the relevant existing implementation.
2. Preserve existing working functionality.
3. Introduce the smallest necessary architectural changes.
4. Implement the functionality.
5. Add appropriate automated tests.
6. Verify physical and visual behaviour.
7. Run regression tests.
8. Document significant technical decisions and known limitations.

Do not implement future milestones speculatively. Introduce abstractions when concrete requirements justify them.

The immediate priority is Phase A. Visual polish, catalogue expansion and laboratory instrumentation must not distract from establishing reliable multi-object physics and fracture behaviour.