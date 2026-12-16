# Hydraulic Press Sandbox — POC Implementation Plan

## 1. Objective

Build a browser-based 3D hydraulic press simulator featuring real-time, physically driven object deformation.

The POC must demonstrate:

- Interactive control of a hydraulic press.
- Collision-driven object deformation.
- Elastic and permanent plastic deformation.
- Stable and visually convincing physics.
- Acceptable performance in a desktop browser.
- An extensible foundation for additional crushable objects.

Deformation must emerge from the physics simulation rather than predefined animations or manually interpolated meshes.

## 2. Technology stack

| Technology | Purpose |
|---|---|
| TypeScript | Primary language |
| React | Application UI |
| Vite | Build and development tooling |
| Three.js | 3D rendering |
| React Three Fiber | React integration with Three.js |
| Drei | Camera controls and rendering utilities |
| Rapier 3D WASM | Physics simulation |
| Zustand | Application state management |
| Vitest | Unit and simulation tests |
| pnpm | Dependency management |

The application must be entirely client-side, with no backend or external runtime services.

Use procedurally generated geometry for all initial 3D models. No external assets or Blender models are required.

## 3. Application layout

Create a single-page application containing:

- A large interactive 3D viewport.
- An object selection panel.
- Hydraulic press controls.
- Simulation statistics.
- A collapsible physics debugging panel.

Use a minimal industrial aesthetic, with metallic surfaces, neutral backgrounds and realistic lighting.

## 4. Architecture

Separate simulation logic from rendering and application state.

```text
src/
├── components/
│   ├── scene/
│   │   ├── Workshop.tsx
│   │   ├── HydraulicPress.tsx
│   │   └── CrushableObject.tsx
│   └── ui/
│       ├── PressControls.tsx
│       ├── ObjectSelector.tsx
│       └── SimulationStats.tsx
├── simulation/
│   ├── PhysicsWorld.ts
│   ├── SimulationLoop.ts
│   ├── PressController.ts
│   └── SoftBody.ts
├── objects/
│   ├── ObjectDefinition.ts
│   ├── RubberBall.ts
│   ├── AluminiumCan.ts
│   └── ObjectRegistry.ts
├── rendering/
│   └── DeformableMesh.ts
├── store/
│   └── simulationStore.ts
└── App.tsx
```

### Architectural principles

- Physics simulation must be independent of React.
- Three.js meshes must reflect physics state, not determine it.
- React state must not contain per-frame vertex positions.
- Use typed arrays and mutable buffers for high-frequency simulation data.
- Use composition rather than complex inheritance hierarchies.
- Integrate Rapier directly to retain control over advanced soft-body APIs.
- Keep dependencies and abstractions minimal.

## 5. Implementation milestones

### Milestone 0 — Physics feasibility spike

**Completed.** The standalone `pnpm spike` checks Rapier 0.21.0 at 120 Hz and builds Three.js geometry from the simulated meshes. The sphere compressed from 0.889 m to 0.578 m and recovered to 0.887 m. The can retained 0.384 m of its 1.049 m settled height after unloading. With self-contact and crossing recovery enabled at the 0.36 m stroke limit, the loaded and unloaded samples had zero detected wall crossings.

Before implementing the application, validate the physics engine in a minimal standalone scene.

Tasks:

- Initialise Rapier WASM.
- Confirm that the installed JavaScript package exposes the documented soft-body APIs.
- Create a static ground plane.
- Create a deformable sphere.
- Create a moving rigid plate above the sphere.
- Verify collision-driven deformation.
- Verify access to simulated particle or mesh positions.
- Verify permanent deformation support.
- Investigate soft-body self-collision.

**Acceptance criteria:**

- A deformable sphere can be compressed between two rigid surfaces.
- Simulated geometry can be rendered using Three.js.
- The simulation remains numerically stable.
- The required soft-body functionality is available through the JavaScript bindings.

Do not proceed with the full application until this milestone succeeds.

### Milestone 1 — 3D environment

**Completed.** The procedural workshop renders the floor, press frame, hydraulic cylinder, moving piston and upper plate, and fixed lower plate. The desktop browser check confirmed metallic materials, ambient and directional lighting, shadows, and a perspective camera with damped orbit, pan and zoom. At 1440 × 900 in Brave on an Apple M2 Pro, the production build averaged 60.0 FPS over 180 frames with physics idle. The 95th-percentile frame interval was 16.7 ms.

Create a simple workshop environment containing:

- Floor.
- Hydraulic press frame.
- Hydraulic cylinder.
- Movable piston.
- Upper compression plate.
- Fixed lower compression plate.

Rendering requirements:

- Physically based materials.
- Metallic press surfaces.
- Ambient and directional lighting.
- Shadows.
- Perspective camera.
- Orbit, pan and zoom controls.

The press must be constructed using procedural geometry.

**Acceptance criteria:**

- The scene renders correctly in a desktop browser.
- Camera movement is smooth.
- The press is visually recognisable.
- Rendering reaches approximately 60 FPS without active simulation.

