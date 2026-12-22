# Adding an object to Press Lab

For an existing catalogue object, use the [remaster workflow](remastering-objects.md) and [remaster tracker](remaster-tracker.md). The [material checks](remastering-objects.md#3-build-materials-that-survive-the-crush) also apply to new objects.

> Follow the Press Lab object workflow to add **[object]**. Use the tracker description, show me Blender renders first, then integrate the approved design with physics and recorded sound effects.

For an uninterrupted run, ask for **end-to-end integration**. Inspect the renders during development and include them with the final result. When a preview is requested before integration, stop after step 2 for feedback.

## 1. Define the crush

Read the [tracker](crushable-objects.md) and pick a similar existing object. Describe what should happen at rest, on first contact, under increasing pressure and after release. Decide which parts can move independently, what the inside looks like, and what should make sound. Turn those observations into test cases.

Gather reference views and real dimensions. Keep proportions consistent as you choose a size for the press bed. Record the creator, source URL, license and edits for external model assets. Check that the license permits edits and redistribution of the files in this public repository.

## 2. Make and review the model

Use Blender for repeatable geometry, bevels, materials and cleanup. For complex shapes, consider a licensed model or scan. Keep the editable source or generator. Show a normal view, face or profile, and close-up. Check the silhouette, surface detail, seams and exposed interiors. Refine the renders before exporting.

The [poker chip generator](../scripts/preview/poker_chips.py) is a working example. From the repository root on macOS, these commands regenerate its studio renders in the ignored `.previews/poker-chips/` directory and game asset respectively. Use a separate script and output paths for a new object.

```sh
BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
"$BLENDER" -b --factory-startup --python-exit-code 1 -P scripts/preview/poker_chips.py
"$BLENDER" -b --factory-startup --python-exit-code 1 -P scripts/preview/poker_chips.py -- --export-chip
```

For a hollow object with loose contents, see the [piggy bank generator](../scripts/preview/piggy_bank.py). Run it with the same Blender command, replacing the script path. Omit the export flag for four studio views including a head-on close-up in `.previews/piggy-bank/`. Append `-- --export` to rebuild both `piggy-bank.glb` and `piggy-bank.json` in `src/assets/models/`. Keep the two outputs together. Each GLB node has a piece number matching a collision hull in the JSON file. The cut surfaces are hidden until fracture. The press head affects contact, timing and motion, while all heads use the same cuts.

For staged crushing, run the [geode generator](../scripts/preview/geode.py) with the same Blender command. It renders to `.previews/geode/` by default. Append `-- --export` to rebuild the GLB and collision JSON together. The game uses a lighter crystal mesh and vertex colors. Each numbered mesh is one of the smallest chunks. [geode.ts](../src/objects/geode.ts) groups those chunks into larger pieces. Keep the order of the meshes, hulls and fracture tree leaves aligned. Test stopping immediately after the first split, then lowering the plate again.

For nested objects, see the [doll generator](../scripts/preview/matryoshka.py). Make `rsvg-convert` available on PATH for the painted textures. Run the Blender command with that script for studio views in `.previews/matryoshka/` or append `-- --export` to rebuild `dolls.glb` and `dolls.json`. [The fracture tree](../src/objects/dolls.ts) releases one intact child with each shell. Test stopping and resuming at every reveal.

## 3. Integrate the visible model and physics

- Export a lightweight GLB to `src/assets/models/`. Use Y up, long side along X, metallic-roughness materials and baked artwork without studio lighting. Register it in [workpieceAssets.ts](../src/rendering/workpieceAssets.ts). This loader merges meshes, so preserve part boundaries or load a reusable part separately.
- Define dimensions, mass, pose, material, appearance and catalogue label in [workpieceDefinitions.ts](../src/objects/workpieceDefinitions.ts). Choose rigid bodies for loose parts, thin shells for folding, or volumetric bodies for compression. Check [colliders.ts](../src/objects/colliders.ts) and [workpiecePhysics.ts](../src/objects/workpiecePhysics.ts). For brittle objects, also design the fracture pattern and newly exposed surfaces.
- For a stack, reuse [stackParts.ts](../src/objects/stackParts.ts) so the thumbnail, placement ghost and physical layout agree. Create one body per loose piece. Keep the drop as one undoable edit. Restore individual pieces without expanding them again.
- Run `pnpm bake` and inspect the thumbnail. Check the diff for incidental changes to other thumbnails. Compare the model in the workshop at normal zoom and close up. Check contact alignment, shadows, texture stretching and the underside.

## 4. Add recorded sound

Prefer real CC0 recordings with public, account-free downloads. Verify the license on each sound page, test the direct download signed out and audition the clips. Keep the audio local and omit credits for CC0 sounds.

Put numbered MP3 variants in `src/assets/audio/`, such as `poker-clink-1.mp3`. [SoundEngine.ts](../src/audio/SoundEngine.ts) groups them by removing the numeric suffix, picks a random clip and skips leading silence. Map events to groups in [soundPalette.ts](../src/audio/soundPalette.ts). Tune gain, playback rate and cooldown against the motor. Use [soundEvents.ts](../src/simulation/soundEvents.ts) for new physics triggers. Check that a burst plays once and a resting pile stays quiet.

## 5. Verify and record the result

- Test a centered and offset press, different heads, release and slow-motion replay. Check for early motion, tunneling, overlapping parts, endless jitter and repeated sounds. Verify selection, duplication, deletion, undo, redo, saved scenes and shared links.
- Add physics, audio and browser coverage. Update catalogue expectations and any object count in the README. Run `pnpm test`, `pnpm build` and relevant Playwright tests, such as `pnpm exec playwright test tests/sandbox.browser.ts`.
- Check loading cost, GLB size and frame time with one object and several copies. Capture the actual game and listen to a press cycle. Link the source and model in the tracker. Keep review captures outside version control. Record remaining limitations and distinguish tested changes from a published release.
