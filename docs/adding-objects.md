# Adding or reworking a Press Lab object

> Follow the Press Lab object workflow to add **[object]**. Use the tracker description, show me Blender renders first, then integrate the approved design with physics and recorded sound effects.

For an uninterrupted run, ask for **end-to-end integration**. Inspect the renders during development and include them with the final result. When a preview is requested before integration, stop after step 2 for feedback.

To rework an existing object, work on one at a time and keep its catalogue ID. First run `pnpm capture <id> --as before`, which photographs the game at rest, first contact, first failure, furthest down, just released and settled. After the change, `pnpm capture <id> --against before` shows both side by side. For another head, size or offset, capture by hand and note the settings. Decide what should stay, then choose the smallest useful change: refine the finish, rebuild a part or replace the asset. Remove the assets, code and tests it replaces.

## 1. Define the crush

Read the [tracker](feature-tracker.md) and pick a similar existing object. Describe what should happen at rest, on first contact, under increasing pressure and after release. Decide which parts can move independently, what the inside looks like, and what should make sound. Turn those observations into test cases.

Gather reference views and real dimensions. For a real object or animal, measure its proportions on photographs from several angles before modelling, because written descriptions aren't enough. List the photographs in the generator. Keep proportions consistent as you choose a size for the press bed. Record the creator, source URL, license and edits inside each external model or texture file, or in its generator. Prefer CC0. Check that the license permits edits and redistribution of the files in this public repository.

## 2. Make and review the model

Use Blender for repeatable geometry, bevels, materials and cleanup. For complex shapes, consider a licensed model or scan. Keep the editable source or generator. Fix a flaw in the shape or material there and export again, even if the game's code also has to change. Don't hide it with runtime shading alone. Show a normal view, face or profile, and close-up. Add a cutaway or a representative broken face: design the inside with the outside. Compare the renders side by side with the photographs. Check the silhouette, surface detail, seams and exposed interiors. Keep soft shapes smooth, without engraved grooves, faint ripples or creases. Refine the renders before exporting.

Show the renders beside the current game view at a similar angle and scale, and label them as studio renders. Say what will be simulated and what will only be drawn. **Pause for approval before replacing runtime assets or changing game behavior**, unless the user asked for end-to-end work.

The [poker chip generator](../scripts/preview/poker_chips.py) is a working example. From the repository root on macOS, these commands regenerate its studio renders in the ignored `.previews/poker-chips/` directory and game asset respectively. Use a separate script and output paths for a new object.

```sh
BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
"$BLENDER" -b --factory-startup --python-exit-code 1 -P scripts/preview/poker_chips.py
"$BLENDER" -b --factory-startup --python-exit-code 1 -P scripts/preview/poker_chips.py -- --export-chip
```

For a hollow object with loose contents, see the [piggy bank generator](../scripts/preview/piggy_bank.py). Run it with the same Blender command, replacing the script path. Omit the export flag for four studio views including a head-on close-up in `.previews/piggy-bank/`. Append `-- --export` to rebuild both `piggy-bank.glb` and `piggy-bank.json` in `src/assets/models/`. Keep the two outputs together. Each GLB node has a piece number matching a collision hull in the JSON file. The cut surfaces are hidden until fracture. The press head affects contact, timing and motion, while all heads use the same cuts.

For staged crushing, run the [geode generator](../scripts/preview/geode.py) with the same Blender command. It renders to `.previews/geode/` by default. Append `-- --export` to rebuild the GLB and collision JSON together. The game uses a lighter crystal mesh and vertex colors. Each numbered mesh is one of the smallest chunks. [geode.ts](../src/objects/geode.ts) groups those chunks into larger pieces. Keep the order of the meshes, hulls and fracture tree leaves aligned. Test stopping immediately after the first split, then lowering the plate again.

For the [crayon bundle](../scripts/preview/crayons.py), use Blender with `-- --export` to rebuild `crayons.glb` and `crayons.json` together. Export only the twelve intact sticks in matching order. The [physics](../src/objects/crayons.ts) finds the tool footprint on each moving stick and the [renderer](../src/rendering/crayonPieces.ts) cuts its wrapper at the same positions. Check both ends with an offset wedge, then turn a surviving piece and press it again.

