# Object performance

**Four default-size clay blocks now run close to real time.** The next crowded cases to tackle are cardboard and rubber balls, both at 51% speed in the original survey.

The [catalogue survey](#catalogue-results) covers all 32 entries at `2de2e51` on 29 December 2026. The [preset results](scene-performance.md) cover mixed objects and stacks.

## Rainbow clay follow-up

The baseline is `94f4f30`. Both builds used the same production Chromium setup as the catalogue survey. The default block is 0.75×. The half-size case stresses the solver with lighter blocks, and the presets check contact between layers. Tick and callback times are milliseconds.

| Scene | Speed | FPS | Median tick | Tick p95 | Other p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| One block | 100% → 100% | 60 → 60 | 1.9 → 1.5–1.7 | 2.1 → 1.8–1.9 | 4.2 → 2–2.1 |
| Four blocks | 40% → 99–100% | 47 → 60 | 7.1 → 4.6–4.7 | 7.5 → 4.9 | 13.5 → 4.6–4.8 |
| One half-size block | 100% → 100% | 60 → 60 | 3.5 → 2.9 | 4 → 3.4 | 4.2 → 1.8 |
| Four half-size blocks | 38% → 50% | 46 → 60 | 8 → 8.4 | 8.3 → 8.7 | 13.4 → 4.5 |
| Rainbow Sandwich | 44% → 68% | 50 → 60 | 6.5 → 5.1 | 13.2 → 9.6 | 10.6 → 3.7 |
| The Weakest Link | 59% → 62% | 60 → 60 | 8.2 → 7 | 10.9 → 8.4 | 4.6 → 2.4 |

Each row compares one baseline run with one revised run, except the default single and four-block rows, which include two revised runs. The four default blocks shared the load and stopped at a 483 mm gap, up from 455 mm. Rainbow Sandwich finished at 320 mm versus 317 mm. The Weakest Link hit the nine-second limit on both builds, so those numbers describe only part of its stroke.

**What changed.** The [collision grid](../src/objects/catalogueGeometry.ts) went from 8 × 3 × 6 to 8 × 2 × 4, reducing the surface from 360 to 224 triangles. Increasing lattice spacing from 0.46 to 0.55 cut the default block from 80 to 63 internal particles. Material properties and the physics clock are unchanged. A faster 6 × 2 × 4 trial with a much coarser lattice and softer material reached 100% speed with four blocks but let the point through by 33 mm at the end of the stroke. The limit in the existing test is 20 mm.

**Rendering.** The original six sheets, textures and interpolation remain intact. For indexed meshes with packed float positions and normals, [the renderer](../src/rendering/workpieceModels.ts) now accumulates area-weighted normals directly in the vertex buffer. A [comparison test](../tests/workpieceVisual.test.ts) checks every normal on a test mesh against Three.js after two different dents. Rubber balls and Shibas share this path. A browser check with four of each kept Shibas at full speed and rubber balls at 51%, both at 60 FPS.

**Behavior.** In [calibration](../tests/calibration.json), the standard flat stroke reached the same 219 mm gap and settled in 1.6 s on both builds. After release the clay retained 45.5% of its height, up from 44.3%. The layers still spread and keep a permanent dent through save and reload. The point now leaves a flatter block with less upward curling. The point and wedge stopped at 112 and 197 mm, up from 80 and 159 mm. The cylinder took longer to settle, 7.1 s versus 1.8 s. The [point regression test](../tests/pressHeads.test.ts) also checks an offset of 50 mm across and 40 mm along the bed throughout 500 ticks.

**Small blocks.** Below 0.55×, eight extra solver passes replace four. Six still let a 0.52× block sink 180 mm into the bed under sustained maximum load. With eight, peak bed overlap stayed below 10 mm in trials from 0.50× through 0.54× at 0.01 increments. The [automated tests](../tests/cataloguePhysics.test.ts) repeat the 0.50× and 0.52× cases at 3,000 N and 0.85 m/s. At half size the standard calibration now settles in 1.6 s instead of 6.9 s. The four-block median tick rose from 8.0 to 8.4 ms, but cheaper rendering raised the frame rate and simulation speed. The baseline timed out at a 192 mm gap. The revised run reached a 240 mm gap and finished. These strokes cover different loads and intervals.

Repeat with `pnpm benchmark:scenes --objects clay-1 clay-4`, add `--half-size` for the smaller blocks and use `pnpm benchmark:scenes rainbow-sandwich the-weakest-link` for the stacks.

## Rubber Shiba follow-up

The same production Chromium benchmark ran once at `15009a2` and twice with the changes below. Ranges include both repeats. The default scale is 0.75×. Timings are milliseconds.

| Copies | Build | Simulation speed | FPS | Median tick | Tick p95 | Other p95 |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | Original | 47% | 53 | 10.5 | 13.9 | 6.9 |
| 1 | Optimized | 100% | 60 | 1.3–1.5 | 2.0 | 3.4–3.6 |
| 4 | Original | 15% | 19 | 28.8 | 30.3 | 26.2 |
| 4 | Optimized | 100–101% | 58–60 | 3.5–3.6 | 4.0–4.2 | 8.9–9.0 |

The original four-copy run timed out after 108 contact ticks at a 626 mm gap. Both optimized runs reached the shared force limit at 564 mm after 142–144 ticks. The runs cover different portions of the stroke. A reported 101% reflects frame sampling. The slowest optimized four-copy callback took 25.1 ms, so individual frames can still miss 60 FPS.

**Physics.** The [collision surface](../src/objects/catalogueGeometry.ts) now has 356 triangles instead of 1,008. The extra samples follow the spine, shoulders and underside, keeping the paws flat. Increasing lattice spacing from 0.16 to 0.44 reduced the internal particle count from 429 to 57. The coarser body resisted compression more, so the Shiba’s Young’s modulus dropped from 14,000 to 3,700.

**Rendering.** The visible model and textures are unchanged. The [deformation fit](../src/rendering/workpieceModels.ts) smoothly reduces the influence of distant contacts to zero. A preliminary lighter body with the old fit reached full simulation speed but only 46 FPS with four copies. The final fit reproduced a rigid transform of all 6,537 source vertices to within 0.001 mm per axis. Side views at rest, mid-stroke, compressed, releasing and settled showed less tipping on release.

**Behavior.** The [calibration](../tests/calibration.json) changed in 17 Shiba cases. The standard 935 mm toy reached a 197 mm gap instead of 177 mm. Peak force over the first half fell from 735 to 635 N. It settled upright in 1.6 s instead of tipping and settling in 5.7 s. The biggest change for a weaker press was at 1,200 N, where the gap increased from 236 to 413 mm. At 600 N it decreased from 630 to 570 mm. The point and wedge did more work during the stroke, from 136 to 327 J and 132 to 542 J respectively.

The [physics tests](../tests/cataloguePhysics.test.ts) check compression below a quarter of resting height, shape recovery within 20 mm and small toys under maximum force. New [point tests](../tests/pressHeads.test.ts) check the center and two offsets for 500 ticks each. Measured maximum overlap along the tip axis was 17 mm at center, 5 mm at x = 80 mm and 19 mm at z = −200 mm. Other placements can produce different overlaps.

### Half-size stress test

The 0.5× toy needs extra solver passes under the full load. Run `pnpm benchmark:scenes --objects --half-size shiba-1 shiba-4` to repeat these cases.

| Copies | Build | Simulation speed | FPS | Median tick | Tick p95 | Other p95 |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | Original | 34% | 41 | 14.8 | 24.0 | 7.0 |
| 1 | Optimized | 100% | 60 | 1.9 | 2.5 | 3.3–3.8 |
| 4 | Original | 12% | 14 | 43.7 | 60.6 | 25.6 |
| 4 | Optimized | 86–87% | 50–51 | 5.1–5.2 | 5.5–5.7 | 9.3–9.5 |

The original four-copy case timed out after 67 contact ticks. The optimized runs finished after 154–155. Keeping ten extra passes on the new body yielded 62% simulation speed and 57 FPS in one trial. Six trade some frame rate for faster simulation. Four let a 0.52× toy fly off the bed on release.

With six extra passes, 36 centered trials at 3,000 N covered 0.50× through 0.74× in 0.01 increments at 0.85 m/s and 11 of those sizes at 0.6 m/s. After 840 lowering ticks and release, all recovered upright within 53 mm horizontally of the starting position. The worst overlap was 44 mm at the plate and 19 mm at the bed. The automated tests repeat the prolonged press and release at 0.50×, 0.52× and 0.65×.

## Where to spend time

1. **Cardboard and rubber balls.** Both run at full speed alone. With four copies, 99–100% of measured tick time was inside Rapier. Cardboard has a [second braced liner](../src/objects/catalogueSolids.ts). Test fewer braces separately from reducing the outer grid and verify that the box stays upright. For rubber balls, the lower-detail trial below barely changed speed. Check lattice cost and shape recovery together.
2. **Magnets and disco balls.** Four cubes produced 864 loose magnets and four disco balls produced 807 pieces. Rapier took 81% and 93% of tick time respectively. First measure active bodies and contacts as the piles settle. For magnets, also time the [attraction pass](../src/objects/magneticBalls.ts) before changing it. The entire non-Rapier share is only 19%.
3. **PET bottles and toothpaste.** Both ran at full speed alone. Four copies dropped to 75–76%, with p95 ticks of 7.0–7.5 ms. Keep both the [three-bottle benchmark](scene-performance.md#crowded-sandbox-scenes) and the four-bottle browser case. They differ in size, layout, rendering and measurement interval as well as count.
4. **Crayons, lamps and toy cars.** Four of each spent 39.7, 25.5 and 16.1 ms respectively outside physics at p95. Start by timing [wax mesh creation](../src/rendering/crayonPieces.ts), [lamp updates](../src/rendering/lavaLamp.ts) and [car deformation](../src/rendering/toyCar.ts). For crates, low FPS with cheap ticks and a low callback p95 calls for a browser trace covering work between callbacks and the GPU.

## Experiments in a separate build

Each experiment changed one parameter or grid for its object. These were single browser trials to choose the next investigation. These trials predate the Shiba follow-up.

| Case | Trial | Median tick | Speed | Outcome |
| --- | --- | ---: | ---: | --- |
| One Shiba | Lattice spacing 0.16 → 0.22 | 10.5 → 5.1 ms | 48 → 74% | Failed the [compression test](../tests/cataloguePhysics.test.ts). Height was 257 mm against a 234 mm maximum. |
| Four cardboard boxes | Panel grid 6 × 4 × 5 → 5 × 4 × 4 | 7.9 → 6.2 ms | 51 → 64% | Both cardboard tests passed. Check sharp heads and folds before reducing the grid again. |
| Four rubber balls | Icosahedron detail 5 → 4 | 7.3 → 6.3 ms | 51 → 53% | The focused ball tests passed, but the second tick still rarely fit. |

## Catalogue results

This table preserves the original measurements before the Shiba and clay changes. Paired values show **one / four**. Speed is the percentage of real time simulated. Frame rate is in FPS. All timings are in milliseconds. World is the four-copy share of total tick time inside Rapier's `world.step`, rounded to the nearest percent. Other is the p95 animation callback time outside the ticks. Worst is the longest complete animation callback, including physics. Rows are sorted by four-copy speed.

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
- Measurements start at the replay contact marker and continue until the ram stops, including at least one simulated second for short objects, subject to a nine-second wall limit from pressing Lower. In the original survey four Shibas reached the limit after 112 contact ticks. The table excludes the return stroke, long-term settling and asset loading.
- Timings cover CPU callbacks. GPU work and other browser tasks can reduce FPS without appearing in the callback times. Use the worst frame as a reason to repeat a case before drawing conclusions.
