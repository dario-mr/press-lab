# Scene presets

Give players a ready-to-press experiment they can load, crush, rewind and redesign. The first release includes 12 built-in setups using existing objects. Each step below can be implemented and verified separately.

## Preparing presets for fast loading

Run `pnpm bake:presets` after changing soft-body presets, their physics or the Rapier version. Commit the generated `.bin` files in `src/presets/` with the changes. The script runs the simulation to rest and compresses the scene metadata and Rapier snapshot together.

Opening the gallery starts downloading these snapshots. Opening or restarting a preset restores a fresh world from the cached snapshot. Rigid setups settle locally, as do soft-body setups if a download fails. Shared links still use their own object placements.

## First release

The [preset catalogue](../src/presets/catalogue.ts) defines the layouts and press settings. Use the last column to check the results after changing object geometry or material behavior.

| Category | Preset | Starting setup | What to watch for |
| --- | --- | --- | --- |
| Satisfying | Rainbow Sandwich | Stack three six-layer rainbow clay blocks under the flat head. | The colored layers spread sideways and stay flattened after release. |
| Satisfying | Accordion | Stack two empty cans vertically under the flat head. | The cans buckle in stages while the stack stays under the plate. |
| Satisfying | Wax Factory | Lay crayon bundles side by side under the flat head. | The wrappers break and colored wax flakes spread across the bed. |
| Chaos | Bottle Pyramid | Layer six horizontal glass bottles in rows of three, two and one between two low brick stops. | The stack holds until contact, then glass breaks in a cascade. |
| Chaos | Payday | Fit three piggy banks under the flat head. | All three banks crack and spill coins. |
| Chaos | Monday Morning | Group a laptop, keyboard, mug and alarm clock within the press footprint. | Keycaps, ceramic shards and clock parts are visible in replay. |
| Experiments | Glass vs Plastic | Match the heights of an upright glass bottle and a plastic bottle under the flat head. | Both touch the plate together so players can compare shattering with buckling. |
| Experiments | Jawbreaker | Center a geode in the V-block beneath the wedge. | The split exposes the crystal interior. |
| Experiments | Double Trouble | Place a watermelon between the point and the spike bed. | Slow replay makes it possible to spot where the rind breaks first. |
| Challenges | Save the Egg | Center the wedge over a brick bridge with an egg underneath. | Can you crack the bridge and keep the egg intact? |
| Challenges | Precision Strike | Line up three glass bottles with the point over the middle one. | Can you break only the middle bottle? |
| Challenges | Safe Parking | Aim the point at a wooden crate spanning two brick supports above a toy car. | Can you collapse the crate without damaging the car? |

Challenges are self-directed. Show the objective on the card and let players inspect the result in replay. Leave automatic scoring, medals and force budgets for a later release.

## Implementation steps

### 1. Prove the loading path with Jawbreaker

Open **Scenes → Presets** and choose **Jawbreaker** to test the loading path.

- [x] Define a read-only preset catalogue under `src/presets/`. Each entry has a unique ID, name, teaser or challenge objective, category, thumbnail path and [SharedScene](../src/simulation/sharedScene.ts) setup.
- [x] Author Jawbreaker first. Its single object, wedge and V-block exercise both equipment choices without a complex stack.
- [x] Reuse [SceneControls](../src/ui/SceneControls.tsx) asset loading and [PressSimulation.loadSharedScene](../src/simulation/PressSimulation.ts). Keep the existing checks for placement, replay, press motion and edits made while assets load.
- [x] Test loading over a damaged, dirty scene. Verify a clean bed, raised ram, correct settings and no automatic press motion. One Undo restores the previous scene, including residue. Redo restores the preset. A failed or superseded load leaves the current scene untouched.

### 2. Make presets playable from Scenes