For nested objects, see the [doll generator](../scripts/preview/matryoshka.py). Make `rsvg-convert` available on PATH for the painted textures. Run the Blender command with that script for studio views in `.previews/matryoshka/` or append `-- --export` to rebuild `dolls.glb` and `dolls.json`. [The fracture tree](../src/objects/dolls.ts) releases one intact child with each shell. Test stopping and resuming at every reveal.

For a firm object that dents before it breaks, see the [soap generator](../scripts/preview/soap.py). Append `-- --export` to rebuild the GLB, its measurements and its textures. The dents are not modelled in Blender. [soap.ts](../src/objects/soap.ts) records where the tool pressed and trims the collision shape, and [soapPiece.ts](../src/rendering/soapPiece.ts) draws the same marks. To render the bar crushed, run [soap_poses.mjs](../scripts/preview/soap_poses.mjs) first, which takes its pieces from the simulation.

For the [toothpaste tube](../scripts/preview/toothpaste.py), install `rsvg-convert` for the label and append `-- --export` to build `toothpaste.glb`. The two last rings in [the shell](../src/objects/toothpaste.ts) guide the rigid spout. Keep the seal on the left and the opening on the right when rebuilding the model.

For a set of different objects that leaves something behind on the bed, see the [paint tube generator](../scripts/preview/paint_tubes.py). It needs `rsvg-convert` too and renders to `.previews/paint-tubes/`. Append `-- --export` to build `paint-tube.glb`. The three labels lie side by side in one texture, so all the tubes share the model. [paintTubes.ts](../src/objects/paintTubes.ts) defines the shell, the paint colours and the layout of the set. [bedPaint.ts](../src/simulation/bedPaint.ts) keeps the depth of each colour in every square of a grid on the bed. It lays down what a tube squeezes out, after a fall if the mouth is high above the bed, spreads it under the tool and moves the colours along with it. [The display](../src/rendering/bedPaint.ts) draws that grid as one surface. Test a second stroke, a deleted tube and a replay, which must all leave the paint consistent.

For parts that come off in an order the tool decides, see the [keyboard generator](../scripts/preview/keyboard.py). It renders to `.previews/keyboard/`. Append `-- --export` to rebuild `keyboard.glb` and `keyboard.json` together. Each mesh has a piece number: the caps first, then the four sections of the case from left to right. [keyboard.ts](../src/objects/keyboard.ts) sorts the caps into waves around the contact, so its fracture tree isn't in the order of the meshes. Test a contact in line with a crease and one far off centre.

For a body that crumples in one piece while other parts come off it, see the [toy car generator](../scripts/preview/toy_car.py). It renders to `.previews/toy-car/`, and `STATE=crushed` shows a finished crush. Append `-- --export` to rebuild `toy-car.glb` and `toy-car.json` together. The meshes are the body, the four wheels, the whole windows, then their splinters. [toyCar.ts](../src/objects/toyCar.ts) works out how far the springs and the bodywork have given, and one function moves both the collision hulls and [the drawn body](../src/rendering/toyCar.ts). Test a press that stops after each stage, and time the drawing when you change the number of vertices.

For a casing that opens in layers around loose parts, see the [alarm clock generator](../scripts/preview/alarm_clock.py). It renders to `.previews/alarmclock/`, and `STATE` picks a moment of the crush. Append `-- --export` to rebuild `alarm-clock.glb` and `alarm-clock.json` together. The meshes are the six parts of sheet metal, the bells and the movement, then the splinters of the glass. [alarmClock.ts](../src/objects/alarmClock.ts) keeps the case as one body and sheds a layer each time it has lost enough of its height. Sheet metal keeps its dents once it is loose, and can be pressed again. So can each bell, gear and spring, around its own middle. A flattened case collides as one hull, because Rapier lets many thin slices sink into the bed. [clockModel.ts](../src/objects/clockModel.ts) defines the part roles and collision hulls. The lid rests on its keys and knobs. The plates and pillars have extra samples along their length so the hull follows the bow between the ends. [clockDeformation.ts](../src/objects/clockDeformation.ts) bends both the model and the hulls. For a narrow tool the open wall is split into short bands. Each corner follows the same local dent as the visible sheet. The dial and bezel slide out along the clock axis so the dial can clear the lip before it tips.

