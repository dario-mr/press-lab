# Slow scenes

Six of the 16 [scene presets](scene-presets.md) play in slow motion while they are crushed. Work through them from the top, one at a time. Update the table after each fix.

A scene runs at full speed when one physics tick takes about 6 ms or less. The game needs two ticks per frame at 60 fps, and [SimulationClock](../src/simulation/SimulationClock.ts) stops solving after 12 ms and drops the ticks it missed. Everything then moves slower instead of stuttering.

## Results

Measured on 29 December 2026 at commit `1fb3337`. Speed is the share of real time that was simulated, from first contact until the ram stopped.

| Status | Preset | Speed | Slowest half second | FPS | Tick, median | Tick, p95 | Other frame work, p95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| To do | Rainbow Sandwich | 30% | 16% | 36 | 14.1 ms | 39.5 ms | 10.2 ms |
| To do | Mint Condition | 33% | 29% | 37 | 10.7 ms | 12.2 ms | 17.8 ms |
| To do | Accordion | 42% | 27% | 41 | 9.8 ms | 16.6 ms | 13.7 ms |
| To do | The Weakest Link | 45% | 18% | 48 | 11.6 ms | 38.7 ms | 4.4 ms |
| To do | Glass vs Plastic | 60% | 39% | 56 | 7.4 ms | 16.0 ms | 5.3 ms |
| To do | Bottle Pyramid | 69% | 50% | 60 | 10.3 ms | 12.8 ms | 3.8 ms |
| Minor | Disco Inferno | 92% | 72% | 57 | 4.2 ms | 5.5 ms | 13.0 ms |
| Minor | Wax Factory | 98% | 95% | 53 | 2.7 ms | 3.0 ms | 23.5 ms |
| Minor | Safe Parking | 98% | 82% | 59 | 0.9 ms | 1.9 ms | 6.2 ms |

Save the Egg and Monday Morning ran at full speed in the same test. Payday, Jawbreaker, Double Trouble, Precision Strike and Nested Destruction did too, but were only checked on the development server.

## What to fix

The causes were measured. The ideas have not been tried.

- [ ] **Clay: Rainbow Sandwich and The Weakest Link.** Rapier takes 98–100% of the simulation time. Ticks get about three times slower as the clay is squeezed flat, so the end of the stroke is the worst part. Ideas: a coarser lattice for small blocks (`latticeSpacing`), fewer `solverPasses`, or two blocks instead of three.
- [ ] **Toothpaste: Mint Condition.** Rapier takes 99%, with four tubes in contact with the plate at once. This scene also has the most work outside physics of the six. Ideas: a compact collision mesh like the one cans and bottles have, and a profile of the tube and ribbon updates in [toothpaste.ts](../src/rendering/toothpaste.ts).
- [ ] **Cans and plastic bottles: Accordion and Glass vs Plastic.** Rapier takes 96–99%. Ticks are slowest once the walls have folded. Ideas: check whether these scenes use the compact shells, and profile self-contact and crossing recovery.
- [ ] **Bottle Pyramid.** Six bottles break into about 500 pieces. Rapier takes 71% and our own code the rest. Ideas: profile our share first, then try fewer shards per bottle when many break together.
- [ ] **Scenes that stay awake.** Accordion and Bottle Pyramid were still simulating 8 seconds after the ram was raised, and The Weakest Link took 7 seconds to rest. Until they rest they keep using the processor.
- [ ] **Short hitches.** Wax Factory has one 65 ms frame at the first break, nearly all of it JavaScript outside the solver. Safe Parking has one 133 ms frame, of which only 24 ms is JavaScript. The rest may be shader compilation.

## Fixed

- [x] **Ram jitter.** After a release, clay kept kicking the held ram by about 1 mm, 20 times a second. The press never counted as stopped, so **Scenes** stayed disabled. [PressCycle](../src/simulation/PressCycle.ts) now locks a ram that vibrates in place.

## Measuring again

Use the same method, or the numbers won't be comparable:

- An Apple M2 Pro, headless Chromium with the GPU on, a 1440 × 840 window at 2× and High quality.
- A production build, one scene at a time with nothing else running. The development server adds freezes of up to half a second that players never see.
- A fresh page for each scene, a 3 second wait, then hold **Lower** until the ram stops moving, for up to 9 seconds.

After changing an object's physics, run `pnpm calibrate` to see how its crush moved and `pnpm bake:presets` to rebuild the snapshots.
