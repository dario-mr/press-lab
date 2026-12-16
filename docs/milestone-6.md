# Milestone 6 – Expanded catalogue

The catalogue now has seven crushable objects. The sponge, metal spring, plastic bottle, and ceramic tile use the same drag-to-place, selection, transformation, duplication, and removal controls as the original objects. Each catalogue entry starts at 75% of its reference size.

- **Sponge** uses the rubber ball's tetrahedral solver with a rounded rectangular skin, lower stiffness and Poisson ratio, and stronger damping. It loses more volume under compression and recovers gradually after unloading.
- **Metal spring** has a colliding steel coil held together by constraints along the wire and between turns. The between-turn constraints model axial compliance and resist sideways slip. The visible coil follows the solver particles. Spring deformation is elastic.
- **Plastic bottle** uses the can's shell solver with an open neck, tapered shoulders, and shallow ribs. The shell's imperfections seed irregular buckling. Its plastic strain settings allow part of the shape to recover while leaving permanent folds.
- **Ceramic tile** reuses the brick's seeded convex fracture system with thinner fragments, a lower force threshold, and a shorter sustained load requirement. The shards preserve total mass and inherit the parent's motion.

The press applies a shared minimum gap for the experiment, including clearance required by the spring and thin shells. Place a short object in a stack or test it on its own if the shared gap keeps the platen above it. This clearance protects upright standalone objects, and a heavy or off-centre stack can still tip or compress a lower object beyond its normal test range.

Directional wood splitting is deferred. It would require validating orientation-dependent failure and progressive grain fracture separately from the current cuboid fracture model.
