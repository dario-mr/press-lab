# Milestone 3 – Brittle brick fracture

Select **Clay brick** and run the brick test, or use the manual Lower and Raise controls. The brick starts as a solid cuboid. Its fired-clay material fails after the vertical platen–brick contact force reaches 1,250 N for 0.15 consecutive seconds of simulation time. A drop below that threshold clears the accumulated time. The threshold is tuned to the sandbox press.

A fixed seed generates 12 convex Voronoi cells clipped to the original cuboid when the brick definition loads. Faces on the outer box use the brick finish. Faces on the Voronoi planes use a lighter fracture colour. The visible meshes and collision hulls are scaled to 94% about each cell's centre to leave clearance at the split.

At failure, Rapier replaces the original rigid body with one rigid body per cell. Each piece receives its volume share of the original mass, the original orientation and angular velocity, and the original linear velocity plus the velocity at the piece's offset from the old centre of mass. Gravity and subsequent contact drive all movement. The pieces collide with one another and the rig, stay in the scene after unloading, and are released on Reset or workpiece replacement.

The brick fails in a single event. Further compression can move the pieces but does not fracture them again. Mixed-workpiece stacking remains in Milestone 4.

## Verification

- The press integration test holds the brick intact at a 700 N force setting, then fractures it after the setting increases to 2,500 N. It verifies fragment contacts, further platen travel, persistence after raising and disposal on reset.
- The fracture tests verify deterministic geometry, convexity, volume, mass and momentum transfer, and a bounded energy change at the split. Four repeat cycles verify bounded motion and repeatable final poses.
- A headless WebGL check verified the original ball and can controls and five complete brick cycles. The renderer used 52 geometries with the intact brick and 63 with the 12 fragments, returning to 52 on reset.
- The test suites live in `tests/` and share the app’s package and TypeScript configuration. Run them with `pnpm test` from the root.
