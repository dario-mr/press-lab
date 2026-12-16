# Milestone 2 – Workpiece and material system

The ball, can and diagnostic block use immutable definitions and independent runtime instances. The catalogue supplies the workpiece names, geometry, mass, appearance, default pose, supported behaviours and press settings. Adding a definition that uses an existing physics representation requires no changes to the press loop.

| Workpiece | Physics representation | Behaviour |
| --- | --- | --- |
| Rubber sphere | Neo-Hookean tetrahedral volume | Elastic compression and recovery |
| Aluminium can | Spring shell with self-contact and crossing recovery | Elastic resistance and permanent plastic strain |
| Diagnostic block | Dynamic rigid cuboid | Rigid contact and force measurement |

Material profiles supply the parameters each representation uses. For example, the can's shell combines contact friction, bending stiffness and optional plasticity. The ball's volume uses Young's modulus, Poisson ratio and elastic damping. An instance owns its Rapier handles and CPU surface buffers. The viewport creates and disposes the Three.js resources that use those buffers. Rigid poses come from Rapier. A deformable reports its centre of mass and the orientation of its spawn frame.

Spawn creates an inactive instance, and activation enables it in Rapier. The instance synchronises its deformation from the solver and can report accumulated plastic strain on demand. Removal frees its body and owned colliders without modifying neighbouring instances. The press's Reset restores a settled world with fresh runtime handles. A reset of the same definition transfers ownership of the existing render buffers so the viewport can reuse its geometry.

The press UI still runs one workpiece per trial. Tests create and remove independent instances in the same Rapier world. Stacking, mixed-material contact validation and the in-app instance registry belong to Milestone 4. Brittle and mechanical behaviours can be declared in definitions. Fracture and fragment replacement belong to Milestone 3, and mechanical workpieces belong to Milestone 6.

## Verification

- The regression suite checks that the original compression, elastic recovery, plasticity, phase transitions, travel limits, force controls and reset behaviour are preserved. Instance tests cover shared immutable definitions, independent poses and surfaces, activation, removal and disposal.
- `pnpm spike` uses the same definitions and runtime as the app. It verifies the ball's elastic response, the can's permanent buckling and the contact benefit of shell self-collision.
- The headless WebGL check verified 100 replacements with 100 outgoing geometry and material disposals and a constant live geometry count of 52. Same-workpiece Reset reused the mesh. The Lower and Raise controls compressed and released the ball, and the can's automatic cycle retained 63.9% compression after pause, resume and release.
- On the Milestone 1 benchmark machine, the refactored simulation update p95 was 0.025 ms for the empty press, 5.776 ms for the ball and 5.121 ms for the can. These measurements exclude WebGL rendering.
