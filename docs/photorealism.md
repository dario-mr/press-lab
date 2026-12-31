# Photorealism roadmap

**Current priority — material response.** Keep the tenth pass as the lighting baseline. The next improvements should make the tool's path, the material's failure and the damage left after release easier to read during play. See [next passes](#next-passes) and the [review of all 33 catalogue entries](material-realism.md).

Use the same object, tick, camera, viewport and graphics quality to compare changes. Judge the home view, a close-up and replay. A prettier still can hide flicker, poor contact or an unreadable crush.

## First pass

- [x] **Contact and ambient occlusion**. On High, twelve depth samples around each pixel attenuated indirect light on the bed and workpieces, until the tenth pass replaced them. The bed mirror reinforces contact on Medium and High. The existing shadow map and plate shading still handle overhead occlusion. Inspect the rim of the can and gaps in rubble. Screen-space shading cannot see hidden surfaces or correct collider gaps.
- [x] **Camera and exposure**. Double-click an intact object to lower the sightline while keeping the chosen side. Press 0 to return home. [The workshop renderer](../src/rendering/workshopRenderer.ts) adjusts exposure with orbit distance and softens distant wall texture detail with a mip bias. This approximates background defocus. Geometry edges, the floor and foreground retain their sharpness.
- [x] **Lighting and reflections**. [hallReflections.ts](../src/rendering/hallReflections.ts) captures the actual hall and its emissive fixtures into one HDR environment for steel, glass and other workpieces. The walls still use the baked image. Local panels approximate nearby press parts. The planar bed reflection follows the moving load separately.
- [x] **Steel and press surfaces**. [pressModel.ts](../src/rendering/pressModel.ts) adds fine grinding lines, broader wear and roughness variation to steel in local coordinates. The finest pattern fades as the camera moves away. Check for shimmer during orbit and sliding marks on moving parts.

## Second pass

- [x] **Progressive destruction**. Brick and concrete need sustained load for a second break under a blunt head. A sharp edge can still cut immediately. Small chunks shed off-centre chips. The last apple and watermelon pieces compact under load in four increments, with a matching collision hull, preserved mass and damping. See [fracture geometry](../src/objects/contactFracture.ts) and [fragment loading](../src/objects/WorkpieceInstance.ts).
- [x] **Persistent surface contamination**. Loaded fragments of apple, watermelon, brick, concrete, glass, tile and mug leave deposits on the bed and flat platen at solver contact points. Wet pulp and dry powder use different roughness and edges. A later wet or dry fragment can pick up the other material and carry it through a split. The stain follows one child. Tiny grains, seeds and droplets share the existing 1,000-mark history. See [transfer rules](../src/simulation/contactPrints.ts) and [surface rendering](../src/rendering/contactPrints.ts).
- [x] **Persistence checks**. Crush a melon, delete the solids, then press a brick without cleaning. Inspect both plates, tumbling fragments and the bed after removal. Clean and undo. [Regression tests](../tests/contactPrints.test.ts) exercise transfer, replay, mass and scene restore. Scene format 14 stores the new fragment state and uses the revised fracture tree. Older local saves are incompatible. The five bundled snapshots were regenerated.

## Third pass

- [x] **Workshop detailing**. [The hall generator](../scripts/preview/workshop.py) adds service benches, tool chests, task lights, compressed air lines, supply stacks, replacement locker doors and turning marks. Drawer pulls and other small details share the wall texture. Scuffed aisle lines use the existing concrete grain.
- [x] **Atmosphere**. [The hall shaders](../src/rendering/hallModel.ts) soften distant wall contrast and project light from one high window bay across the concrete. A single batch of 400 dust points uses the same window opening and simulation clock. Check the home view, both diagonals and paused replay. The daylight is a floor projection, so objects crossing the patch do not cast new shadows.

### Service bench reference and inspection

The revised bench takes its steel base, laminated top, side pedestal and clip-on bins from [TAFF Tool JB4720](https://www.taff-tool.ch/de/produkt/werkbank-mit-schubladenblock-und-lochwand-2000-mm). The left end vise and groups of tools follow the [SanJi FZ-1007A](https://www.directindustry.com/prod/chengdu-sanji-technology-co-ltd/product-223097-2339749.html). The geometry is built locally.

Inspect the wrench openings, vise handle and drawer gaps from the front and at an angle. The perforations and hanging tools share the panel texture. The bins and vise project far enough to need their own geometry. Check both benches in the game after baking, since the Blender preview includes the full tool geometry.

## Fourth pass

- [x] **Motion and weight**. [The press controller](../src/simulation/PressController.ts) uses a fixed power budget equal to the default force times the default speed. The pump follows [HAWE’s power limiting principle](https://www.hawe.com/fluid-lexicon/detail/power-limiting/). A filtered load drives the flow limit. Free travel and the default 0.6 speed at 2,500 N remain available. Try 0.85 on brick to see the loaded ram slow as the brick breaks.
- [x] **Elastic response**. The frame and the hoses use separate damped springs at 120 Hz. The gauge follows the simulation clock. [Frame deformation](../src/rendering/pressModel.ts) moves the crown, dial and hose loops while leaving the collision frame and bed fixed. Compare the first few frames of release on rubber. The material solver still controls the ball's rebound.
- [x] **Fragment motion**. [Glass and glazed ceramic](../src/objects/fracturePhysics.ts) get a bounded tumble from the offset between a projecting corner and the release direction. A fragment carrying wet pulp loses 40% of its friction coefficient. That change follows the stained child on a split. Clean restores dry friction. This approximates a wet patch over the fragment's whole collider.
- [ ] **Motion calibration**. Compare pump response, hose displacement and rebound against measured reference footage. The current gains and deflections are artistic estimates.

## Fifth pass

- [x] **Workshop acoustics**. Use one quiet, filtered reflection per channel at 13 and 21 ms. Skip feedback so each impact stays distinct. Excite the steel bed with the strongest nearby impact or fracture per frame, scaled by mass. The room paths and resonances are estimates.
- [x] **Machine and material sounds**. Vary pump pitch and hydraulic noise with travel, direction and load. Vent on loaded reversal. Bring in a creak as cracks grow, then friction as pieces slide. Check one fast candidate per physics tick and use slip at the bed contact so rolling stays quiet.
- [x] **Slow playback**. Scale pitch by the cube root of simulation speed in live playback and film capture. Keep room decay in real time.

## Sixth pass

- [x] **PET bottle**. Clearer transmission preserves plate and contact shading. A fine mold seam follows the wall. Strong folds roughen and whiten as the plastic buckles. The molded feet extend one collision particle radius below the cage so the bottle meets the bed at rest. The rigid cap is unchanged.
- [x] **Aluminum can**. Folds slightly dull the enamel. Only isolated flecks at the sharpest bends reveal reflective aluminum. A single crush leaves most of the print intact. The pattern stays fixed to the printed surface and leaves the rolled rims and lid alone. See [shell finishes](../src/rendering/shellFinish.ts).
- [x] **Persistent folds**. Both finishes use the maximum bend recorded at each hinge. [Surface binding](../src/rendering/workpieceModels.ts) blends the wear with the same weights as the moving skin. [Replay tests](../tests/multipleWorkpieces.test.ts) check that compact bottles keep their damage through release and replay. The thresholds are visual estimates. The solver still treats the walls as continuous shells.

## Seventh pass

- [x] **Fine cracks under load**. On the brick and mug, [hairlines](../src/rendering/cracks.ts) follow the edges of the actual first break. Splits parallel to the compression axis advance first. Cross cuts appear later and stay thinner. The timing approximates propagation along existing branches and does not change the fracture pattern.
- [x] **Clay brick**. [Crushed clay](../src/rendering/clay.ts) lightens the shallow shoulders of fresh breaks, following the texture of the pores. Look at the pile after release. The exposed core stays darker.
- [x] **Wooden crate**. Fine [end checks](../src/rendering/crate.ts) extend along the grain as the load builds. The checks follow the original board texture and can end away from the final break. Short tapered fibers stay attached to snapped ends. They share the batch for exposed wood and have no extra colliders.
- [x] **Ceramic mug**. [Broken stoneware](../src/rendering/workpieceFinish.ts) shows fine pores and a thin, uneven glaze along the wall. A few dark flakes share the original 21-chip burst. The [visible shards](../src/rendering/catalogueModels.ts) retain 98.5% of their dimensions while the solver keeps 94%. This narrows the initial gaps around the print. Close-packed shards can overlap slightly.

## Eighth pass

- [x] **Area lighting**. On High, a 3.6 × 1.8 m [rectangular light](../src/scene/Workshop.tsx) shares the cool fill with a weaker directional light. The broad highlight is easiest to see on the shoulder of the aluminum can. The key light still casts the shadows.
- [x] **Local reflections**. The [flat platen](../src/rendering/bedMirror.ts) picks up a soft image of the load on its underside. High renders this 256 × 256 reflection only when the camera can see underneath and a load is present. At every quality level, [glossy materials](../src/rendering/plateShade.ts) approximate nearby steel by tracing a reflected ray to the bed or flat platen. Surface roughness softens the boundaries.
- [x] **Depth-aware background defocus**. High caches the [hall and its depth](../src/rendering/hallFocus.ts) until the view, projection or viewport changes. The blur radius grows with distance behind the orbit target and tops out at 0.45% of the viewport height. The live floor softens its distant markings separately. The press, load and flying debris stay sharp. Medium and Low retain the earlier texture filtering.

## Ninth pass

- [x] **Watermelon**. On [torn faces](../src/rendering/workpieceFinish.ts), juice softens the fine relief in hollows. A little indirect red light approximates scattering in the pulp, fading out at the rind and seeds. A thin wet margin follows [contact prints](../src/rendering/contactPrints.ts). [Settling drops](../src/rendering/fractureParticles.ts) spread a little wider with less color in the film. The same shading applies to saved stains. The solver, particle count and stored deposits are unchanged.

## Tenth pass

- [x] **Ambient occlusion and bounced light**. On High, [ambientLight.ts](../src/rendering/ambientLight.ts) measures how much of the hall each point of the press, load and nearby floor can see. It searches a depth image at half the drawn width and height for the horizon within half a metre (GTAO, Jimenez et al. 2016). Surfaces that block the hall's light add their own color instead, read from a small lit image of the same frame. Both change indirect light only, so highlights and cast shadows stay as they were. Where the bed mirror or plate shading already darkens a point, the darker value counts. This replaces the contact shading from the first pass. Clear glass and PET neither block nor bounce light. Opaque caps and lamp fittings still participate. If none of the four nearby depth samples matches a surface, it retains its original lighting.
- [x] **Cheaper glass**. The scene behind transparent objects is drawn at half the width and height. Refraction and the background defocus hide the difference.

## Next passes

Work through these one object at a time. Verify each change before applying it to another material. The [catalogue review](material-realism.md) gives the reasons, test scenes and lower-priority candidates.

- [x] **Tool contact and permanent damage.** The point leaves a lasting fold in the carton and the cylinder dents rainbow clay without rocking the block. See [measurements and remaining limits](material-realism.md#first-pass-results).
- [x] **Watermelon transfer.** The wedge picks up pulp at the split and carries it up on release. Tests cover grazing cuts, misses, tool changes, clean, undo, replay and restore.
- [x] **Apple and masonry deposits.** Fragments sliding against the wedge leave pale apple pulp, terracotta brick dust or grey concrete powder. A miss leaves clean steel.
- [x] **Paint pickup.** The flat plate lifts a film of mixed paint and returns some colour on later wet contact. The pool and film conserve each pigment through separation.
- [ ] **Recovery and displacement.** Match exposed keyboard switches to the dent left by the tool. Contrast rubber springing back with clay keeping an imprint. Check small and offset hits before adding transient surface marks. Give the egg white a visible path around large obstacles before considering more expensive liquid interactions.
- [ ] **Fracture and sound.** Fix cases where a break, a sound and the visible damage disagree. Give a fragment a collider only when it changes support, motion or a later stroke. Keep fine debris cosmetic.

## Deferred lighting and optics

Resume live rendering work for a reproducible problem such as shimmer during replay, missing contact or an unreadable transparent edge. Show the problem in motion and compare frame cost at the same tick and quality. Keep dynamic probes, filmed HDR reference, bloom and impact vibration deferred. Evaluate temporal antialiasing only if visible instability warrants it.

Reserve full-scene lens blur, motion blur, supersampling, accumulated shadows, higher reflection resolution and larger particle budgets for a future offline capture mode. Use deterministic replay to accumulate subframes. Keep ordinary gameplay and the default camera unchanged.

## Verification

Run `node scripts/capture.mjs --as before can bottle brick crate mug glass melon`, then repeat with `--as after --against before can bottle brick crate mug glass melon`. Inspect rest, contact, failure, full compression, release and settling. For rendering changes, check that the recorded ticks agree. For physics changes, compare matching stages and record timing differences. Capture double-click framing separately.

Run `node scripts/benchmark-scenes.mjs --objects can-1 bottle-1 brick-1 crate-1 mug-1 glass-1 melon-1` twice per revision on the same machine, without other GPU workloads. Compare contact FPS, simulation speed, p95 non-physics callback time and worst frames. The callback excludes asynchronous GPU work, and a capped frame rate cannot show GPU headroom.

Run `pnpm benchmark:render --against <commit>` without other GPU workloads to measure drawing time. It draws the can, brick, glass bottle and bottle pyramid at rest, first failure, full compression and settling in a 3440 × 1300 window at device scale 1. The commit and working tree take turns for two rounds. Different ticks invalidate a comparison. Treat a change no larger than the difference between rounds as noise.

Pass object or preset IDs for other loads, or omit `--against` to time only the working tree. Use `--quality medium` or `--quality low` to change the default High setting. `--json` records the browser, GPU, viewport, drawing buffer and timing table. For example, `node scripts/benchmark-render.mjs --against HEAD --json brick glass > timings.json` compares local edits with the current commit.

Run `pnpm test:browser tests/lighting.browser.ts` to check the ambient shader with a mixed opaque and clear mesh and a receiver outside the depth tolerance.

## First pass measurements

Baseline `e70cda4` and first pass on Apple M2 Pro, Chromium 160 with Metal, High quality, 1440 × 840 CSS viewport at device scale 2. Results apply to this machine.

An additional local render test held the can still and repeated the drawing part of the frame callback, including the mirror. Both revisions used the same home and close-up poses. The close-up used camera (1.5, 1.05, 4.9) and target (0, 0.42, 0). The drawing buffer was 1669 × 1135. Each batch rendered ten frames and read back one pixel to wait for GPU completion. Discard the first two batches and take the median of the next eleven. This measures render throughput including submission and synchronization, without physics or display refresh pacing.

| View | Before | After | Change per frame |
| --- | ---: | ---: | ---: |
| Home | 3.03 ms | 3.12 ms | +0.09 ms (+3.0%) |
| Fixed close-up | 2.73 ms | 2.88 ms | +0.15 ms (+5.5%) |

The production browser benchmark measured the contact phase twice per object per revision. Values below average the two runs. Callback time is the average of each run's p95 after subtracting simulation ticks. Small differences can reflect run-to-run noise.

| Object | FPS before → after | Simulation speed before → after | Non-physics callback before → after |
| --- | ---: | ---: | ---: |
| Can | 60 → 60 | 100% → 100% | 4.80 → 5.05 ms |
| Brick | 60 → 60 | 100% → 100% | 2.90 → 2.80 ms |
| Glass bottle | 60 → 60 | 99.5% → 99.5% | 1.85 → 1.80 ms |
| Watermelon | 59 → 59 | 99.5% → 99% | 2.05 → 2.25 ms |

All runs completed. The slowest half-second of the watermelon crush reached 95% of real time in the second updated run, compared with 97% in both baseline runs. Check heavier piles and mobile GPUs before extending the depth pass to lower quality settings.

## Second pass measurements

Compared with `0f1732f` on the same M2 Pro, Chromium 160 with Metal, High quality, 1440 × 840 CSS viewport at device scale 2. Add `brick-4` to the production command above to exercise a dense pile. Both runs completed for each case. Values average the two runs, with the original on the left. Simulation speed measures how much simulated time passes per second of wall time. Individual samples can slightly exceed 100% because the solver advances in fixed ticks.

| Load | FPS | Simulation speed | p95 physics tick | Rigid fragments at end of contact measurement |
| --- | ---: | ---: | ---: | ---: |
| Can | 60 → 60 | 100.5% → 100% | 2.95 → 2.95 ms | 0 → 0 |
| Brick | 60 → 60 | 100% → 100% | 2.45 → 2.40 ms | 83 → 86 |
| Four bricks | 60 → 60 | 96.5% → 98% | 5.65 → 5.20 ms | 293 → 304 |
| Glass bottle | 60 → 60 | 99.5% → 99.5% | 1.55 → 1.80 ms | 46 → 46 |
| Watermelon | 59.5 → 59 | 99.5% → 98.5% | 1.10 → 1.55 ms | 33 → 28 |

The melon produces fewer bodies as the final pieces flatten. The slowest half-second of the four-brick case averaged 93% of real time after tuning, up from 87.5% in the baseline. A trial with finer rigid chips reached only 50% in its slowest half-second. Keep the smallest grains visual. Changes in pile geometry alter the workload, and two runs cannot establish a general speedup.

Using the same ten-draw readback method as the first pass, the camera stayed at the fixed close-up pose. The settled load and the residue-only view were measured separately. These numbers include the cost of the scene underneath the marks. Each version had its own pile and residue pattern.

| Rendered view | Before | After | Change |
| --- | ---: | ---: | ---: |
| Settled watermelon | 3.98 ms | 4.28 ms | +0.30 ms |
| Bed after removing watermelon | 2.93 ms | 2.97 ms | +0.04 ms |
| Settled brick | 6.09 ms | 5.39 ms | −0.70 ms |
| Bed after removing brick | 2.73 ms | 2.75 ms | +0.02 ms |

The deterministic captures used the same starting states. The brick reached the settled frame at tick 1263 instead of 855 and the melon at tick 763 instead of 1204. Different physical durations affect how long the renderer stays active even when the displayed frame rate holds.

## Third pass measurements

Measured before the service bench revision against `d5dfa79`, including its closer home camera, on Apple M2 Pro, Chromium 160 with Metal, High quality, 1440 × 840 CSS viewport at device scale 2. The hall model and two changed textures grew by 291,076 bytes combined. The wall atlas remains 4096 × 4096. The export used Blender 5.3.1 with `SAMPLES=96`.

The still-can test used the first pass method at 1669 × 1135. We ran before then after and repeated in reverse order. Each number is the median across 22 timed batches of ten draws. The corner view places the camera at (7, 2.4, 6.5) looking at (0, 1.2, 0). Differences below a tenth of a millisecond are small relative to the spread of these batches.

| View | Before | After | Change per frame |
| --- | ---: | ---: | ---: |
| Home | 3.46 ms | 3.58 ms | +0.12 ms (+3.5%) |
| Corner | 3.12 ms | 3.20 ms | +0.08 ms (+2.6%) |
| Close-up | 2.96 ms | 2.92 ms | −0.04 ms (−1.2%) |

Production contact benchmark, two runs per version in the same order. The columns average each run's FPS, simulation speed relative to real time, p95 callback cost excluding physics and longest full frame callback.

| Load | FPS | Speed | Non-physics p95 | Longest callback |
| --- | ---: | ---: | ---: | ---: |
| Can | 60 → 60 | 100% → 100% | 5.45 → 5.35 ms | 12.65 → 11.80 ms |
| Brick | 60 → 60 | 100% → 100% | 2.35 → 2.75 ms | 9.80 → 10.95 ms |
| Four bricks | 60 → 60 | 99% → 98.5% | 4.10 → 4.60 ms | 15.90 → 13.25 ms |
| Glass | 57.5 → 60 | 96% → 99.5% | 1.50 → 2.85 ms | 13.90 → 12.70 ms |
| Watermelon | 59 → 59 | 98% → 98% | 2.20 → 1.75 ms | 19.95 → 19.70 ms |

Glass ran at 55 and 60 FPS before, then 60 twice. Its p95 callback cost rose in both runs. Two runs give limited evidence for a change in average FPS. The watermelon baseline covered 214 and 157 contact ticks compared with 214 in both updated runs, so the workloads also varied.

## Fourth pass measurements

Compared against `ad2c7be` with the revised workbenches on Apple M2 Pro, Chromium 160 with Metal, High quality, 1440 × 840 CSS viewport at device scale 2. The still-can test uses the same camera poses and 1669 × 1135 buffer as the third pass. Each value is the median across 22 GPU-synchronized ten-draw batches from two runs, with the order reversed on the second run.

| View | Before | After | Change per frame |
| --- | ---: | ---: | ---: |
| Home | 3.445 ms | 3.510 ms | +0.065 ms (+1.9%) |
| Corner | 2.975 ms | 3.040 ms | +0.065 ms (+2.2%) |
| Close-up | 2.895 ms | 2.945 ms | +0.050 ms (+1.7%) |

Run-to-run variation exceeded these differences. For example, the home medians were 3.48 and 3.44 ms before and 3.71 and 3.44 ms after. The production contact tests below average two runs per version. Speed is simulation time relative to real time. The last two columns measure browser callback time, excluding physics for p95 and including it for the longest callback.

| Load | FPS | Speed | Non-physics p95 | Longest callback |
| --- | ---: | ---: | ---: | ---: |
| Can | 60 → 60 | 100% → 100% | 5.05 → 5.40 ms | 11.40 → 12.20 ms |
| Brick | 60 → 60 | 99.5% → 100% | 2.80 → 2.75 ms | 12.20 → 10.25 ms |
| Four bricks | 60 → 60 | 98% → 99% | 5.25 → 5.55 ms | 12.85 → 13.45 ms |
| Glass | 60 → 60 | 100% → 100% | 1.60 → 2.50 ms | 13.00 → 12.95 ms |
| Watermelon | 59 → 58 | 99% → 99% | 1.80 → 2.15 ms | 19.85 → 20.15 ms |
| Brick at 0.85 | 60 → 60 | 100% → 100% | 2.80 → 2.65 ms | 11.05 → 10.30 ms |

The last row repeats the single-brick benchmark with the encoded press speed set to 0.85. It reached 89 fragments in both versions. Contact ran for 172 → 176 ticks (1.43 → 1.47 seconds) while simulation speed held at real time. In the fixed-tick films at tick 280 the gap was 0.155 → 0.183. Both films command the return stroke at tick 348. At default speed the rubber ball followed the same gap curve, while glass shards tumbled into different positions. The baseline gauge used display time, so its response in a frame-stepped film depends on capture speed.

## Fifth pass measurements (initial room mix)

Compared against the sound engine unchanged between `503e587` and `c217b00`. The listening pairs use the same camera, sample selection, master level and commands. Each stereo clip runs for seven seconds at 48 kHz, with the simulation stepping at 120 Hz and the sound engine updating at 60 Hz. Press gaps and event kinds matched frame by frame across all four pairs. No samples clipped. The largest RMS change was +0.7 dB on the spring.

| Offline render | Before | After |
| --- | ---: | ---: |
| Brick | 133.3 ms | 149.7 ms |
| Glass | 73.9 ms | 102.7 ms |
| Spring | 75.3 ms | 77.8 ms |
| Can | 54.4 ms | 89.0 ms |
| All runs, median | 75.15 ms | 97.45 ms |

Each scene ran once to warm up and five times for timing in Chromium. The table measures wall time for a pre-scheduled Web Audio graph. The additional 22.30 ms (+29.7%) is spread over seven seconds of sound. Offline timing cannot predict live CPU use directly. Median setup took 4.70 → 5.80 ms and scheduling all 420 updates took 2.50 → 3.05 ms. A convolution prototype took 178.4 ms to render, so the first mix used four damped feedback delays.

Live crushes used `c217b00` as the baseline for both graphics and physics. The table averages two production runs per load on Apple M2 Pro, Chromium 160 with Metal, High quality, 1440 × 840 CSS viewport at device scale 2. Speed is simulation time as a percentage of wall time. Callback timings exclude audio processing on the separate audio thread.

| Load | FPS | Speed | Non-physics p95 | Longest callback |
| --- | ---: | ---: | ---: | ---: |
| Can | 60 → 60 | 100% → 100% | 5.00 → 5.00 ms | 11.15 → 11.40 ms |
| Brick | 60 → 60 | 100% → 100% | 2.95 → 2.90 ms | 11.05 → 10.70 ms |
| Four bricks | 60 → 60 | 98% → 98.5% | 4.90 → 4.80 ms | 13.05 → 13.00 ms |
| Glass | 60 → 60 | 99% → 100% | 1.65 → 1.55 ms | 12.85 → 12.90 ms |
| Watermelon | 58.5 → 58 | 97.5% → 97.5% | 2.20 → 1.95 ms | 19.55 → 19.85 ms |

As a control, the rendering-only test repeated the previous pass's 1669 × 1135 views without updating audio. Medians over 22 batches of ten draws were 3.655 → 3.770 ms at home, 3.215 → 3.020 ms at the corner and 3.170 → 3.105 ms up close. These fluctuations give a sense of measurement noise. Two live runs per load are too few to attribute the half-frame change on watermelon to audio.

### Shorter workshop reflections

The original 57–159 ms delays and roughly one-second decay made impacts sound too distant. Removed feedback, shortened the paths to 13 and 21 ms and lowered the send from 0.145 to 0.055. The dry path and steel resonance are unchanged. Repeating the offline test gave 98.00 ms versus 97.45 ms for the initial mix across 20 renders per version. The live results above apply to the initial mix.

## Sixth pass measurements

Compared against `07179e8` on Apple M2 Pro, Chromium 160 with Metal, High quality, 1440 × 840 CSS viewport at device scale 2. The home view and double-click close-up used matching ticks before and after. Rest, contact, failure, compression, release and settling occurred at 120, 376, 389, 501, 532 and 714 for the can and 120, 352, 373, 501, 532 and 782 for the PET bottle.

Production contact benchmark with `node scripts/benchmark-scenes.mjs --objects can-1 bottle-1`, two runs per version. Each column averages the two runs. The last column includes physics. Neither callback metric measures asynchronous GPU work.

| Load | FPS | Simulation speed | p95 physics tick | Non-physics p95 | Longest callback |
| --- | --- | --- | --- | --- | --- |
| Can | 60 → 60 | 100% → 100% | 2.90 → 2.90 ms | 5.10 → 5.10 ms | 11.10 → 11.90 ms |
| PET bottle | 60 → 60 | 100% → 100% | 2.95 → 3.20 ms | 2.50 → 2.85 ms | 9.05 → 9.95 ms |

Both PET runs showed a higher non-physics p95. The simulation now tracks bottle folds and the renderer blends the damage across the skin. Both updated PET runs covered 154 contact ticks versus 150 in the baseline runs. Two runs cannot isolate the cost of each change.

For the close-ups, double-click focus was applied at rest without selecting or moving the object. The first version exposed long strips of aluminum. In the settled close-up, 27,828 pixels differed from the original by more than 24 in any RGB channel. Limiting chips to isolated spots on tight folds and reducing the gloss change brought that count down to 593. This measures visible change in the JPEG, including highlights and compression artifacts.

The GPU-synchronized close-up test repeated the first pass method at 1669 × 1135. Each number is the median time per frame across eleven ten-draw batches after two warmup batches. The order was baseline, initial finish, initial finish, baseline, final finish. Only the can changed between the initial and final finishes.

| Close-up | Baseline runs | Initial finish runs | Final finish |
| --- | --- | --- | --- |
| Can at rest | 2.76 / 2.43 ms | 2.60 / 2.55 ms | 2.53 ms |
| Can settled | 2.80 / 2.73 ms | 2.78 / 2.87 ms | 2.80 ms |
| PET at rest | 5.34 / 8.30 ms | 8.71 / 8.60 ms | 9.16 ms |
| PET settled | 5.76 / 8.15 ms | 8.49 / 8.00 ms | 8.15 ms |

The can stayed within the baseline range. The PET baseline varied by almost 3 ms at rest. The revised upright bottle was slower in every run, but the initial 3.37 ms difference fell to 0.30 ms in reverse order. The settled bottle was within 0.15 ms of baseline in reverse order. The live FPS cap can hide this variation.

## Seventh pass measurements

Compared against `f3c1a79` on Apple M2 Pro, Chromium 160 with Metal, High quality, 1440 × 840 CSS viewport at device scale 2. All 42 capture pairs matched ticks. The standard six stages used `scripts/capture.mjs`. For the close-ups, focus the camera on the intact object at rest and also stop on the first ticks where `workpiece.cracking` reaches 0.32 and 0.82. Both extra frames precede separation.

| Load | Rest | Contact | Early crack | Late crack | First failure image | Compressed | Released | Settled |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Brick | 120 | 444 | 456 | 467 | 477 | 838 | 869 | 1263 |
| Crate | 120 | 399 | 409 | 418 | 427 | 516 | 547 | 713 |
| Mug | 120 | 390 | 394 | 397 | 404 | 505 | 536 | 786 |

The clearest comparison is the mug at tick 404. The print stays legible as the shards start to move apart. On the crate, compare the fine horizontal split near the left end of the middle board at ticks 409 and 418. Brick hairlines are faint against rough clay. The dust on broken edges shows most clearly after release.

The production benchmark used `node scripts/benchmark-scenes.mjs --objects brick-1 crate-1 mug-1 brick-4` twice per revision. Values average the two contact runs. The last timing includes physics. Callback times exclude asynchronous GPU work.

| Load | FPS | Simulation speed | Slowest half-second | Non-physics p95 | Longest callback | Rigid fragments |
| --- | --- | --- | --- | --- | --- | --- |
| Brick | 60 → 60 | 100% → 100% | 99% → 99.5% | 2.90 → 2.85 ms | 10.20 → 10.00 ms | 86 → 86 |
| Four bricks | 60 → 60 | 98.5% → 98% | 94% → 93% | 4.90 → 4.60 ms | 13.40 → 15.95 ms | 304 → 304 |
| Crate | 55.5 → 55 | 95.5% → 94.5% | 90.5% → 87.5% | 1.85 → 1.85 ms | 14.25 → 15.10 ms | 46 → 46 |
| Mug | 59 → 59 | 98.5% → 99% | 96.5% → 98% | 1.55 → 1.75 ms | 13.10 → 15.55 ms | 56 → 56 |

The crate was the slowest case both times. Its two updated runs reached 88% and 87% of real time in the slowest half-second, compared with 91% and 90% before. The longest single callbacks reached 18.5 ms for four bricks and 17.8 ms for the mug. Two runs give limited evidence about occasional long frames.

The separate rendering test used a stationary close-up at first failure and after settling. For each view the browser drew ten frames including the bed mirror and read back a pixel to wait for the GPU. The table gives median milliseconds per frame over eleven batches after two warmup batches, at 1669 × 1135. This excludes physics and building the shard meshes.

| Object | First failure | Settled |
| --- | --- | --- |
| Brick | 6.27 → 5.63 ms | 6.64 → 6.91 ms |
| Crate | 4.44 → 4.41 ms | 4.67 → 4.67 ms |
| Mug | 3.34 → 3.36 ms | 3.04 → 3.08 ms |

## Eighth pass measurements

Compared against `baaf389` on Apple M2 Pro, Chromium 160 with Metal, High quality, 1440 × 840 CSS viewport at device scale 2. All 63 pairs matched ticks. The standard camera covered seven loads at six stages. The can, glass bottle and brick also used the home view at rest and the double-click view at all six stages.

Compare the can at tick 376 for the red reflection above its rim. In the brick close-up at tick 120, compare the distant bench drawers with the edges of the holes in the clay. The effect is much smaller in the home view.

### Rendering cost

Time per draw in milliseconds at 1669 × 1135, before → after. Each cell compares medians of 11 batches of ten draws after two warmup batches, with a one-pixel readback per batch to wait for GPU completion. These measurements include reflections and the main view with physics paused. Fixed views reuse the hall image. The orbit test starts at home with the load at rest and rotates the camera by 0.004 radians per draw, refreshing the hall each time.

| Load | Home | Close at rest | Close after settling | Orbit |
| --- | --- | --- | --- | --- |
| Can | 3.50 → 4.22 | 2.45 → 2.83 | 2.61 → 3.08 | 3.71 → 4.12 |
| Glass | 8.23 → 9.00 | 8.87 → 9.36 | 6.92 → 8.12 | 8.32 → 9.04 |
| Brick | 3.93 → 4.49 | 3.08 → 3.68 | 6.47 → 8.08 | 4.14 → 4.70 |

### Live crush performance

The production benchmark used `node scripts/benchmark-scenes.mjs --objects can-1 bottle-1 brick-1 brick-4 crate-1 mug-1 glass-1 melon-1` twice per revision. Values average the two contact runs. The longest callback includes physics. Callback times exclude asynchronous GPU work.

| Load | FPS | Simulation speed | Slowest half-second | Non-physics p95 | Longest callback | Rigid fragments |
| --- | --- | --- | --- | --- | --- | --- |
| Can | 60 → 60 | 100% → 100.5% | 99.5% → 99% | 5.20 → 4.85 ms | 10.85 → 12.80 ms | 0 → 0 |
| PET | 59.5 → 60 | 100% → 100% | 99.5% → 100% | 3.20 → 3.10 ms | 9.20 → 9.65 ms | 0 → 0 |
| Brick | 60 → 60 | 100% → 100% | 100% → 99% | 3.10 → 2.90 ms | 10.90 → 11.55 ms | 86 → 86 |
| Four bricks | 60 → 60 | 98% → 97% | 93% → 89.5% | 5.50 → 5.10 ms | 13.60 → 13.00 ms | 304 → 304 |
| Crate | 55 → 55.5 | 95% → 95.5% | 88% → 89.5% | 1.80 → 1.80 ms | 15.65 → 15.40 ms | 46 → 46 |
| Mug | 59.5 → 60 | 99% → 98.5% | 98% → 97.5% | 1.70 → 1.60 ms | 14.70 → 12.00 ms | 56 → 56 |
| Glass | 60 → 60 | 100% → 100% | 99.5% → 100% | 1.60 → 1.65 ms | 13.05 → 12.35 ms | 46 → 46 |
| Melon | 59 → 58 | 99% → 98% | 95.5% → 93.5% | 2.10 → 2.30 ms | 20.25 → 20.10 ms | 28 → 28 |

Across the eight loads, mean frame rate went from 59.1 to 59.2 FPS. The four-brick case stayed at 60 FPS while the slowest half-second of simulation dropped from 93% to 89.5% of real time. Two runs per load give a limited picture of run-to-run variation, especially for short stalls.

## Ninth pass measurements

Compared against `d074962` on Apple M2 Pro, Chromium 160 with Metal, High quality, 1440 × 840 CSS viewport at device scale 2. All 13 watermelon pairs matched ticks. The comparison used the home view at rest and six stages in both the standard capture and double-click views.

| Load | Rest | Contact | Failure | Compressed | Released | Settled |
| --- | --- | --- | --- | --- | --- | --- |
| Watermelon | 120 | 375 | 432 | 530 | 561 | 763 |

At tick 763, check the highlights on the right-hand slice and the thin deposits near the front of the bed. The intact watermelon keeps its original rind.

These rendering and live timings come from the combined trial before reverting the glass experiment. Each scene contained a single object.

### Rendering cost

Milliseconds per draw, before → after, at 1669 × 1135. With physics paused and the camera stationary, each measurement used the median of 11 ten-draw batches after two warmup batches. A one-pixel readback waited for the GPU at the end of each batch. These timings include reflections, contact shading and the main view.

| Load | Home | Close at rest | Close after settling |
| --- | --- | --- | --- |
| Watermelon | 3.84 → 3.81 | 3.31 → 3.07 | 4.48 → 4.62 |

### Live crush performance

The production benchmark used `node scripts/benchmark-scenes.mjs --objects glass-1 melon-1` four times per revision. Values average all four contact runs. The longest callback includes physics. Callback times exclude asynchronous GPU work.

| Load | FPS | Simulation speed | Slowest half-second | Non-physics p95 | Longest callback | Rigid fragments |
| --- | --- | --- | --- | --- | --- | --- |
| Watermelon | 58.75 → 58 | 98.75% → 99% | 94.75% → 96.25% | 1.90 → 1.82 ms | 19.45 → 20.15 ms | 28 → 28 |

The benchmark stops at the bottom or after half a simulated second with little movement. Watermelon contact windows covered 212–214 ticks before and 156–157 after, ending at gaps near 0.082 and 0.080 respectively. The different lengths limit the live comparison. Use the fixed views above to compare rendering at identical ticks.

## Tenth pass measurements

Compared four configurations on Apple M2 Pro, Chromium 160 with Metal, High quality, 1440 × 840 CSS viewport at device scale 2:

- **Baseline** is `3fa99da`.
- **GTAO only** drops the lit image and the bounced light.
- **Bounce only** adds bounced light on top of the baseline's contact shading, so it pays for both passes.
- **Both** is `4f492c8`.

The version in use also draws less on large windows and behind glass. See [larger windows](#larger-windows).

All 66 views matched ticks across the four. The standard camera covered seven loads at six stages. The can, brick and watermelon also used the double-click view at all six stages and the home view at rest and after settling.

| Load | Rest | Contact | Failure | Compressed | Released | Settled |
| --- | --- | --- | --- | --- | --- | --- |
| Can | 120 | 376 | 389 | 501 | 532 | 714 |
| PET | 120 | 352 | 373 | 501 | 532 | 782 |
| Brick | 120 | 444 | 477 | 838 | 869 | 1263 |
| Crate | 120 | 399 | 427 | 516 | 547 | 713 |
| Mug | 120 | 390 | 404 | 505 | 536 | 786 |
| Glass | 120 | 323 | 339 | 507 | 538 | 836 |
| Watermelon | 120 | 375 | 432 | 530 | 561 | 763 |

The table gives the range, across loads and stages, of the share of pixels that moved more than 24 of 255 levels in any channel.

| View | GTAO only | Bounce only | Both |
| --- | ---: | ---: | ---: |
| Home | 0.21–0.41% | 0.01–0.12% | 0.17–0.33% |
| Standard, except full compression | 0.13–1.06% | 0.03–0.26% | 0.08–0.65% |
| Standard, full compression | 0.89–1.40% | 0.05–0.06% | 0.81–1.27% |
| Close, except full compression | 0.14–4.91% | 0.00–0.96% | 0.11–2.95% |
| Close, full compression | 1.74–6.73% | 0.00% | 1.66–6.09% |

The largest change is the slot under the platen at full compression. GTAO alone turns it almost black, and the bounce brings back some of the steel. In the brick close-up at tick 869, compare the gaps between the pieces. In the watermelon close-up at tick 120, look at the bed on either side of the rind. Away from that slot, glass and PET barely change.

To check for flicker, the camera orbited the settled crate and brick in 0.0008 radian steps. The mean second difference between frames was 0.80 → 0.79 levels for the crate and 0.87 → 0.87 for the brick, baseline → both.

### Rendering cost

Milliseconds per draw at 1669 × 1135, with physics paused and the camera stationary. Each round took the median of 11 ten-draw batches after two warmup batches, with a one-pixel readback to wait for the GPU. Each cell is the median of four rounds with the order of the configurations varied. These timings include reflections, the ambient or contact passes and the main view.

| View | Load | Baseline | GTAO only | Bounce only | Both | Added by both |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Home at rest | Can | 3.88 | 4.49 | 5.08 | 5.00 | +1.12 |
| Home at rest | Brick | 4.28 | 4.94 | 5.58 | 5.50 | +1.21 |
| Home at rest | Glass | 8.79 | 9.27 | 10.23 | 9.92 | +1.12 |
| Home at rest | Watermelon | 3.76 | 4.38 | 4.99 | 4.94 | +1.18 |
| Home after settling | Can | 3.99 | 4.54 | 5.08 | 5.00 | +1.01 |
| Home after settling | Brick | 6.57 | 7.05 | 8.76 | 8.51 | +1.94 |
| Home after settling | Glass | 8.32 | 8.96 | 11.51 | 11.26 | +2.94 |
| Home after settling | Watermelon | 4.92 | 5.45 | 6.42 | 6.24 | +1.32 |
| Close at rest | Can | 3.06 | 2.98 | 3.73 | 3.40 | +0.34 |
| Close at rest | Brick | 3.50 | 3.64 | 4.79 | 4.25 | +0.75 |
| Close at rest | Glass | 9.15 | 8.53 | 10.16 | 8.87 | −0.27 |
| Close at rest | Watermelon | 2.95 | 3.21 | 3.88 | 3.54 | +0.59 |
| Close after settling | Can | 3.01 | 3.13 | 3.95 | 3.61 | +0.60 |
| Close after settling | Brick | 7.69 | 7.49 | 10.53 | 9.66 | +1.97 |
| Close after settling | Glass | 10.96 | 10.44 | 11.92 | 11.01 | +0.06 |
| Close after settling | Watermelon | 4.47 | 4.56 | 5.66 | 5.28 | +0.81 |

Other activity on the machine slowed some rounds by up to a factor of three, usually one of the four. The remaining rounds mostly agreed to about 0.1 ms. The baseline can at rest up close is the least certain cell, with rounds between 2.79 and 6.27 ms. Close-up glass costs about the same as before, probably because clear parts no longer sample the contact shading.

### Live crush performance

The production benchmark used `node scripts/benchmark-scenes.mjs --objects can-1 bottle-1 brick-1 brick-4 crate-1 mug-1 glass-1 melon-1` twice per configuration, in reverse order the second time. Values average the two contact runs, listed as baseline / GTAO only / bounce only / both. The longest callback includes physics. Callback times exclude asynchronous GPU work.

| Load | FPS | Simulation speed | Slowest half-second | Non-physics p95 | Longest callback |
| --- | --- | --- | --- | --- | --- |
| Can | 60 / 60 / 60 / 60 | 100 / 100 / 100 / 100% | 100 / 100 / 100 / 100% | 5.05 / 4.95 / 5.25 / 5.25 ms | 10.80 / 11.05 / 11.90 / 11.15 ms |
| PET | 60 / 60 / 60 / 60 | 100 / 100 / 100 / 100% | 100 / 100 / 100 / 100% | 2.90 / 2.85 / 3.05 / 3.00 ms | 9.60 / 9.80 / 10.55 / 9.80 ms |
| Brick | 60 / 60 / 60 / 60 | 100 / 100 / 100 / 100% | 100 / 100 / 100 / 100% | 2.80 / 2.85 / 3.35 / 3.45 ms | 10.00 / 10.30 / 15.50 / 13.05 ms |
| Four bricks | 60 / 60 / 60 / 60 | 98.5 / 97 / 97.5 / 98.5% | 94.5 / 91 / 91.5 / 92.5% | 5.35 / 5.10 / 6.45 / 6.90 ms | 13.25 / 13.10 / 19.65 / 15.65 ms |
| Crate | 55.5 / 55 / 55.5 / 55.5 | 95.5 / 95 / 95 / 96% | 90 / 89 / 90 / 90.5% | 2.35 / 1.85 / 4.20 / 2.70 ms | 16.00 / 14.95 / 20.05 / 15.15 ms |
| Mug | 59.5 / 59.5 / 59 / 59.5 | 98.5 / 99 / 99 / 98.5% | 97 / 98 / 98 / 97% | 1.60 / 2.70 / 1.70 / 2.25 ms | 14.75 / 15.90 / 17.20 / 14.60 ms |
| Glass | 59.5 / 60 / 60 / 60 | 99 / 99.5 / 99.5 / 98.5% | 97.5 / 99 / 98.5 / 96.5% | 2.40 / 1.65 / 1.85 / 2.45 ms | 12.60 / 13.00 / 13.45 / 12.80 ms |
| Watermelon | 58.5 / 58 / 58.5 / 58 | 98.5 / 100 / 98.5 / 98.5% | 94.5 / 98 / 95.5 / 95.5% | 2.00 / 2.60 / 2.30 / 2.70 ms | 22.65 / 19.60 / 23.95 / 23.30 ms |

Rigid fragment counts were identical in every run. Averaged over the eight loads, all four configurations ran at 59.1 FPS. The bounce needs an extra lit draw of the press and load, which costs time on the main thread. It shows most clearly with rubble. The non-physics p95 for four bricks rose from 5.35 to 6.90 ms, by a similar amount in both runs. Two runs per load say little about occasional long callbacks.

### Larger windows

The figures above come from one 1440 × 840 window at device scale 2. The ambient images followed the CSS size, so a 3440 × 1300 window at device scale 1 gave them five times as many pixels. Three.js also redraws the opaque scene for every view with glass in it, at full resolution with 4× MSAA. Two changes followed `4f492c8`: the ambient images now measure half the drawn width and height, and so does the scene behind glass. The first changes nothing at device scale 2.

Milliseconds per draw at home, `3fa99da` → `4f492c8` → both changes. Each value averages the medians of two rounds, in reverse order the second time.

| Load | 1440 × 840, scale 2 | 1728 × 1000, scale 2 | 3440 × 1300, scale 1 |
| --- | ---: | ---: | ---: |
| Can, at rest | 3.9 → 5.0 → 5.0 | 5.4 → 7.0 → 7.2 | 6.6 → 10.2 → 8.3 |
| Can, settled | 4.0 → 5.3 → 5.2 | 5.6 → 7.0 → 7.2 | 6.9 → 10.2 → 8.5 |
| Brick, at rest | 4.3 → 5.5 → 5.5 | 6.1 → 7.8 → 7.7 | 7.4 → 10.5 → 8.7 |
| Brick, settled | 6.7 → 8.6 → 8.6 | 8.3 → 11.1 → 10.6 | 9.4 → 13.6 → 11.8 |
| Glass, at rest | 8.9 → 9.9 → 7.3 | 12.4 → 13.5 → 9.6 | 15.0 → 18.2 → 11.6 |
| Glass, settled | 8.7 → 11.5 → 8.8 | 11.8 → 15.5 → 11.2 | 14.7 → 19.6 → 12.8 |
| Bottle pyramid, at rest | 16.5 → 16.0 → 13.4 | 20.2 → 20.5 → 15.8 | 21.4 → 23.7 → 16.3 |
| Bottle pyramid, settled | 27.7 → 25.4 → 22.5 | 32.6 → 30.2 → 25.9 | 32.3 → 32.5 → 25.2 |

Production contact benchmark at 3440 × 1300, two runs per version, in the same order.

| Load | FPS | Simulation speed | Slowest half-second |
| --- | ---: | ---: | ---: |
| Brick | 60 → 60 → 60 | 100 → 100 → 100% | 100 → 100 → 100% |
| Four bricks | 60 → 60 → 60 | 97.5 → 97.5 → 98% | 91 → 90.5 → 92.5% |
| Glass | 57.5 → 45.5 → 60 | 99 → 91 → 100% | 96 → 76.5 → 99% |
| Watermelon | 58 → 58 → 58 | 99.5 → 99 → 98.5% | 97 → 97.5 → 94.5% |
| Bottle pyramid | 41 → 36 → 51.5 | 51 → 46 → 60% | 32 → 29 → 40% |

The browser presented at most 60 frames per second. A 100 Hz display leaves 10 ms per frame, which the settled brick, the glass bottle and the pyramid still exceed at this size. Physics limits the rest of the bottle pyramid: single ticks take 5 to 6 ms at the median and 12 to 14 ms at the 95th percentile, against 8.3 ms of real time. On Low quality it still reaches only 67% of real time.

Captures at 3440 × 1300 covered nine loads, and at 1728 × 1000 the five with glass, ice or PET. Each used the home and double-click views at rest, at full compression and after settling. At most 0.02% of pixels moved more than 24 levels. The lava lamp is excluded because its wax moves in real time.