### Milestone 2 — Hydraulic press mechanics

**Completed.** The 120 Hz integration tests and a Brave desktop run passed. The rendered piston advanced smoothly across 29 consecutive frame intervals and averaged 0.85 m/s at the highest speed setting. Empty-bed travel stayed within the 0.08 m and 1.40 m limits, with clearance above the base. The rigid block stopped the plate and the measured load matched the configured force at 200 N and 3,000 N. Lower, Raise, Stop, Reset, and both sliders were verified.

Implement the press using a fixed base and a vertically constrained moving rigid body.

The upper plate must be controlled by a motor or equivalent physics constraint.

Supported operations:

- Lower.
- Raise.
- Stop.
- Reset.
- Adjust movement speed.
- Adjust maximum applied force.

Press movement must respect:

- Maximum and minimum travel limits.
- Configurable maximum force.
- Resistance from objects.
- Collision constraints.

The press must not simply teleport through objects or continue moving regardless of resistance.

**Acceptance criteria:**

- The piston moves smoothly.
- The plate cannot pass through the base.
- Rigid objects resist compression.
- Press movement stalls when its configured force limit is reached.

### Milestone 3 — Elastic deformation: rubber ball

**Completed.** The same sphere completed five consecutive compression and release cycles at 120 Hz, including two at the maximum travel speed and force. It widened by 9.3–11.3% under load and recovered at least 99.86% of its initial height. No simulated surface vertices crossed either plate during the sampled cycles. The loaded sphere also showed no visible penetration in Brave.

Implement a deformable solid sphere using a volumetric soft-body lattice.

Material properties:

- Mass.
- Elastic stiffness.
- Volume preservation.
- Damping.
- Friction.
- Restitution where supported.

Expected behaviour:

- The ball compresses vertically.
- Its sides expand horizontally.
- It reacts to gravity and contact forces.
- It can move or slip under pressure.
- It approximately recovers its original shape after the press is raised.

Update the Three.js mesh directly from the simulated geometry and recalculate surface normals as necessary.

**Acceptance criteria:**

- Deformation is generated by physical interactions.
- The object does not visibly penetrate the plates.
- The ball recovers at least 95% of its initial height after unloading and settling.
- Repeated compression cycles remain stable.

### Milestone 4 — Plastic deformation: aluminium can

**Completed.** The can visibly buckled in Brave and stayed crushed after the platen cleared it. Five 120 Hz trials varied speed, force or initial position and orientation. Settled height dropped from 1.049 m to 0.368–0.398 m after release. Rapier recorded permanent edge strain in every run, and all simulated vertices stayed finite. The largest sampled count was 12 crossing triangle pairs during deformation. Every unloaded sample at the end of a trial had zero crossings.

Implement an empty aluminium can as a thin-walled cylindrical soft body.

Use a shell-like lattice with appropriate stretching and bending resistance instead of treating the can as a solid cylinder.

Material properties:

- Stretch stiffness.
- Bending stiffness.
- Plastic yield threshold.
- Plastic deformation rate.
- Maximum permanent deformation.
- Friction.
- Damping.

Introduce small geometric imperfections to allow realistic asymmetric buckling.

Expected behaviour:

- The can initially resists compression.
- Its walls buckle under increasing load.
- Folds and creases emerge during compression.
- The can remains crushed when the press is raised.
- Different initial positions can produce different deformation patterns.

Investigate self-collision to prevent the can walls from passing through one another.

**Acceptance criteria:**

- The can visibly buckles rather than uniformly shrinking.
- Permanent deformation persists after unloading.
- The simulation produces no NaN values, uncontrolled movement or explosive numerical instability.
- Severe wall intersection is avoided.
- Crushing behaviour is driven by the solver rather than predefined animation.

Tearing and fragmentation are explicitly excluded from this milestone.

### Milestone 5 — User interface

**Completed.** Desktop and mobile checks in Brave covered the workpiece selector, press controls, pause/resume during manual and automated operation, and 1×/½×/¼× playback. Integration tests confirmed 120, 60 and 30 steps per wall-clock second while keeping the fixed timestep. The telemetry reports compression relative to the workpiece height before the first downstroke and the average solver time per executed step. Reset and workpiece switching restore a fresh trial while preserving the selected speed and force settings.

Implement the following controls:

**Object selection**

- Rubber ball.
- Aluminium can.

**Press controls**

- Press down.
- Raise.
- Stop.
- Reset.
- Maximum force slider.
- Movement speed slider.

**Simulation controls**

- Pause/resume.
- Normal speed.
- Half speed.
- Quarter speed.

**Statistics**

- FPS.
- Physics step duration.
- Plate position.
- Object height.
- Compression percentage.
- Estimated applied force, if available from the physics solver.

Resetting or switching objects must restore the simulation to a clean initial state.

### Milestone 6 — Physics tuning and performance