- [x] Add **Presets** and **My scenes** tabs to the Scenes dialog. Keep local save, load and delete actions in My scenes. Keep **Share setup** in the dialog header, accessible from either tab.
- [x] Show cards with an intact scene thumbnail, name and short teaser. Add **All** and the four category filters. Use Jawbreaker to test the full interaction before adding the rest.
- [x] Selecting a card loads the setup and closes the dialog on success. Keep the dialog open and show a useful error if loading fails.
- [x] Verify keyboard selection, focus after closing, touch interaction and a narrow mobile layout.

### 3. Build and tune the remaining 11 setups

- [x] Add the three Satisfying setups, then Glass vs Plastic and Double Trouble.
- [x] Add the three Chaos setups. Check Bottle Pyramid for rolling before contact and Monday Morning for clearance and replay performance.
- [x] Add the three Challenges. Demonstrate at least one successful attempt and one failure for each using the available controls and editable objects.
- [x] Test every setup from a fresh load. Check stability before contact, run a full crush and inspect the result against the table. Automate stable checks such as initial placement and expected damage. Review visual effects and replay by eye.
- [x] Capture each intact setup with the game renderer after tuning. Use consistent framing and make sure the important objects are recognizable at card size.

#### Challenge playtest notes

- **Save the Egg** and **Safe Parking** reward a short stroke. Stop just after the bridge cracks or the crate starts to split. In the [simulation tests](../tests/presets.test.ts), stopping 12 ticks after the first damage leaves the egg or car intact. Lowering again breaks it.
- **Precision Strike** breaks only the middle bottle with the point. Switch to the flat head to break all three.

### 4. Support repeat attempts and remixes

- [x] Add **Restart preset** while a preset is active. Reload its original objects and press settings as one undoable edit. Keep **Reset press** limited to raising the ram.
- [x] Keep Restart available after edits and crushing. Clear the active preset when loading a saved scene or shared link, clearing the bed or navigating undo/redo history. Selecting another preset replaces it.
- [x] Place **Surprise me** beside preset search as a shuffle icon. Pick from the current search and category and avoid an immediate repeat when there are alternatives.
- [x] Show only the preset name and restart arrow opposite Snap during preset sessions. Keep the name informational.
- [x] Verify players can edit a preset and save a personal copy without changing the built-in version. Local saves retain damage and residue. Share links reproduce the edited starting setup and press settings, excluding damage, residue and recorded playback.

### 5. Release checks

The [simulation tests](../tests/presets.test.ts) cover link round-trips and the [browser tests](../tests/sandbox.browser.ts) cover the gallery and preset controls. The production preview passed the desktop and emulated touch checks in Chromium.

- [x] Verify all 12 entries have distinct IDs, working thumbnails and shareable setups. Round-trip each through the existing link encoder and decoder, allowing for pose rounding.
- [x] Run the simulation and browser tests. Smoke-test loading, crushing, replay, restarting, undoing and sharing on desktop and touch layouts.
- [x] Document the controls in the [README](../README.md) and update the [feature tracker](feature-tracker.md) as testing and release are completed.

## Later preset ideas

These four proposals are candidates for the next release. Playtest each setup before adding it to the gallery.

| Category | Preset | Starting setup | What to watch for |
| --- | --- | --- | --- |
| Chaos | Disco Inferno | Center a disco ball between two upright lava lamps under the flat head. Adjust the scales so the lamps and ball reach the plate together. | Can you catch the mirror tiles scattering through the glowing wax in slow motion? |
| Satisfying | Mint Condition | Lay four small toothpaste tubes flat in a pinwheel, with their nozzles pointing toward different edges of the bed. Lower the flat head slowly. | Look for four distinct ribbons of paste. Rotate the tubes to change the pattern. |
| Challenges | Nested Destruction | Stand a set of nesting dolls in the center of the bed. Use the flat head at low speed. | Can you split each shell in turn and stop with the smallest doll intact? Check the final shell in replay. |
| Experiments | The Weakest Link | Stack a clay brick, a block of rainbow clay and a second brick under the flat head. Predict which layer will give way first. | Watch for the first permanent deformation or crack. Swap the middle and top layers and repeat at the same speed and force. |
