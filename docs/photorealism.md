# Photorealism roadmap

Use the same object, tick, camera, viewport and graphics quality to compare changes. Judge the home view, a close-up and replay. A prettier still can hide flicker, poor contact or an unreadable crush.

## First pass

- [x] **Contact and ambient occlusion**. On High, [contactShade.ts](../src/rendering/contactShade.ts) renders workpiece depth at 75% of the CSS viewport dimensions. Twelve nearby samples attenuate indirect light on the bed and workpieces. The bed mirror reinforces contact on Medium and High. The existing shadow map and plate shading still handle overhead occlusion. Inspect the rim of the can and gaps in rubble. Screen-space shading cannot see hidden surfaces or correct collider gaps.
- [x] **Camera and exposure**. Double-click an intact object to lower the sightline while keeping the chosen side. Press 0 to return home. [Workshop.tsx](../src/scene/Workshop.tsx) adjusts exposure with orbit distance and softens distant wall texture detail with a mip bias. This approximates background defocus. Geometry edges, the floor and foreground retain their sharpness.
- [x] **Lighting and reflections**. [hallReflections.ts](../src/rendering/hallReflections.ts) captures the actual hall and its emissive fixtures into one HDR environment for steel, glass and other workpieces. The walls still use the baked image. Local panels approximate nearby press parts. The planar bed reflection follows the moving load separately.
- [x] **Steel and press surfaces**. [pressModel.ts](../src/rendering/pressModel.ts) adds fine grinding lines, broader wear and roughness variation to steel in local coordinates. The finest pattern fades as the camera moves away. Check for shimmer during orbit and sliding marks on moving parts.

## Next passes

- [ ] **Progressive destruction**. Split loaded fragments again, propagate cracks before failure and mix large chunks with fines. Test brittle masonry, bent cans, torn rind and pulped fruit. Budget secondary chips, dust, fibers, seeds and droplets independently from rigid bodies.
- [ ] **Material response**. Add stress whitening and mold seams to plastic, exposed aluminum at folds, compressed rubber, wood fibers, porous ceramic cuts, moist fruit and subsurface scattering. Test glass overlap, absorption, glints and projected tinted light. Keep texture scale physical.
- [ ] **Persistent surfaces**. Transfer juice and paint to both plates and subsequent objects. Track wetness, grime, sliding scratches, powder and runoff through replay, reset and cleaning. Vary roughness as well as color.
- [ ] **Workshop**. Bake tire marks, scuffed lines, oil stains, worn paint, varied lockers, conduits and fixture variation. Try subtle suspended dust and atmospheric perspective. Keep the subject dominant.
- [ ] **Motion and weight**. Test load-dependent hydraulics, frame flex, hose motion, elastic release, irregular tumbling, rebound and wet friction against reference footage.
- [ ] **Audio**. Match room reverb, pump pitch, steel resonance, impact mass, sliding and pre-failure sounds to motion. Check slow playback.
- [ ] **Advanced lighting and optics**. Evaluate full-scene GTAO, local dynamic probes, indirect bounce, area lights, filmed HDR reference, depth-aware lens blur, highlight bloom, motion blur and restrained impact vibration. Check temporal stability and transparent edges.
- [ ] **Ultra and offline capture**. Compare temporal antialiasing, supersampling, accumulated shadows, reflection resolution and higher particle limits. Accumulate subframes in deterministic replay for video without charging live gameplay.

## Verification

Run `node scripts/capture.mjs --as before can brick glass melon`, then repeat with `--as after --against before`. Inspect rest, contact, failure, full compression, release and settling. Check that the recorded ticks agree. Capture double-click framing separately.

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
