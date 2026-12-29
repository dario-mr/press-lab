# Slow scenes

Three of the 16 [scene presets](scene-presets.md) play in slow motion while they are crushed. Work through them from the top, one at a time. Update the table after each fix.

A scene runs at full speed when one physics tick takes about 6 ms or less. The game needs two ticks per frame at 60 fps, and [SimulationClock](../src/simulation/SimulationClock.ts) stops solving after 12 ms and drops the ticks it missed. Everything then moves slower instead of stuttering.

There is a cliff at 6 ms. Above it a second tick no longer fits, so the speed falls from 100% straight to about 50%. It stays there until a tick takes longer than a whole frame. A fix that ends just above 6 ms gains much less than one that ends just below.

## Results

Measured on 29 December 2026 at commit `1fb3337`. The clay, toothpaste, can and bottle scenes were measured again after their fixes. Speed is the share of real time that was simulated, from first contact until the ram stopped.

| Status | Preset | Speed | Slowest half second | FPS | Tick, median | Tick, p95 | Other frame work, p95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| To do | Bottle Pyramid | 69% | 50% | 60 | 10.3 ms | 12.8 ms | 3.8 ms |
| Improved | Rainbow Sandwich | 53% | 40% | 57 | 6.4 ms | 11.8 ms | – |
| Improved | The Weakest Link | 64% | 50% | 60 | 8.0 ms | 9.9 ms | – |
| Fixed | Glass vs Plastic | 97% | 82% | 58 | 2.3 ms | 4.3 ms | 4.6 ms |
| Fixed | Accordion | 97% | 85% | 60 | 3.2 ms | 6.3 ms | 8.2 ms |
| Fixed | Mint Condition | 95% | 90% | 60 | 5.4 ms | 6.3 ms | 9.0 ms |
| Minor | Disco Inferno | 92% | 72% | 57 | 4.2 ms | 5.5 ms | 13.0 ms |
| Minor | Wax Factory | 98% | 95% | 53 | 2.7 ms | 3.0 ms | 23.5 ms |
| Minor | Safe Parking | 98% | 82% | 59 | 0.9 ms | 1.9 ms | 6.2 ms |

Save the Egg and Monday Morning ran at full speed in the same test. Payday, Jawbreaker, Double Trouble, Precision Strike and Nested Destruction did too, but were only checked on the development server.

## What to fix

The causes were measured. The ideas have not been tried.

- [ ] **Clay: Rainbow Sandwich and The Weakest Link.** Improved, but still below full speed. Rapier makes about three contacts for each triangle of skin that touches something, so the skin now has 360 triangles instead of 752, over a coarser lattice. In the same test, Rainbow Sandwich went from 32% to 53% and The Weakest Link from 52% to 64%. Three blocks still need 6.4 ms before they are flat, just over the cliff. Already ruled out: colliding with the lattice instead of the skin (sinks into the bed), fewer `solverPasses` (the plate goes through the clay), a 0.5 lattice (the clay rears up around the cone) and a 6 × 3 × 4 skin (no faster in the game). Next idea: let SimulationClock use more of each frame. That trades frame rate for speed, and only helps while a tick takes between 6 and about 10 ms.
- [ ] **Bottle Pyramid.** Six bottles break into about 500 pieces. Rapier takes 71% and our own code the rest. Ideas: profile our share first, then try fewer shards per bottle when many break together.
- [ ] **Scenes that stay awake.** Bottle Pyramid was still simulating 8 seconds after the ram was raised. Accordion took 11.5 seconds to rest before the can was fixed, and takes 17 now, at a lower cost per tick. The Weakest Link took 7 seconds to rest. Until they rest they keep using the processor.
- [ ] **Short hitches.** Wax Factory has one 65 ms frame at the first break, nearly all of it JavaScript outside the solver. Safe Parking has one 133 ms frame, of which only 24 ms is JavaScript. The rest may be shader compilation.

## Fixed

- [x] **Plastic bottle: Glass vs Plastic.** It went from 65% to 97% of full speed in the same test, and the crush from 2.9 to 1.9 seconds. The bottle has 190 triangles instead of 522 in every scene, so its separate mesh for crowds is gone. [Its rings](../src/objects/catalogueGeometry.ts) alternate between wide and narrow, which decides where it folds. Fewer, heavier points made it four times harder to start crushing, so its springs are softer; it still peaks at about 1.6 times the old force. The glass still breaks first. Three or more plastic bottles together cost about a quarter more per tick than before, because they no longer switch to a 152-triangle mesh. No preset has that many.
- [x] **Can: Accordion.** It went from 52% to 97% of full speed, and the crush from 5.2 to 2.8 seconds. The can has 288 triangles instead of 520 in every scene, so its separate mesh for crowds is gone. A coarse can hinged over and slid out sideways. [Every other ring of the wall](../src/objects/canSurface.mjs) now leans in slightly, so it pleats in place. [ContactPolicy](../src/simulation/ContactPolicy.ts) also counts the can underneath, which the plate hasn't reached yet, and shortens the contact range from the first touch. Ruled out: fewer solver passes and extra substeps (barely faster), and a thicker skin (the rim touches itself at rest). Soft shells only collide at their vertices, so the coarser wall first let the pointed head through a can on its side. Softer bending and one more ring in the lid stopped that. The point still goes through the lid of an upright can, as it did before.
- [x] **Toothpaste: Mint Condition.** It went from 31% to 95% of full speed and from 38 to 60 fps. The collision mesh has 288 triangles instead of 544, which keeps four tubes just under 6 ms per tick. [Bending the detailed model](../src/rendering/workpieceModels.ts) took 16 ms per frame. Most of that was spent bending the rigid nozzle and then overwriting it, and on vector objects in the inner loop. Slower computers may still fall over the 6 ms cliff.
- [x] **Ram jitter.** After a release, clay kept kicking the held ram by about 1 mm, 20 times a second. The press never counted as stopped, so **Scenes** stayed disabled. [PressCycle](../src/simulation/PressCycle.ts) now locks a ram that vibrates in place, and frees it when the scene or the force changes.

## Measuring again

Use the same method, or the numbers won't be comparable:

- An Apple M2 Pro, headless Chromium with the GPU on, a 1440 × 840 window at 2× and High quality.
- A production build, one scene at a time with nothing else running. The development server adds freezes of up to half a second that players never see.
- A fresh page for each scene, a 3 second wait, then hold **Lower** until the ram stops moving, for up to 9 seconds.

After changing an object's physics, run `pnpm calibrate` to see how its crush moved and `pnpm bake:presets` to rebuild the snapshots.
