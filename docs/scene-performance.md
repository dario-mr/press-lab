# Slow scenes

Rainbow Sandwich, The Weakest Link and Bottle Pyramid lose the most simulation time. Disco Inferno and Mint Condition also fall below 90% in the latest run. Prioritize time under load and check the [crowded sandbox scenes](#crowded-sandbox-scenes) before accepting a faster preset.

A scene runs at full speed when one physics tick takes about 6 ms or less. The game needs two ticks per frame at 60 fps, and [SimulationClock](../src/simulation/SimulationClock.ts) stops solving after 12 ms and drops the ticks it missed. Everything then moves slower instead of stuttering.

There is a cliff at 6 ms. Above it a second tick no longer fits, so the speed falls from 100% straight to about 50%. It stays there until a tick takes longer than a whole frame. A fix that ends just above 6 ms gains much less than one that ends just below.

For the cost of each object alone and in groups, see the [catalogue benchmark and optimization experiments](object-performance.md).

## Production browser results

On 29 December 2026, all 16 presets ran on the same Apple M2 Pro in Chromium 160. The baseline is `5691546`, before restoring lighter meshes for crowds and reinforcing enlarged bottles. Speed is simulated time divided by wall time from the first contact frame. Low is the slowest rolling half second. FPS shows baseline → revised. The remaining columns describe the revised build in milliseconds.

| Preset | Baseline speed | Revised speed | Low | FPS | Tick median | Tick p95 | Other work p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Rainbow Sandwich | 44% | 44% | 35% | 50 → 50 | 6.5 | 12.8 | 10.9 |
| The Weakest Link | 60% | 61% | 50% | 60 → 60 | 8.1 | 10.4 | 4.7 |
| Bottle Pyramid | 68% | 69% | 48% | 59 → 59 | 5.4 | 13.8 | 4.0 |
| Disco Inferno | 91% | 80% | 46% | 56 → 53 | 4.6 | 6.5 | 14.5 |
| Mint Condition | 83% | 85% | 84% | 60 → 58 | 5.1 | 6.4 | 5.7 |
| Accordion | 94% | 94% | 72% | 58 → 58 | 3.1 | 5.9 | 8.2 |
| Wax Factory | 97% | 97% | 93% | 52 → 51 | 2.6 | 3.3 | 36.2 |
| Double Trouble | 98% | 98% | 91% | 58 → 58 | 0.4 | 0.9 | 2.0 |
| Save the Egg | 100% | 98% | 85% | 60 → 59 | 0.3 | 0.8 | 1.7 |
| Safe Parking | 98% | 98% | 80% | 59 → 58 | 0.7 | 1.9 | 5.6 |
| Monday Morning | 100% | 99% | 95% | 59 → 57 | 2.2 | 3.9 | 5.4 |
| Glass vs Plastic | 99% | 99% | 97% | 60 → 59 | 2.3 | 4.5 | 3.1 |
| Precision Strike | 99% | 99% | 97% | 60 → 60 | 1.0 | 1.4 | 1.4 |
| Payday | 100% | 100% | 98% | 60 → 60 | 1.3 | 1.7 | 4.8 |
| Jawbreaker | 100% | 100% | 100% | 60 → 60 | 0.5 | 1.2 | 2.0 |
| Nested Destruction | 100% | 100% | 99% | 60 → 60 | 0.4 | 0.8 | 1.6 |

The Weakest Link reached the nine-second limit on both builds. Other work is the animation callback time outside the measured physics steps, including geometry updates and submission of drawing commands. It excludes asynchronous GPU work. One-off stalls can disappear from p95, as in Save the Egg, where the longest callback took 112 ms.

Fifteen presets stayed within two percentage points of the baseline. Disco Inferno had the largest spread. Its first result above did not repeat. Across three runs per build, baseline speeds were 91%, 79% and 86%, versus 80%, 87% and 87% after the change. The ram sometimes stalled higher on the debris. In a separate fixed-step comparison of all 16 setups, Rapier snapshots matched byte for byte every 120 ticks through tick 960.

The earlier optimization notes below use historical timings. The paired measurements above provide a direct comparison even when browser performance varies between sessions.

## What to fix

- [ ] **Clay: Rainbow Sandwich and The Weakest Link.** Improved, but still below full speed. Rapier makes about three contacts for each triangle of skin that touches something, so the skin now has 360 triangles instead of 752, over a coarser lattice. In the same test, Rainbow Sandwich went from 32% to 53% and The Weakest Link from 52% to 64%. Three blocks still need 6.4 ms before they are flat, just over the cliff. Already ruled out: colliding with the lattice instead of the skin (sinks into the bed), fewer `solverPasses` (the plate goes through the clay), a 0.5 lattice (the clay rears up around the cone) and a 6 × 3 × 4 skin (no faster in the game). Next idea: let SimulationClock use more of each frame. That trades frame rate for speed, and only helps while a tick takes between 6 and about 10 ms.
- [ ] **Bottle Pyramid.** Six bottles break into about 500 pieces. Rapier takes 71% and our own code the rest. Ideas: profile our share first, then try fewer shards per bottle when many break together.
- [ ] **Scenes that stay awake.** Bottle Pyramid was still simulating 8 seconds after the ram was raised. Accordion took 11.5 seconds to rest before the can was fixed, and takes 17 now, at a lower cost per tick. The Weakest Link took 7 seconds to rest. Until they rest they keep using the processor.
- [ ] **Short hitches.** Wax Factory has one 65 ms frame at the first break, nearly all of it JavaScript outside the solver. Safe Parking has one 133 ms frame, of which only 24 ms is JavaScript. The rest may be shader compilation.

## Earlier fixes

- [x] **Plastic bottle: Glass vs Plastic.** It went from 65% to 97% of full speed in the same test, and the crush from 2.9 to 1.9 seconds. The preset bottle uses 190 collision triangles instead of 522. [Its rings](../src/objects/catalogueGeometry.ts) alternate between wide and narrow, which decides where it folds. Fewer, heavier points made it four times harder to start crushing, so its springs are softer; it still peaks at about 1.6 times the old force. The glass still breaks first.
- [x] **Can: Accordion.** It went from 52% to 97% of full speed, and the crush from 5.2 to 2.8 seconds. Each can in Accordion uses 288 collision triangles instead of 520. A coarse can hinged over and slid out sideways. [Every other ring of the wall](../src/objects/canSurface.mjs) now leans in slightly, so it pleats in place. [ContactPolicy](../src/simulation/ContactPolicy.ts) also counts the can underneath, which the plate hasn't reached yet, and shortens the contact range from the first touch. Ruled out: fewer solver passes and extra substeps (barely faster), and a thicker skin (the rim touches itself at rest). Soft shells only collide at their vertices, so the coarser wall first let the pointed head through a can on its side. Softer bending and one more ring in the lid stopped that. The point still goes through the lid of an upright can, as it did before.
- [x] **Toothpaste: Mint Condition.** It went from 31% to 95% of full speed and from 38 to 60 fps. The collision mesh has 288 triangles instead of 544, which keeps four tubes just under 6 ms per tick. [Bending the detailed model](../src/rendering/workpieceModels.ts) took 16 ms per frame. Most of that was spent bending the rigid nozzle and then overwriting it, and on vector objects in the inner loop. Slower computers may still fall over the 6 ms cliff.
- [x] **Ram jitter.** After a release, clay kept kicking the held ram by about 1 mm, 20 times a second. The press never counted as stopped, so **Scenes** stayed disabled. [PressCycle](../src/simulation/PressCycle.ts) now locks a ram that vibrates in place, and frees it when the scene or the force changes.

## Crowded sandbox scenes

The single meshes in `5691546` sped up the presets but slowed down groups that previously used lighter meshes. Releasing four cans took 6.35 seconds for about 3.17 seconds of simulated time. With the new meshes it takes 3.25–3.27 seconds.

Run `pnpm benchmark --shells` on an idle machine after changing either object. These are solver speeds from two runs per version on an Apple M2 Pro, reversing the order on the second pass. The [Node benchmark](../scripts/benchmark.mjs) feeds 60 frames per second to the simulation and counts dropped ticks and frame overruns. It excludes rendering and measures lowering and raising separately. Compare each stroke with the original baseline as well as the previous build.

| Scene and stroke | Original (`1fb3337`) | Single meshes (`5691546`) | Revised meshes |
| --- | ---: | ---: | ---: |
| Four stacked cans, lower | 90% | 71–73% | 97% |
| Four stacked cans, raise | 95% | 50% | 97–98% |
| Three PET bottles, lower | 90–94% | 72% | 99–100% |
| Three PET bottles, raise | 100% | 97% | 100% |

At the start of a flat-head stroke with at least three cans or PET bottles over the bed, [PressSimulation](../src/simulation/PressSimulation.ts) switches intact, nearly stationary shells to 160 triangles per can and 152 per bottle. The can keeps the alternating wall rings that guide the folds. Once a shell yields it keeps its mesh through release, saving and replay. Neither Accordion nor Glass vs Plastic reaches this threshold.

## Pointed head on enlarged bottles

Above 1× scale the standard bottle now has 12 points per ring (228 triangles), up from 10 (190). At 1.5× the tip previously passed 70 mm through the sidewall at the centre and 215 mm through it 50 mm off centre. The [sidewall test](../tests/pressHeads.test.ts) measured zero in both cases after the change. A separate sweep passed the 40 mm limit at 13 positions from −300 to +300 mm in 50 mm steps at each of 1.25×, 1.5×, 1.75× and 2×.

For the two 1.5× cases, the median cost of a single simulation tick during contact went from 0.57–0.62 ms to 0.61–0.71 ms across two Node runs on the same M2 Pro. The slowest p95 was 0.97 ms. These timings exclude the test's ray cast. The 1.5× flat-plate calibration also changed. Peak force rose from 381 to 412 N and crush work from 733 to 822 J. The standard size and both presets kept their existing meshes.

## Measuring the browser presets again

Run `pnpm benchmark:scenes` to print one JSON result per preset. Pass preset IDs to narrow the run, for example `pnpm benchmark:scenes accordion glass-vs-plastic`. The [runner](../scripts/benchmark-scenes.mjs) adds timing probes to a temporary production build and opens the presets through the gallery.

- An Apple M2 Pro, headless Chromium with the GPU on, a 1440 × 840 window at 2× and High quality.
- A production build, one scene at a time with nothing else running. The development server adds freezes of up to half a second that players never see.
- A fresh page for each scene, a 3 second wait, then hold **Lower** until the bottom stop, less than 5 mm of net descent in half a simulated second, or nine seconds of wall time. Timing starts at the replay contact marker.

After changing an object's physics, run `pnpm calibrate` to see how its crush moved and `pnpm bake:presets` to rebuild the snapshots.
