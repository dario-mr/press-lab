# Catalogue remaster tracker

**Next up — Glass bottle (`glass`).** Capture the current crush and prepare a Blender comparison for review. Egg remains queued. Follow the [remaster workflow](remastering-objects.md).

The queue covers 18 of 25 catalogue objects. The seven newer examples are poker chips, piggy bank, geode, nesting dolls, magnetic balls, disco ball and ice cube. See the [new object tracker](crushable-objects.md) for their sources. The priorities and proposed checks below are starting points for the audit.

Update the active row from **Queued** to **Auditing**, **Model review**, **Integrating**, **Crush review** and **Committed**. Use **Retained** if review confirms the existing object needs no changes. Move the next action above forward at each handoff. Keep detailed notes below the table.

| Order | Object and catalogue ID | Status | What to preserve or verify | Proposed improvement to evaluate |
| --- | --- | --- | --- | --- |
| 1 | Watermelon `melon` | Committed | Rind and red flesh behave differently | Compare natural striping and a field spot. Check rind thickness, seeds and wet pulp through a progressive burst. |
| 2 | Egg `egg` | Queued | Shell cracks and yolk spills | Test thin shell edges, membrane and distinct yolk and white after release. |
| 3 | Glass bottle `glass` | Queued | Hollow green body and curved shards | Inspect the lip, base thickness, reflections and light through shard edges. |
| 4 | Light bulb `bulb` | Queued | Frosted globe and threaded base | Reveal filament supports as the globe breaks. Check how the base deforms. |
| 5 | Ceramic mug `mug` | Queued | Handle can break separately | Compare glaze, exposed ceramic and wall thickness at the rim and handle. |
| 6 | Apple `apple` | Queued | Juicy wedges | Inspect skin pores, stem, core and seed chambers across cuts. |
| 7 | Aluminium can `can` | Queued | Permanent buckling | Check seams, pull tab and printed artwork across deep folds. |
| 8 | Plastic bottle `bottle` | Queued | Cap stays rigid as the body creases | Check thin walls, moulded ribs and transparent folds under load. |
| 9 | Wooden crate `crate` | Queued | Individual boards split | Align grain with each plank and inspect fasteners, end grain and splinters. |
| 10 | Cardboard box `carton` | Queued | Creases remain after release | Inspect taped flaps, corrugation at edges and print distortion. |
| 11 | Laptop `laptop` | Queued | Screen and keyboard deck respond separately | Check hinge travel, screen cracking and exposed components during collapse. |
| 12 | Clay brick `brick` | Queued | Open cores and rigid fragments | Compare fired clay, chipped edges and gritty fracture faces. |
| 13 | Concrete block `concrete` | Queued | Open cores and rough aggregate | Match aggregate scale across outer walls, cores and freshly broken faces. |
| 14 | Ceramic tile `tile` | Queued | Thin plate snaps into shards | Check the glaze boundary and exposed backing on small shards. |
| 15 | Sponge `sponge` | Queued | Slow recovery | Check pore scale and how pores close and reopen under compression. |
| 16 | Rubber Shiba `shiba` | Queued | Springy recovery | Check the sculpt, surface finish and facial detail at maximum squash. |
| 17 | Spring `spring` | Queued | Stores energy and rebounds | Inspect metal highlights, coil contact and clipping through release. |
| 18 | Rubber sphere `ball` | Queued | Returns to a sphere | Check subtle surface texture, contact patch and stretch during recovery. |

## Review notes

For each active object, add a dated entry with the baseline and references, what to keep or change, approval decision, editable source and asset links, checks and measurements, limitations, and next action. Record the commit once available. Link tracked files and describe how to regenerate local review captures.

### 2026-12-22 — Watermelon (`melon`) · Model review

**Approved for integration.** Original study in `.previews/melon/review.png`, `profile.png`, `split.png` and `cycle.png`. See the integrated results below.

