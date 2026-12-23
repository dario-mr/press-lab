# Remastering an existing Press Lab object

> Remaster the watermelon following [the remaster workflow](remastering-objects.md) and [tracker](remaster-tracker.md). Show me the current game and proposed Blender renders side by side. Stop for review before integration.

Substitute any tracker entry. Work on one object at a time. Use the [object guide](adding-objects.md) for Blender commands, asset loading, physics, audio and test commands. Keep the existing catalogue ID and replace obsolete assets, code and tests when integrating. The project does not maintain migrations for older saved scenes.

## 1. Capture the baseline

- Find the object by ID in [workpieceDefinitions.ts](../src/objects/workpieceDefinitions.ts). Trace the visible model, collision shape, fracture or deformation code, sounds and tests. An existing GLB may only need a material pass.
- Capture the current game at rest, first contact, maximum compression and after release. Record the camera, size, press head, offset and playback speed so the comparison is repeatable. Keep captures under `.previews/<id>/` outside version control.
- Compare real intact and broken specimens, dimensions and press footage. Identify what should stay, what looks wrong and what the player should see and hear at each stage. Put the findings and a specific acceptance check in the tracker.
- Choose the smallest useful intervention. Keep a working model, refine its finish, rebuild selected parts or replace the asset. If the audit finds nothing worth changing, show the evidence and propose keeping it.

## 2. Review the design before integration

Use the existing model where useful. Keep a reproducible Blender generator or editable source for new geometry. Design the inside alongside the silhouette. Show wall thickness, hidden parts and a representative broken face. Decide which parts need independent bodies and which details can be visual effects.

Show the current in-game view alongside the proposed Blender render at a similar angle and scale. Include a profile, close-up and cutaway or compressed view where useful. Label studio renders clearly. Explain what will be simulated, what will be approximated and what still needs an in-game check.

**Pause for approval before replacing runtime assets or changing game behavior**, unless the user requested end-to-end work. Record the decision and next action in the tracker.

## 3. Build materials that survive the crush

| Symptom | What to try | How to check |
| --- | --- | --- |
| Stone, wood or fruit looks uniformly noisy | Start with real surface references. Combine broad colour variation, medium features such as pits or fibres, and fine grain. Use procedural detail selectively. | At normal zoom the material should still be identifiable. Zoom in to check repetition, speckle and scale. |
| The approved render looks right but the game version looks like painted noise | Don't rewrite the Blender shader as runtime noise. Bake its colour and relief into seamless tiles, as for the [concrete block](../scripts/preview/concrete.py), or use photographs, as for the [clay brick](../scripts/preview/clay_textures.py). Keep runtime noise for broad, faint variation. | Put the game view beside the approved render at the same angle. Check the tiles for border lines and visible repeats. |
| A textured surface looks painted flat | Use aligned colour and normal maps. Use sRGB for base colour and linear data for normals, roughness and occlusion. Keep studio highlights out of the colour map. | Rotate the object under workshop lights. Relief should respond to the light and highlights should move. |
| Seams, stretched grain or patterns that slide during fracture | Use UVs for labels and directional artwork. For irregular stone, blend projections from three axes in the intact object's coordinate frame. Preserve rest positions and rotate the lighting frame with each piece. | Compare intact, resized, rotated and separated pieces. Check the thumbnail and placement ghost too. |
| Broken pieces reveal blank caps | Carry material layers through every cut. Give fresh breaks their own roughness, colour and relief. | Stop after the first split, then crush further and inspect secondary faces. |
| Transparent materials disappear against the bed | Check thickness, edge highlights, internal detail and the contrast of fresh breaks. | Compare normal and close views against both the bright bed and dark workshop walls. |

The [geode rind](../src/rendering/geodeRind.ts) combines [Rock 06](https://polyhaven.com/a/rock_06) relief and weathering with [Rock 05](https://polyhaven.com/a/rock_05) mineral detail. The [ice material](../src/rendering/ice.ts) shows how to distinguish intact skin, spreading cracks and fresh breaks. Cosmetic cracks can diverge from physical cuts. Inspect the transition frame by frame.

For downloaded models and textures, verify redistribution and editing rights. Record creator, URL, licence and edits with the asset or in the tracker. Prefer CC0 where practical. Keep runtime files local, compress maps and check the download and frame-time cost before increasing resolution.

## 4. Integrate and test the behavior

- Preserve convincing physics. Match the collision shape to the visible support points. For a flat-footed object, try a level support face before increasing damping. The [piggy bank](../src/objects/piggyBank.ts) uses one face through the four foot centres while intact. Keep the fragment hulls independent.
- Measure peak drift, tilt and time to sleep after placing, dragging and rotating. Check deliberate rolling and rebound still work. Test at different sizes. See the [piggy bank regression test](../tests/piggyBank.test.ts).
- Test flat, point, wedge and cylinder heads, centered and offset. Pause after initial damage, release, then resume. Look for premature breakup, upward launches, trapped pieces shaking, clipping and debris that never settles.
- Audition the full cycle with the motor at normal speed and in slow motion. Preserve good recordings. Prefer verified, publicly downloadable CC0 recordings for replacements and omit CC0 audio credits. A recording containing several bounces can chirp when retriggered. Use short single impacts, suppress weak contacts, limit pitch variation and space out repeats. Check that the pile goes quiet.
- Follow [integration and verification](adding-objects.md#3-integrate-the-visible-model-and-physics). Rebuild the thumbnail, inspect the diff, test editing, saving, sharing and replay, and compare performance with one and several copies. Add regression tests for the observed failure. Run the unit suite, build and relevant browser tests.

## 5. Show the result and hand it off

Show matched before and after **game** views and a slow-motion crush with sound. Include measured improvements, remaining limitations and test results. Update the tracker with the source, runtime assets and next action. Keep review media out of Git. Commit each approved remaster separately when authorized, then record the commit before moving on.

For a new session, read the tracker first. Resume the active row at its recorded step, check the working tree and preserve unrelated edits. If approval is pending, show the review material or regenerate it from the documented source.
