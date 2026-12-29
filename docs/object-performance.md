# Object performance

**Start with the rubber Shiba.** It was the only single object below 90% speed. One Shiba ran at 48%, and four ran at 16%. The next problems depend on how people use the press. Four clay blocks ran at 41%. Four cardboard boxes and four rubber balls both ran at 51%, even at 60 FPS.

These are production Chromium measurements of commit `2de2e51` on 29 December 2026. The [preset results](scene-performance.md) cover mixed objects and stacks. This report isolates each of the 32 catalogue entries.

## Where to spend time

1. **Rubber Shiba.** The median tick took 10.5 ms, nearly twice the 6 ms budget for two ticks per frame. Nearly all of it was inside Rapier. The [collision surface](../src/objects/catalogueGeometry.ts) subdivides every triangle into four, producing 1,008 triangles. Keep fine contacts around feet and narrow features when testing a lighter body. Verify rebound, small sizes at full force and off-centre pointed strokes.
2. **Clay, cardboard and rubber balls.** All three run at full speed alone. With four copies, 99–100% of measured tick time was inside Rapier. Cardboard has a [second braced liner](../src/objects/catalogueSolids.ts). Test fewer braces separately from reducing the outer grid and verify that the box stays upright. Clay also spent 13.3 ms outside the solver at p95. Profile [layer deformation](../src/rendering/clayLayers.ts) alongside contact cost. Use Rainbow Sandwich as a second check because stacking changes the load.
3. **Magnets and disco balls.** Four cubes produced 864 loose magnets and four disco balls produced 807 pieces. Rapier took 81% and 93% of tick time respectively. First measure active bodies and contacts as the piles settle. For magnets, also time the [attraction pass](../src/objects/magneticBalls.ts) before changing it. The entire non-Rapier share is only 19%.
4. **PET bottles and toothpaste.** Both ran at full speed alone. Four copies dropped to 75–76%, with p95 ticks of 7.0–7.5 ms. Keep both the [three-bottle benchmark](scene-performance.md#crowded-sandbox-scenes) and the four-bottle browser case. They differ in size, layout, rendering and measurement interval as well as count.
5. **Crayons, lamps and toy cars.** Four of each spent 39.7, 25.5 and 16.1 ms respectively outside physics at p95. Start by timing [wax mesh creation](../src/rendering/crayonPieces.ts), [lamp updates](../src/rendering/lavaLamp.ts) and [car deformation](../src/rendering/toyCar.ts). For crates, low FPS with cheap ticks and a low callback p95 calls for a browser trace covering work between callbacks and the GPU.

## Experiments in a separate build

Each experiment changed one parameter or grid for its object. These were single browser trials to choose the next investigation. The game still uses the original settings.

| Case | Trial | Median tick | Speed | Outcome |
| --- | --- | ---: | ---: | --- |
| One Shiba | Lattice spacing 0.16 → 0.22 | 10.5 → 5.1 ms | 48 → 74% | Failed the [compression test](../tests/cataloguePhysics.test.ts). Height was 257 mm against a 234 mm maximum. |
| Four cardboard boxes | Panel grid 6 × 4 × 5 → 5 × 4 × 4 | 7.9 → 6.2 ms | 51 → 64% | Both cardboard tests passed. Check sharp heads and folds before reducing the grid again. |
| Four rubber balls | Icosahedron detail 5 → 4 | 7.3 → 6.3 ms | 51 → 53% | The focused ball tests passed, but the second tick still rarely fit. |

The Shiba result points to a useful next experiment. Sweep intermediate lattice spacings while holding the outer skin fixed, reject any that fail compression or recovery, then benchmark the survivors. The 0.22 trial stopped the ram at 243 mm instead of 185 mm. The unmodified Shiba repeated at 47% with a 10.6 ms median tick.

## Catalogue results

Paired values show **one / four**. Speed is the percentage of real time simulated. Frame rate is in FPS. All timings are in milliseconds. World is the four-copy share of total tick time inside Rapier's `world.step`, rounded to the nearest percent. Other is the p95 animation callback time outside the ticks. Worst is the longest complete animation callback, including physics. Rows are sorted by four-copy speed.

| Object | One | Four | FPS | Tick median | Tick p95 | World | Other | Worst |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Rubber Shiba | 48% | 16% | 53 / 19 | 10.5 / 28.1 | 13.8 / 30.2 | 100% | 7.0 / 25.6 | 21 / 57 |
| Rainbow clay | 100% | 41% | 60 / 48 | 2.0 / 6.9 | 2.2 / 7.3 | 100% | 4.1 / 13.3 | 9 / 25 |
| Cardboard box | 100% | 51% | 60 / 60 | 2.4 / 7.9 | 2.9 / 9.5 | 99% | 1.4 / 2.5 | 8 / 15 |
| Rubber ball | 100% | 51% | 60 / 60 | 2.8 / 7.3 | 3.1 / 7.5 | 100% | 2.4 / 5.0 | 8 / 19 |
| Magnetic cube | 100% | 54% | 59 / 60 | 1.9 / 7.1 | 2.4 / 9.0 | 81% | 0.9 / 1.0 | 44 / 46 |
| Disco ball | 100% | 57% | 60 / 57 | 2.7 / 8.7 | 4.3 / 18.6 | 93% | 1.5 / 2.6 | 11 / 25 |
| PET bottle | 100% | 75% | 60 / 60 | 1.9 / 3.7 | 3.3 / 7.5 | 99% | 3.0 / 6.1 | 9 / 18 |
| Toothpaste | 100% | 76% | 60 / 60 | 2.3 / 5.7 | 2.6 / 7.0 | 99% | 2.7 / 5.0 | 12 / 20 |
| Crayon bundle | 100% | 84% | 58 / 49 | 1.4 / 3.4 | 2.1 / 4.0 | 74% | 16.4 / 39.7 | 44 / 76 |
| Wooden crate | 95% | 85% | 55 / 49 | 0.8 / 2.3 | 1.2 / 3.0 | 72% | 6.7 / 2.1 | 19 / 39 |
| Light bulb | 99% | 88% | 58 / 53 | 0.6 / 1.6 | 1.3 / 2.8 | 62% | 3.4 / 4.3 | 21 / 40 |
| Lava lamp | 99% | 93% | 59 / 50 | 0.8 / 2.0 | 1.3 / 3.2 | 55% | 7.3 / 25.5 | 26 / 43 |
| Egg | 100% | 93% | 59 / 56 | 0.7 / 1.8 | 1.3 / 2.8 | 61% | 2.9 / 3.5 | 32 / 79 |
| Mug | 99% | 93% | 59 / 56 | 0.7 / 2.4 | 2.1 / 4.6 | 66% | 2.5 / 2.7 | 20 / 37 |
| Watermelon | 100% | 94% | 59 / 55 | 0.6 / 1.6 | 1.1 / 2.2 | 80% | 2.0 / 4.7 | 18 / 36 |
| Apple | 92% | 94% | 55 / 58 | 1.1 / 3.6 | 2.3 / 6.5 | 64% | 4.8 / 11.5 | 140 / 30 |
| Can | 100% | 95% | 60 / 54 | 1.9 / 2.9 | 3.0 / 5.2 | 99% | 4.9 / 11.6 | 11 / 23 |
| Alarm clock | 100% | 95% | 60 / 60 | 1.4 / 3.5 | 2.6 / 5.5 | 54% | 3.6 / 9.0 | 10 / 23 |
| Toy car | 100% | 97% | 60 / 52 | 0.7 / 1.6 | 1.9 / 4.3 | 49% | 5.3 / 16.1 | 16 / 37 |
| Glass bottle | 100% | 97% | 60 / 59 | 0.8 / 2.2 | 1.7 / 3.9 | 71% | 3.8 / 3.3 | 19 / 26 |
| Laptop | 99% | 98% | 59 / 59 | 0.3 / 0.3 | 2.1 / 3.6 | 79% | 4.5 / 4.0 | 36 / 41 |
| Brick | 100% | 98% | 60 / 60 | 1.7 / 3.9 | 2.5 / 5.5 | 86% | 3.5 / 4.9 | 13 / 15 |
| Nesting dolls | 100% | 99% | 60 / 58 | 0.6 / 1.9 | 1.6 / 4.3 | 92% | 1.8 / 2.3 | 18 / 24 |
| Tile | 94% | 99% | 55 / 58 | 0.8 / 2.3 | 1.9 / 3.7 | 63% | 4.2 / 9.0 | 104 / 35 |
| Ice cube | 90% | 99% | 53 / 60 | 0.8 / 2.3 | 1.3 / 3.1 | 81% | 3.0 / 3.9 | 237 / 17 |
| Piggy bank | 100% | 99% | 60 / 60 | 0.4 / 1.4 | 0.7 / 1.8 | 93% | 3.5 / 3.7 | 11 / 22 |
| Concrete block | 95% | 100% | 57 / 60 | 1.7 / 0.2 | 2.3 / 0.7 | 68% | 3.3 / 2.6 | 97 / 4 |
| Geode | 99% | 100% | 60 / 60 | 0.6 / 0.2 | 1.1 / 0.8 | 70% | 1.6 / 2.4 | 17 / 4 |
| Keyboard | 100% | 100% | 60 / 60 | 0.2 / 0.3 | 0.6 / 0.8 | 49% | 2.6 / 2.6 | 12 / 18 |
| Poker chip stack | 100% | 100% | 60 / 60 | 0.4 / 1.0 | 0.8 / 1.9 | 97% | 2.0 / 1.5 | 4 / 5 |
| Soap | 91% | 100% | 54 / 60 | 1.4 / 0.3 | 3.5 / 0.5 | 50% | 8.1 / 1.2 | 158 / 3 |
| Spring | 100% | 100% | 60 / 60 | 2.6 / 4.8 | 3.0 / 5.0 | 100% | 1.6 / 2.9 | 7 / 14 |

## Where the first pass can mislead

**Brief stalls varied between runs.** The worst single-object callback fell from 237 to 9 ms for ice, 158 to 44 ms for soap, 140 to 20 ms for the apple, 104 to 13 ms for tile and 97 to 11 ms for concrete. Capture a trace of first fracture before attributing these stalls to a particular function. By comparison, four wooden crates repeated at 49 FPS and 84–85% speed.

**Sharing force can prevent fracture.** Four full catalogue specimens of concrete, geode or soap stayed intact. Their 100% readings measure the press stalling. At 0.5× scale, all four in each group broke. Concrete produced 299 fragments and ran at 75–77%, geodes produced 128 at 96–97%, and soap produced 55 at 91%. Use `pnpm benchmark:scenes --objects --half-size concrete-4 geode-4 soap-4` to repeat these cases.

## Reproduction and limits

Run `pnpm benchmark:scenes --objects` for the whole catalogue or `pnpm benchmark:scenes --objects shiba-1 shiba-4` for selected cases. The [runner](../scripts/benchmark-scenes.mjs) prints JSON with timing, scale, end gap, fragment count and timeout for each case.

- Apple M2 Pro, Chromium 160 with Metal, High quality, 1440 × 840 at 2×. Each case uses a fresh page, a three-second wait and the flat plate at 0.6 m/s and 2,500 N.
- The main table is one pass per case. One specimen sits in the middle. Four share the load in a two-by-two grid, except keyboards and toothpaste tubes which fit in four rows. Each poker chip stack contains 11 chips.
- Catalogue scales are 0.75× except cans at 0.65× and keyboards at 1×. To fit four on the bed, laptops use 0.69×, piggy banks 0.70× and crayon bundles 0.63×. These comparisons include different deformation and fracture patterns.
- Measurements start at the replay contact marker and continue until the ram stops, including at least one simulated second for short objects, subject to a nine-second wall limit from pressing Lower. Four Shibas reached the limit after 112 contact ticks. The table excludes the return stroke, long-term settling and asset loading.
- Timings cover CPU callbacks. GPU work and other browser tasks can reduce FPS without appearing in the callback times. Use the worst frame as a reason to repeat a case before drawing conclusions.