**Completed.** Retested in Brave on an Apple M2 Pro at 1440 × 900 with one substep and four solver iterations. Active rendering averaged 60.0 FPS for the sphere and 59.9 FPS for the can. Sustained physics ran at 120 Hz, and simulated render rates of 30, 60 and 120 FPS each produced 120 fixed ticks per second. Solver time averaged 5.5 ms per active frame for the sphere and 3.4 ms for the can. The 95th percentiles were 7.3 ms and 6.9 ms, with occasional frames above 8 ms.

The browser completed 45 compression and release cycles over more than five minutes of active physics without non-finite or out-of-bounds vertices, uncaught browser errors or WebGL context loss. After 100 operations split between Reset and workpiece switching, live WebGL resource counts returned to baseline and the JavaScript heap after garbage collection was within 0.1 MB of baseline. Changing substeps and solver iterations through the UI applied the expected timestep and preserved both settings across reset. All 12 tests, the physics spike and the production build passed.

The lattice comparison covered sphere voxel sizes of 0.18, 0.22 and 0.28 and can meshes with 16, 20 and 24 segments. The current 0.22 sphere lattice recovered 99.9% of its settled height. The current 20-segment can had zero detected wall crossings in the sampled loaded and unloaded states.

Use a fixed physics timestep, initially targeting 120 Hz, with configurable substeps and solver iterations.

Rendering must operate independently of physics stepping.

Optimisations:

- Reuse typed arrays and geometry buffers.
- Avoid per-frame object allocations where practical.
- Limit unnecessary mesh updates.
- Avoid React re-renders during simulation steps.
- Experiment with different soft-body lattice resolutions.
- Dispose of physics and rendering resources during reset.

Initial performance targets:

| Metric | Target |
|---|---|
| Rendering | 60 FPS |
| Minimum acceptable rendering | 30 FPS |
| Physics step rate | 120 Hz |
| Physics processing per rendered frame | Under 8 ms |
| Continuous simulation | 5 minutes without instability |
| Reset operations | 100 without unbounded resource growth |

These targets should be adjusted according to benchmark results.

Do not introduce Web Workers, WebGPU or custom WASM modules unless profiling demonstrates a need.

## 6. Physics object abstraction

Represent each selectable object through a common definition.

```typescript
interface ObjectDefinition {
  id: string;
  name: string;
  mass: number;
  material: MaterialDefinition;
  geometry: GeometryDefinition;
}

interface MaterialDefinition {
  type: 'elastic' | 'plastic';
  stiffness: number;
  damping: number;
  friction: number;
  plasticYield?: number;
  plasticCreep?: number;
  plasticMax?: number;
}
```

The abstraction must accommodate both volumetric bodies and thin-walled shells.

Material definitions describe simulation parameters rather than guaranteeing direct compatibility with a specific physics engine API.

Additional material properties should be introduced only when required by implemented objects.

## 7. Testing strategy

### Unit tests

- Press movement limits.
- Press state transitions.
- Compression percentage calculation.
- Object registry.
- Simulation reset.
- Material configuration validation.

### Physics integration tests

Run simulations independently of the React application.

- Rubber ball compression and recovery.
- Aluminium can permanent deformation.
- Press force limiting.
- Collision penetration.
- Repeated compression cycles.
- Numerical stability.
- Resource cleanup.

Use fixed simulation steps and tolerance-based assertions rather than exact vertex position comparisons.

### Manual visual validation

- Observe deformation from multiple camera angles.
- Compare behaviour against real hydraulic press footage.
- Test slow-motion compression.
- Test different press speeds.
- Test repeated crushing.
- Test different initial object orientations.

## 8. Out of scope

The initial POC will not include:

- Fluid simulation.
- Glass or brittle material fragmentation.
- Metal tearing.
- Multiple simultaneously crushable objects.
- Object stacking.
- Custom object uploads.
- Sound effects.
- Multiplayer.
- Accounts or persistence.
- Backend services.
- Mobile optimisation.
- Photorealistic assets.
- Scientifically validated material modelling.

## 9. Definition of done

The POC is considered successful when:

- The application runs entirely in a browser.
- Users can select either a rubber ball or an aluminium can.
- Users can interactively operate the hydraulic press.
- The rubber ball exhibits reversible deformation.
- The aluminium can exhibits irreversible deformation and visible buckling.
- Both behaviours originate from physical simulation.
- Performance is acceptable on a typical desktop computer.
- Additional objects can be introduced without modifying the core simulation loop.

## 10. Technical fallback strategy

If Rapier cannot adequately simulate thin-walled metallic objects:

1. Investigate alternative soft-body solvers and their JavaScript/WASM bindings.
2. Prototype an XPBD-based shell solver with stretching, bending, plasticity and contact constraints.
3. Retain Rapier for conventional rigid-body simulation where useful.
4. Consider Rust/WASM or WebGPU acceleration only if the custom solver becomes a performance bottleneck.

Do not replace physics-driven deformation with scripted crushing animations merely to satisfy the POC.

If realistic aluminium buckling cannot be achieved, document the limitation and consider the result a partially successful physics experiment rather than a completed POC.