Test a press that stops after each layer. Check the visible mesh against the head and the dial against the case during the stroke, including off-centre hits. Check the vertices against the bed again once the heap comes to rest.

The clock generator writes the named parts in `PIECES` to the JSON index and to the GLB node metadata. Keep the two exports together and run `pnpm bake` after changing the game mesh. Use `node scripts/benchmark-clock.mjs` to compare one, two and four clocks in Chromium. After a warm-up it times three strokes from the first fracture through half a second at the bottom of the stroke. It reports CPU time for physics and geometry updates, including display creation, with GPU drawing excluded. The rows split at tick 370 so the late squeeze and hold can be compared with the earlier part of the stroke. At 60 requested frames per second, full speed is 120 solver ticks per second. A lower rate means the solver dropped ticks to stay within its frame budget.

For a vessel with something moving inside, see the [lava lamp generator](../scripts/preview/lava_lamp.py). It renders to `.previews/lavalamp/`. Append `-- --export` to rebuild `lava-lamp.glb` and `lava-lamp.json` together, then run `node scripts/bake/lava-wax.mjs` to rebuild `lava-wax.json`, the warmed-up states a new lamp starts from. [lavaWax.ts](../src/objects/lavaWax.ts) moves the wax as a small particle fluid. [The bottle's shader](../src/rendering/lavaLamp.ts) draws the wax and the liquid inside the glass, so neither has a mesh until the bottle breaks. Then [lampPour.ts](../src/objects/lampPour.ts) turns the liquid into particles that tear apart as they fall over the base, and into drops. [liquidSurface.ts](../src/rendering/liquidSurface.ts) draws the particles as one skin. Whatever lands becomes the puddle in [bedLiquid.ts](../src/simulation/bedLiquid.ts). At the same moment [lavaLamp.ts](../src/objects/lavaLamp.ts) turns the wax into loose lumps where it was. Test a crush after the wax has drifted, and replay one that was paused.

Run `node scripts/benchmark-lamp.mjs` to time wax motion and texture updates for one, nine and sixteen visible lamps, plus a single lamp breaking and bending. It measures CPU time in Chromium and excludes GPU drawing. The fluid advances at 60 Hz. Visible bottles refresh their textures at 30 Hz, with smaller grids and fewer ray steps at lower quality levels.

The press itself comes from the [press generator](../scripts/preview/press.py), with every head and fixture. It renders to `.previews/press/`. Append `-- --export` to rebuild `press.glb`, which takes a few minutes, or set `ATLAS=512` for a rough one in under a minute. The export lowers the polygon count, drops hidden faces and bakes wear, dirt and small lettering into textures. The name on the crown stays a mesh, which is sharp at any zoom. The paint's fine grain is a small repeating texture instead, which stays sharp up close. Each GLB node is named after the part, head or fixture it draws, and [HydraulicPress.tsx](../src/scene/HydraulicPress.tsx) moves or shows it by that name. The model must fill the colliders in [rig.mjs](../src/simulation/rig.mjs), [pressHeads.ts](../src/simulation/pressHeads.ts) and [bedFixtures.ts](../src/simulation/bedFixtures.ts), so change both together. The gauge needle follows the force of the ram's motor, at 10 N to the bar.

The hall around it comes from the [workshop generator](../scripts/preview/workshop.py), which renders to `.previews/workshop/` from the game's own cameras. Append `-- --export` to rebuild `hall.glb` and its three textures, which takes about ten minutes, or set `ATLAS=2048 SAMPLES=32` for a draft in about a minute. The walls and roof keep Blender's light and colours exactly, so nothing in the game lights them. [hallModel.ts](../src/rendering/hallModel.ts) draws the floor live, because it catches the shadows of the press and its shine moves with the camera. It repeats one baked slab, turned at random. If you move the lamps, change their positions there too.

## 3. Integrate the visible model and physics

- Export a lightweight GLB to `src/assets/models/`. Use Y up, long side along X, metallic-roughness materials and baked artwork without studio lighting. Register it in [workpieceAssets.ts](../src/rendering/workpieceAssets.ts). This loader merges meshes, so preserve part boundaries or load a reusable part separately.
- Define dimensions, mass, pose, material, appearance and catalogue label in [workpieceDefinitions.ts](../src/objects/workpieceDefinitions.ts). Choose rigid bodies for loose parts, thin shells for folding, volumetric bodies for compression, or a wire for a coil. Check [colliders.ts](../src/objects/colliders.ts) and [workpiecePhysics.ts](../src/objects/workpiecePhysics.ts). For brittle objects, also design the fracture pattern and newly exposed surfaces.
- Keep what makes the object special out of the shared simulation code. Try numbers in its material or definition first, then a [FracturePolicy](../src/objects/fracturePolicy.ts) in its own module. The [architecture notes](architecture.md#behaviour-of-a-single-object) explain the choice, and the [coordinate spaces](architecture.md#coordinates) that are easy to mix up.
- For a stack, reuse [stackParts.ts](../src/objects/stackParts.ts) so the thumbnail, placement ghost and physical layout agree. Create one body per loose piece. Keep the drop as one undoable edit. Restore individual pieces without expanding them again.
- Run `pnpm bake` and inspect the thumbnail. Check the diff for incidental changes to other thumbnails. Compare the model in the workshop at normal zoom and close up. Check contact alignment, shadows, texture stretching and the underside.

### Physics problems seen before

| Symptom | Cause and fix |
| --- | --- |
| A soft body trembles under a head, or a small one slips through the plate | The solver stops short of settling. Add `solverPasses` in [materials.ts](../src/objects/materials.ts). |
| A narrow head passes through a soft body | Its tip fits between the contact points. Use a finer contact mesh, then measure three copies: too fine a mesh slows the simulation. |
| Light objects sink into each other or the bed under load | Contacts give in proportion to an object's weight. Raise the mass or break the object sooner. |
| A flat-footed object rocks or creeps | Give it one level support face before raising the damping, as the [piggy bank](../src/objects/piggyBank.ts) does. Keep the fragment hulls independent. |
| Three or more shells are slow under the flat head | Check that they rest without any permanent strain, or they keep their heavy mesh. Keep folded ends thicker than twice the particle radius. |
| Broken pieces look smaller than the whole | Draw them at full size and shrink only their colliders with `pieceScale`. |
| The display never stops after a crush, though the pile looks still | Contact jitter keeps the bodies awake. Say what counts as rest with `settling` in the definition. |
| The frame that breaks an object freezes | Fix the crack when the load sets in and cut the pieces in [workers](../src/rendering/pieceWorker.ts), or cut them in Blender. |
| The first crush after loading stutters | A shader compiled during play. Add the material to the [warm-up](../src/rendering/warmUp.ts). |

## 4. Build materials that survive the crush

| Symptom | What to try | How to check |
| --- | --- | --- |
| Stone, wood or fruit looks uniformly noisy | Start with real surface references. Combine broad colour variation, medium features such as pits or fibres, and fine grain. Use procedural detail selectively. | At normal zoom the material should still be identifiable. Zoom in to check repetition, speckle and scale. |
| The approved render looks right but the game version looks like painted noise | Don't rewrite the Blender shader as runtime noise. Bake its colour and relief into seamless tiles, as for the [concrete block](../scripts/preview/concrete.py), or use photographs, as for the [clay brick](../scripts/preview/clay_textures.py). Keep runtime noise for broad, faint variation. | Put the game view beside the approved render at the same angle. Check the tiles for border lines and visible repeats. |
| A textured surface looks painted flat | Use aligned colour and normal maps. Use sRGB for base colour and linear data for normals, roughness and occlusion. Keep studio highlights out of the colour map. | Rotate the object under workshop lights. Relief should respond to the light and highlights should move. |
| Seams, stretched grain or patterns that slide during fracture | Use UVs for labels and directional artwork. For irregular stone, blend projections from three axes in the intact object's coordinate frame. Preserve rest positions and rotate the lighting frame with each piece. | Compare intact, resized, rotated and separated pieces. Check the thumbnail and placement ghost too. |
| Broken pieces reveal blank caps | Carry material layers through every cut. Give fresh breaks their own roughness, colour and relief. | Stop after the first split, then crush further and inspect secondary faces. |
| Transparent materials disappear against the bed | Check thickness, edge highlights, internal detail and the contrast of fresh breaks. | Compare normal and close views against both the bright bed and dark workshop walls. |
| Colours look paler in the game than in the render | The workshop lamps wash them out. Deepen the paint in the exported model. | Measure both on screen in the same view. |

The [geode rind](../src/rendering/geodeRind.ts) combines [Rock 06](https://polyhaven.com/a/rock_06) relief and weathering with [Rock 05](https://polyhaven.com/a/rock_05) mineral detail. The [ice material](../src/rendering/ice.ts) shows how to distinguish intact skin, spreading cracks and fresh breaks. Cosmetic cracks can diverge from physical cuts. Inspect the transition frame by frame.

## 5. Add recorded sound

Prefer real CC0 recordings with public, account-free downloads. Verify the license on each sound page, test the direct download signed out and audition the clips. Keep the audio local and omit credits for CC0 sounds.

Put numbered MP3 variants in `src/assets/audio/`, such as `poker-clink-1.mp3`. [SoundEngine.ts](../src/audio/SoundEngine.ts) groups them by removing the numeric suffix, picks a random clip and skips leading silence. Map events to groups in [soundPalette.ts](../src/audio/soundPalette.ts). Tune gain, playback rate and cooldown against the motor. Use [soundEvents.ts](../src/simulation/soundEvents.ts) for new physics triggers. Check that a burst plays once and a resting pile stays quiet.

- Cut short single impacts. A recording with several bounces chirps when retriggered, and one strong note makes a clip sound metallic.
- Limit pitch variation, space out repeats and suppress weak contacts.
- Match pitch to size. A recording of a much larger object can work when sped up: the [spring](../src/audio/soundPalette.ts) uses bed springs at about 1.7 times speed.
- Check that sounds for being pressed stay quiet when the object falls.
- Listen at normal speed and in slow motion, with the motor running. Measurements don't replace listening.

## 6. Verify and record the result

- Test a centered and offset press, all four heads, different sizes, release and slow-motion replay. Pause after the first damage, release, then press again. Measure drift, tilt and time to rest after placing, dragging and rotating. Check for early motion, tunneling, overlapping parts, endless jitter and repeated sounds. Verify selection, duplication, deletion, undo, redo, saved scenes and shared links.
- Add physics, audio and browser coverage. Update catalogue expectations and any object count in the README. `tests/assets.test.ts` checks the new model, sounds and broken pieces, and lists the objects whose pieces are cut in the game. Run `pnpm test`, `pnpm build` and relevant Playwright tests, such as `pnpm exec playwright test tests/sandbox.browser.ts`.
- Run `pnpm calibrate`. It crushes every object at several sizes, speeds, forces, heads and fixtures, and lists what moved from [the baseline](../tests/calibration.json). Only the object you worked on should move. Once the new numbers look right, accept them with `pnpm calibrate --update`.
- Check loading cost and GLB size. Run the [performance checks](#performance-checks) below. Capture the actual game and listen to a press cycle. Link the source and model in the tracker. Keep review captures under `.previews/<id>/`, outside version control. Add remaining limitations below and distinguish tested changes from a published release.
- Show matched before and after **game** views and a slow-motion crush with sound. `pnpm film <id> --slow` makes one video per head in `.previews/<id>/film/`. Leave out `--slow` for normal speed. The recorder doesn't run in real time, so measure stutter separately. Commit each approved object separately when authorized.

### Performance checks

1. Run `pnpm benchmark:scenes --objects ball-1 ball-4`, replacing `ball` with the catalogue ID. Compare production builds on the same idle machine at the same quality. Repeat close results. Run affected [presets](scene-performance.md) too. Side-by-side copies and stacks stress different contacts.
2. Check **simulation speed** alongside FPS. At 60 FPS the [clock](../src/simulation/SimulationClock.ts) needs two 120 Hz ticks within 12 ms. A tick just over 6 ms can halve simulation speed. Compare median and p95 tick times and inspect the worst frame for one-off stalls. A high `worldPct` points to Rapier. High `other` means callback work outside physics, excluding asynchronous GPU time. For that, run `pnpm benchmark:render ball`, which also times presets.
3. Compare end gap, damage, fragments and timeouts. Four copies share force and may never break. Repeat with `--half-size` and verify fracture. The benchmark ends on the downstroke. Check release, bounce and time to rest separately. Use `pnpm benchmark --eight-balls` for a repeatable stack or `pnpm benchmark --shells` for cans and bottles.
4. Keep visual detail independent of collision density. Preserve contacts at sharp tools and folds. Changing lattice spacing changes stiffness, and cutting solver passes can let the plate through small objects. Test small, default and enlarged sizes under full force, then check impacts and stacked objects before accepting calibration changes.

## Known limitations

- **Rainbow clay.** The edges curl up slightly after release. A block pressed on its side can take several seconds to settle.
- **Ball.** The cone can sink into an off-centre ball. A half-size ball can roll out even under a centred point. Small balls shake a little under the wedge.
- **Cardboard box.** The point folds the lid near the seam. Deep strokes far off centre can still cross the lid.
- **Shiba.** Narrow heads can tip it over, and it doesn't get up again.
- **Spring.** A hard or long press with the cylinder can drive the crown inside and tip the spring over or leave the crown hooked. From about 1.5 times size, the cone and cylinder pass down the middle without pressing.
- **Plastic bottle.** An off-centre wedge can push it aside without crushing it.
- **Tile and laptop.** The flat head hides the break until it rises. A second stroke with a narrow head in the same place does little, because the first pushed the pieces aside. Some pieces slide off the bed at larger sizes.
- **Soap bar.** At real hardness, the flat plate stops about halfway through a bar of size 1 and never marks one of 1.25 or more. Several bars side by side share the force and resist it too. A bar gives way at its fourth separate mark.
- **Egg.** The white is a flat effect that can overlap loose shell and doesn't flow around obstacles.
- **Toothpaste tube.** The ribbon follows the nozzle and curves onto the bed. It has no collision shape, so it can overlap other objects or fixtures and hang over the edge.
- **Paint tubes.** Paint flows around the tubes but ignores other objects, and falls through them. Only the flat plate picks up paint. It can transfer colour to another wet patch within reach. Paint squeezed out beside the bed or pushed over its edge disappears. Tubes in a fixture still pour onto the bed below. From about size 1.1, the set is wider than the bed. Four sets at once run at about a quarter of full speed.
- **Mechanical keyboard.** Switches under the tool look undamaged once it lifts. The case only snaps along its three cuts, so the crease can be a few centimetres from an off-centre tool. At size 2 it is wider than the press frame.
- **Toy car.** The seats, trim and lamps bend with the body and have no collision shapes of their own, so some red shows through a flattened roof. A narrow head on the bonnet or the boot can push the car aside instead of crushing it. At size 1.5 and above, wheels and glass fall off the bed.
- **Alarm clock.** Each mainspring gets flattened as one coil and never unwinds. A narrow head well off centre can push the clock aside after it opens, or miss it altogether. Pieces can land face down, so the dial doesn't always show its numbers. At size 1.75 and above it is taller than the open press.
- **Lava lamp.** The falling liquid runs over the base but passes through other objects, shards and wax. The puddle has no collision shape and flows under obstacles, not around them. A press head doesn't push it aside. A tilted lamp shows no air gap. A wedge far off centre can tip the lamp over without breaking it. Only the flat plate reaches the cap and all of the wax. At size 1.5 and above it is taller than the open press.
- **Crayon bundle.** A flat plate can hide the breaks until it lifts. Loose ends can break again. Flattened wax spreads up to a limit along the original compression plane. The torn paper and fine crumbs have no collision shapes.
