# Object performance

Run `pnpm benchmark:scenes --objects` to refresh the catalogue. See [performance checks](adding-objects.md#performance-checks) for individual cases and [scene performance](scene-performance.md) for mixed stacks.

## Reference runs

Production Chromium on an M2 Pro, High quality. These follow-up measurements use 0.75× and a separate half-size stress test. Many objects have since moved to other catalogue sizes, so a new run without `--half-size` isn't comparable. Tick times are medians in milliseconds. Speed is simulated time divided by wall time.

| Object | One tick, 1 copy | One tick, 4 copies | Speed, 4 copies | Speed, 4 at 0.5× |
| --- | ---: | ---: | ---: | ---: |
| Shiba | 1.3–1.5 | 3.5–3.6 | 100% | 86–87% |
| Rainbow clay | 1.5–1.7 | 4.6–4.7 | 99–100% | 94% |
| Cardboard box | 1.2–1.4 | 4.1–4.2 | 100% | 100% |
| Rubber ball | 1.7–2.0 | 4.3 | 96–100% | 54% |
| PET bottle | 1.8 | 3.1 | 99% | 100% |
| Toothpaste tube | 2.3 | 3.7 | 98–99% | 98% |

With the [lighter lattice for clay groups](scene-performance.md#clay-stacks), four half-size blocks went from 50% to 94% speed. Median tick time fell from 8.4 to 5.0 ms and p95 was 5.3 ms. Repeat with `pnpm benchmark:scenes --objects --half-size clay-4`.

Sharp tools still use the full lattice on intact blocks. Extending the [offset point test](../tests/pressHeads.test.ts) from 0.75× to 0.5×, 0.55× and 0.6× exposed penetration beyond 40 mm at all three smaller sizes with the original lattice. Check those sizes before reducing solver passes.

Half-size balls still exceed the 6 ms tick budget in groups. With eight stacked half-size balls, loaded frame p95 fell from 25.2 to 14.7 ms, but initial settling p95 rose from 9.7 to 11.7 ms. Recheck both phases with `pnpm benchmark --eight-balls`.

## Fracture rendering

Run `pnpm benchmark:scenes --objects crayons-4 lavalamp-4 toycar-4`. Four crayon bundles fit at 0.63×. The lamps and cars use 0.75×. The benchmark’s `other` column measures time in the frame callback outside simulation ticks, excluding asynchronous GPU work. All four copies took damage in every run.

| Four copies | Outside ticks, p95 (ms) | Simulation speed | Worst callback (ms) |
| --- | ---: | ---: | ---: |
| Crayon bundles | 39.0 → 18.6 | 85% → 96% | 72.9 → 44.0 |
| Lava lamps | 24.2 → 12.0–15.1 | 73% → 74–96% | 43.7 → 41.1–42.3 |
| Toy cars | 14.6 → 9.8–11.0 | 97% → 99% | 36.5 → 32.5–33.0 |

Crayon cuts reuse decoded print colours, triangle bounds and the connections between wax rings. Four bundles still exceed a 16.7 ms frame at fracture. For lamps and cars, the main cost was bending the metal and turning the vertex normals. The renderer now prepares the lamp’s crease pattern once and updates shading directly from the changed triangles.

The simulated liquid came later. It keeps one lamp at 58–59 fps and 98–99% speed, but the frame where it bursts takes 31–40 ms instead of 26. Four lamps bursting together run at 90–92% speed instead of 96–97%, at 51–53 fps, with a worst frame of 56–59 ms instead of 44. While the puddle spreads, levelling it takes about 0.6 ms of a tick. The warm-up bursts one small lamp out of sight, because the first burst would otherwise add about 10 ms.

Lamp timings varied most. The four lamps produced 140–141 pieces after the change and 145 before, with a final gap of 60–61 mm. Repeat the run and check the slowest half-second before drawing conclusions about simulation speed.

## PET bottles and toothpaste

Run `pnpm benchmark:scenes --objects bottle-1 bottle-4 toothpaste-1 toothpaste-4` and repeat with `--half-size`. With four copies at 0.75×, compact bottle shells went from 152 to 114 collision triangles each. Speed rose from 76% to 99% and p95 tick time fell from 7.1 to 5.1 ms. Compact tubes use 192 triangles each, down from 288. Speed rose from 79% to 98–99% and p95 fell from 6.8 to 4.0 ms. Every group reached an 80 mm gap and all four objects took damage.

In the [shell benchmark](scene-performance.md#crowded-sandbox-scenes), three bottles maintained full speed. Frame p95 fell from 11.1 to 8.4 ms on the downstroke and from 7.4 to 5.7 ms on release. Median release time per frame rose from 3.3 to 3.7 ms.

## Paint tubes

Run `pnpm benchmark:scenes --objects paint-1 paint-4` and repeat with `--half-size`. One copy is a set of three tubes, so it uses the compact shells at once.

| Sets | Median tick (ms) | p95 tick (ms) | Speed | Speed at 0.5× |
| --- | ---: | ---: | ---: | ---: |
| One, three tubes | 5.2 | 5.5 | 99% | 92% |
| Four, twelve tubes at 0.51× | 20.3 | 21.5 | 26% | 26% |

Without the compact shells, one set ran at 54% speed with a p95 of 9.8 ms. Moving the paint on the bed takes about 0.6 ms of a tick for one set. When the flat plate lifts, picking up the film adds about 0.2 ms to one tick, and drawing it adds about 3 ms to one frame. Four sets stay far over the budget, mostly in Rapier.

## Magnetic cubes and disco balls

Run `pnpm benchmark:scenes --objects magnets-1 magnets-4 disco-1 disco-4` and repeat with `--half-size`. With four copies at 0.75×, the shorter prediction distance reduced speculative contacts. The magnet sweep also skips distant strips of the bed while preserving pair order.

| Four copies | Median tick (ms) | p95 tick (ms) | Speed | Speed at 0.5× |
| --- | ---: | ---: | ---: | ---: |
| Magnetic cubes | 6.8 → 5.1–5.2 | 8.5 → 7.4 | 57% → 76% | 52% → 56% |
| Disco balls | 8.0 → 5.5–5.7 | 16.3 → 12.5–12.7 | 60% → 70% | 47% → 56% |

Single copies ran at 99% speed for magnets and 100% for disco balls. All four objects fractured in each group run. The final gap stayed within 1 mm of baseline. At 0.75× the cubes produced 864 balls in both runs. The disco balls produced 784 pieces, down from 807 because the last band can stay attached.

In a separate four-copy run, 100 ticks after the group first reached 100 fragments, solver contacts fell from 3,433 to 2,646 for magnets and from 12,527 to 7,310 for disco balls. Contacts carrying a positive impulse changed from 1,845 to 1,901 and from 4,799 to 4,524 respectively.

The plate rose 150 ticks after the group reached 100 fragments. All disco fragments slept within two simulated seconds of release. Previously 738 were still awake when the simulation stopped after 4.5 seconds. Most magnets stayed awake in both runs. The debris monitor stopped requesting frames after 7.3 seconds, down from 10 seconds. Half-size groups of both objects still exceed the 6 ms median tick budget.
