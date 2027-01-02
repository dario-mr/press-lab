# Adding or reworking an object

To rework an object, keep its catalogue ID, run `pnpm capture <id> --as before` first and compare with `pnpm capture <id> --against before` afterwards.

## 1. Define the crush

Start from a similar object. Describe what happens at rest, on first contact, under rising pressure and after release: which parts move on their own, what the inside looks like and what makes sound. Turn that into test cases.

Measure real proportions on photographs from several angles. Written descriptions aren't enough. List the photographs in the generator. Record the creator, source, license and edits of external models or textures inside the file or its generator. Prefer CC0, and check that the license allows edits and redistribution.

## 2. Model it in Blender

- Write a generator in [scripts/preview](../scripts/preview). The header of each one explains how to run it. [Poker chips](../scripts/preview/poker_chips.py) is the simplest, and the [piggy bank](../scripts/preview/piggy_bank.py) exports pieces with matching collision hulls.
- Design the inside with the outside. Render a normal view, a profile, a close-up and a broken face beside the photographs.
- Fix flaws in the model and export again. Don't hide them with code in the game.
- Keep soft shapes smooth, without grooves or creases.
- Export the GLB and its JSON together. Piece numbers must match between meshes, hulls and the fracture tree.

Show the renders beside the current game view and say what will be simulated and what only drawn. **Wait for approval before changing the game**, unless the user asked for end-to-end work.

## 3. Integrate it

- Put the GLB in `src/assets/models/`: Y up, long side along X, no studio lighting in the textures. Register it in [workpieceAssets.ts](../src/rendering/workpieceAssets.ts), which merges meshes.
- Define it in [workpieceDefinitions.ts](../src/objects/workpieceDefinitions.ts). Use rigid bodies for loose parts, thin shells for folding, volumetric bodies for compression and a wire for a coil.
- Keep its special behaviour [out of shared code](architecture.md#behaviour-of-a-single-object). For a stack, reuse [stackParts.ts](../src/objects/stackParts.ts).
- Run `pnpm bake` for the thumbnail, and check that the others didn't change.
- The press model must fill the colliders in [rig.mjs](../src/simulation/rig.mjs), [pressHeads.ts](../src/simulation/pressHeads.ts) and [bedFixtures.ts](../src/simulation/bedFixtures.ts). Change both together.

### Physics problems seen before

| Symptom | Cause and fix |
| --- | --- |
| A soft body trembles under a head, or a small one slips through the plate | The solver stops short of settling. Add `solverPasses` in [materials.ts](../src/objects/materials.ts). |
| A narrow head passes through a soft body | Its tip fits between the contact points. Use a finer contact mesh, then time three copies. |
| Light objects sink into each other or the bed under load | Contacts give in proportion to weight. Raise the mass or break the object sooner. |
| A flat-footed object rocks or creeps | Give it one level support face before raising the damping. |
| Three or more shells are slow under the flat head | Check that they rest without permanent strain, or they keep their heavy mesh. Keep folded ends thicker than twice the particle radius. |
| A flattened shape sinks into the bed | Many thin hulls do that in Rapier. Collide as one hull. |
| Broken pieces look smaller than the whole | Draw them at full size and shrink only their colliders with `pieceScale`. |
| The display never stops after a crush | Contact jitter keeps the bodies awake. Say what counts as rest with `settling`. |
| The frame that breaks an object freezes | Fix the crack when the load sets in and cut the pieces in [workers](../src/rendering/pieceWorker.ts), or cut them in Blender. |
| The first crush after loading stutters | A shader compiled during play. Add the material to the [warm-up](../src/rendering/warmUp.ts). |

### Material problems seen before

| Symptom | Fix |
| --- | --- |
| The game version looks like painted noise | Bake the render's colour and relief into seamless tiles, or use photographs. Keep runtime noise for broad, faint variation. |
| A textured surface looks flat | Use aligned colour and normal maps: sRGB for colour, linear for the rest. Keep highlights out of the colour map. |
| Patterns stretch or slide during fracture | Use UVs for labels. For stone, project from three axes in the intact object's frame. |
| Broken pieces show blank caps | Give fresh breaks their own roughness, colour and relief. |
| Transparent objects disappear against the bed | Check thickness, edge highlights and the contrast of fresh breaks. |
| Colours look paler than in the render | The workshop lamps wash them out. Deepen the paint in the exported model. |

## 4. Add sound

Use real CC0 recordings from public downloads, without credits. Put numbered variants in `src/assets/audio/`, such as `poker-clink-1.mp3`, and map them in [soundPalette.ts](../src/audio/soundPalette.ts).

- Cut a recording to a single impact. Several bounces chirp when retriggered.
- Match pitch to size. A larger object's recording can work when sped up.
- Check that a burst plays once, a resting pile stays quiet and pressing sounds don't play on a fall.
- Listen with the motor running, at normal speed and in slow motion.

## 5. Verify

- Test all four heads, centred and offset, at small, default and large sizes. Stop after the first damage, release and press again. Check replay, undo, duplicates, saved scenes and shared links.
- Add physics, audio and browser tests. Run the [checks](../AGENTS.md#checks). `pnpm calibrate` should only move the object you worked on.
- Time one copy and four with `pnpm benchmark:scenes --objects <id>-1 <id>-4`, then again with `--half-size`. Check that all copies still break. A tick must stay under 6 ms, or the simulation slows down even at 60 FPS.
- Cutting solver passes can let the plate through small objects. Changing the lattice spacing changes stiffness.
- Show before and after game views and a crush with sound from `pnpm film <id> --slow`, which needs [ffmpeg](https://ffmpeg.org).
- Keep captures in `.previews/`, and add remaining limitations below.

## Scene presets

Edit the [catalogue](../src/presets/catalogue.ts). Capture a 540 × 450 thumbnail with the camera at (1.04, 1.71, 5.16), looking at (0, 0.58, 0) with a 21.4° vertical field of view.

After changing a preset with soft bodies, their physics or Rapier, run `pnpm bake:presets` and commit the changed `.bin` files. Presets open from these settled worlds and shared links from the placements, so test both.

## Known limitations

- **Rainbow clay**: the edges curl up after release. A block pressed on its side takes seconds to settle.
- **Ball**: the cone can sink in off centre. Small balls shake under the wedge and can roll out from under the point.
- **Cardboard box**: deep strokes far off centre can cross the lid.
- **Spring**: the cylinder can tip it over or hook the crown. From 1.5 times size, narrow heads pass down the middle.
- **Plastic bottle, toy car and alarm clock**: a narrow head off centre can push them aside.
- **Tile and laptop**: a second stroke in the same place does little, because the first pushed the pieces aside.
- **Soap**: the flat plate stops halfway through a bar of size 1 and never marks one of 1.25 or more.
- **Egg, toothpaste and paint**: what spills out passes through other objects.
- **Paint tubes**: only the flat plate picks up paint. Paint pushed off the bed disappears.
- **Keyboard**: switches under the tool look undamaged. The case only snaps along its three cuts.
- **Toy car**: red shows through a flattened roof.
- **Alarm clock**: the mainsprings never unwind.
- **Lava lamp**: the liquid passes through objects, and the press doesn't push the puddle aside. A wedge far off centre can tip the lamp over unbroken.
- **Crayons**: torn paper and crumbs don't collide.
- **Large sizes**: the clock from 1.75 and the lava lamp from 1.5 are taller than the open press. Paint tubes from 1.1 are wider than the bed.
