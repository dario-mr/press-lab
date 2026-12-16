# Milestone 4 – Multiple workpieces

Use **Build experiment** to add workpieces beside each other or stack one on an existing workpiece. Placement is available with the press fully open. If the bed has no room for an additional workpiece, **Add beside** places it on the floor in front of the press. **Remove** takes out an individual workpiece and any fragments it owns. **Clear** stops the press and empties the workspace. **Reset experiment** opens the press and starts a fresh, empty experiment. The workpiece selector at the top still starts the original single-workpiece tests.

A shared Rapier world owns every active workpiece and fragment. The experiment opens to a gap of 1.98 simulation units to fit a ball between two bricks. The can's minimum travel gap and crossing recovery remain active whenever a can is present. Placement uses conservative bounds for the current shapes. Contact is simulated by Rapier, so rounded or uneven stacks can shift or topple.

The original single-workpiece cycle and platen contact reporting are preserved. In a built experiment, each brittle workpiece receives the vertical normal impulses from contacts above it, including contacts with deformable bodies. This lets a brick beneath a ball fracture from force that passes through the ball. The force estimator excludes the supporting contacts below, which would otherwise count the transmitted load twice.

## Finer brick fracture

The brick now separates into 32 seeded convex pieces. Its travel stop is 0.025 simulation units, and the fragments have lower friction than intact clay so they can slide past one another under the platen. At the default 2,500 N setting, the minimum gap in the automatic cycle fell from 0.415 in Milestone 3 to 0.289. It reached 0.270 at 3,000 N. These are measured gaps under load. Debris and the configured force can limit travel before the mechanical stop.

## Verification

- The tests cover five active workpieces, removal during an active cycle, clear and reset, contact between matching balls and cans, a brick on a ball or can, a ball between two bricks, and brick fragments contacting a deformable body.
- The browser check built two stacks and a fifth workpiece, exercised removal during motion, and returned from 56 geometries to the empty scene's 51 on reset. It also checked the legacy controls and five consecutive 32-fragment brick cycles.

Run `pnpm benchmark --eight-balls` to reproduce the crowded rubber-ball scenario. On the Apple M2 Pro, the p95 CPU time for simulation updates during lowering fell from 33.7 ms to 10.1 ms per rendered frame after reducing the internal lattice from 627 to 336 cells, enabling sleep, and limiting catch-up work. Each physics tick still uses the fixed timestep. When the solver runs out of its frame budget, it drops overdue ticks and simulation time can advance more slowly than real time.
