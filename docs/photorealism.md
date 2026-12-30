# Photorealism roadmap

Use the same object, tick, camera, viewport and graphics quality to compare changes. Judge the home view, a close-up and replay. A prettier still can hide flicker, poor contact or an unreadable crush.

## First pass

- [x] **Contact and ambient occlusion**. On High, [contactShade.ts](../src/rendering/contactShade.ts) renders workpiece depth at 75% of the CSS viewport dimensions. Twelve nearby samples attenuate indirect light on the bed and workpieces. The bed mirror reinforces contact on Medium and High. The existing shadow map and plate shading still handle overhead occlusion. Inspect the rim of the can and gaps in rubble. Screen-space shading cannot see hidden surfaces or correct collider gaps.
- [x] **Camera and exposure**. Double-click an intact object to lower the sightline while keeping the chosen side. Press 0 to return home. [Workshop.tsx](../src/scene/Workshop.tsx) adjusts exposure with orbit distance and softens distant wall texture detail with a mip bias. This approximates background defocus. Geometry edges, the floor and foreground retain their sharpness.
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

## Next passes

- [ ] **Further fracture detail**. Extend crack growth, model torn fibers and exposed aluminum, and assess which smaller fragments need colliders. Keep cosmetic debris independently budgeted.
- [ ] **Material response**. Add stress whitening and mold seams to plastic, exposed aluminum at folds, compressed rubber, wood fibers, porous ceramic cuts, moist fruit and subsurface scattering. Test glass overlap, absorption, glints and projected tinted light. Keep texture scale physical.
- [ ] **Further transfer**. Extend contact prints to shaped tools and intact objects. Add paint pickup, sliding scratches, runoff and drying. Check overlays on wet metal from grazing angles.
- [ ] **Motion and weight**. Test load-dependent hydraulics, frame flex, hose motion, elastic release, irregular tumbling, rebound and wet friction against reference footage.
- [ ] **Audio**. Match room reverb, pump pitch, steel resonance, impact mass, sliding and pre-failure sounds to motion. Check slow playback.
- [ ] **Advanced lighting and optics**. Evaluate full-scene GTAO, local dynamic probes, indirect bounce, area lights, filmed HDR reference, depth-aware lens blur, highlight bloom, motion blur and restrained impact vibration. Check temporal stability and transparent edges.
- [ ] **Ultra and offline capture**. Compare temporal antialiasing, supersampling, accumulated shadows, reflection resolution and higher particle limits. Accumulate subframes in deterministic replay for video without charging live gameplay.

## Verification

Run `node scripts/capture.mjs --as before can brick glass melon`, then repeat with `--as after --against before`. Inspect rest, contact, failure, full compression, release and settling. For rendering changes, check that the recorded ticks agree. For physics changes, compare matching stages and record timing differences. Capture double-click framing separately.

Run `node scripts/benchmark-scenes.mjs --objects can-1 brick-1 glass-1 melon-1` twice per revision on the same machine, without other GPU workloads. Compare contact FPS, simulation speed, p95 non-physics callback time and worst frames. The callback excludes asynchronous GPU work. A capped frame rate alone cannot measure GPU headroom.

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