- **Baseline.** Base diameter 0.94 and mass 3.4. The catalogue applies a 0.75 scale (0.705 diameter). Placed centrally on the flat bed, flat head at 0.60 m/s and 2,500 N, 1× playback. At 1440 × 940, start from home (0, 3.45, 8.5), 36° vertical FOV. Drop at (866, 636), deselect, double-click (866, 574) to focus and orbit up 25 CSS pixels from (1080, 490). Deselect for the clean still. Hold Down through bottom, then Up to release. The contact and dent captures retain the selection outline. The head obscures the pile at full compression. The local Playwright script `capture.mjs` runs from the preview directory against Vite on port 5187. Select frames by stage as timing varies.
- **Audit.** The [sphere and torn faces](../src/rendering/catalogueModels.ts) already show mottling, a field spot, a pale edge and wet highlights. At release the flesh washes out to salmon and the seeds nearly disappear. Preserve the ball collider, indentation, [independent fruit pieces](../src/objects/curvedFracture.ts), secondary breaks and juice spray. Keep the low placement thud, sharp split and quieter wet impacts followed by silence. Existing coverage includes cataloguePhysics, placement, scenes, fractureParticles, soundEvents and sandbox.browser. Audio was traced in [soundPalette](../src/audio/soundPalette.ts), not auditioned.
- **References.** The [Watermelon Board](https://www.watermelon.org/watermelon-101/facts-faqs/) describes waxy skin and a creamy yellow ground spot. Use the [mini watermelon measurements](https://li01.tci-thaijo.org/index.php/anres/article/download/263511/178457#page=5) for proportions. The study model represents a round fruit about 20 cm across with roughly 1 cm of pale rind. The [press clip description](https://www.dailymotion.com/video/xahg84q) suggests compression followed by a burst. Direct footage playback was unavailable, so no timing was inferred.
- **Studio source.** Run `SAMPLES=22 /Applications/Blender.app/Contents/MacOS/Blender -b -t 8 -P scripts/preview/melon.py` from the repository root with Blender 5.3.1. The [generator](../scripts/preview/melon.py) creates original procedural front, profile and staged break studies in `.previews/melon/`. Seeds are meshes for inspection only. Approximate them and wet pulp relief in the intact coordinate frame on moving pieces. Keep droplets as particles.
- **Acceptance after approval.** At normal zoom, pause on the first split and again after secondary fracture. Look for an uninterrupted green edge, pale band and red center on skin-bearing pieces, plus distinct dark seed clusters on large exposed faces. Rotate and resize to check that the pattern stays attached. Verify that wet highlights move without bleaching out the pulp, and that the pile settles quietly after release.

### 2026-12-22 — Watermelon (`melon`) · Crush review

**Integrated after model approval.** Inspect `.previews/melon/comparison.png` and `.previews/melon/crush.mp4` (½× with game audio). Crush approved on 2026-12-22. No new GLB or external media. The [finish](../src/rendering/workpieceFinish.ts) follows the [Blender study](../scripts/preview/melon.py) with tilted, irregular bands, a cream-gold patch and a pale transition to red flesh. Tapered seeds and wet relief sample the fruit's original volume. The seeds do not become bodies. [Juice](../src/rendering/fractureParticles.ts) follows fragment motion in finer sprays. The [thumbnail](../src/assets/thumbnails/melon.png) grew from 956,202 to 1,249,689 bytes at the catalogue's 1024 px size.

- **Comparison.** Repeat the camera setup above and deselect after focusing for both runs. The original review's amber selection highlight exaggerated the washout after release. Both new columns use unselected game renders. Hold Down through maximum compression, then Up. For the movie use half speed, orbit up 35 px instead of 25, and pull back and orbit during release. The flat platen hides much of the pile at the bottom of the stroke.
- **Behavior.** [Rind-bearing chunks](../src/objects/curvedFracture.ts) resist subdivision at larger volumes than bare pulp under a flat head. [Release tuning](../src/objects/materials.ts) directs the burst sideways and softens subsequent splits. In the centered flat [two-stroke test](../tests/melon.test.ts), peak initial upward speed went from 0.286 to 0.057 m/s and final fragment count from 50 to 32. The offset run went from 38 to 27. The simulation went idle without further sound events. Rapier can keep individual contacts awake after the debris monitor sees no significant net motion.
- **Checks.** Catalogue placement and a 0.15 move with 0.8 rad yaw both slept in 67 ticks (0.56 s), with zero measured horizontal drift and tilt. A deliberate 0.4 m/s push still rolled the melon 0.14 m in 0.5 s. Exercised centered and offset flat, wedge, point and cylinder heads, reloading after release, resize, rotation, sharing, replay and scene restore. Kept the original audio after listening at 1× and ½× with the motor.
- **Cost and verification.** Chromium with Metal, 1440 × 940 at device scale 1, home camera, one and two catalogue melons. In single runs of each full stroke the 95th percentile animation frame interval stayed near 16.7 ms (16.8 before, 16.7 after). Worst intervals after integration were 67 and 100 ms. These include browser scheduling. All 328 unit tests and the build passed. All 21 browser tests passed across the suite and an isolated retry of one canvas startup timeout.
