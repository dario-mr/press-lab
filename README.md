# Press Lab

[Try Press Lab in your browser](https://press-lab.dariolab.com/)

Press Lab is a hydraulic press in your browser. Pile things up on the bed, bring the ram down and watch them crack, crumple or burst. Then rewind and do it again.

![Watermelons bursting under the hydraulic press in Press Lab](docs/press-lab.png)

Choose **Sandbox** for free play or **Campaign** for chapter-based assignments. Select the Press Lab mark at the top left to return to the menu and change modes. Shared scene links open directly in Sandbox. Each mode has its own address, `/sandbox` or `/campaign`, and so does each level, such as `/campaign/save-the-egg`. You can bookmark them and use the browser's Back and Forward buttons.

## Features

- **Crushable objects**, from cans and bricks to eggs, watermelons and laptops, each failing in its own way: shattering, crumpling, splintering, tearing or bursting.
- **Configurable press:** ram speed, force limit, four heads and three bed fixtures.
- **Replay** with frame stepping, slow motion through the aftermath of a break and a camera that follows a fragment.
- [**Scene presets**](#scene-presets) with 33 ready-to-crush setups and one-click restart.
- **Scene building** with snapping, stacking, undo and redo, and scenes saved in your browser.
- [**Persistent mess**](#persistent-mess) that builds up across crushes.
- **Spatial audio** and particle effects.

## Persistent mess

Wax, graphite, wet patches, paint and tiny shards build up alongside juice and dust. Some of the mess sticks to the press head. Once the press stops, **Clean** sends a broom across the bed. The objects and broken pieces stay in place. You can undo cleanup or save a scene with its mess intact.

## Shortcuts

| Action | Shortcut |
| --- | --- |
| Open the shortcut guide | **?**, or **Settings** > **Keyboard shortcuts** |
| Place a catalogue item | Focus its tile, press **Enter**, move with the arrows and press **Enter** again |
| Select the previous or next object | **[** or **]** |
| Move one object with the keyboard | **G**, then **Shift+arrow** to start moving |
| Resize one object with the keyboard | **E**, then **Shift+↑** or **Shift+↓** |
| Lower or raise the press | Hold **↓** or **S** to lower, **↑** or **W** to raise |
| Move, rotate or resize the selected object | **G**, **R**, **E** |
| Select several objects | **Shift**-click |
| Duplicate the selection | **Ctrl/Cmd+D** |
| Delete the selection | **Delete** or **Backspace** |
| Deselect or cancel a move | **Esc** |
| Undo | **Ctrl/Cmd+Z** |
| Redo | **Ctrl/Cmd+Shift+Z** or **Ctrl/Cmd+Y** |
| Orbit, pan and zoom the camera | Left-drag, right-drag, scroll |
| Focus the camera on an object | Double-click it |
| Reset the camera | **0** |

During a placement preview, the arrows move 10 cm at a time. Hold **Shift** for 1 cm steps. Resize previews change in steps of five percentage points. **Enter** applies the edit. **Esc** or **Tab** cancels it.

Hold **Space** or **Enter** on a focused Lower or Raise button. When a slider has keyboard focus, the arrow keys adjust its value. Close Settings to use the press shortcuts again.

On touch screens, hold a catalogue item to drag it onto the bed, drag with one finger to orbit, and pinch to zoom.

## Replay

After stopping the press, choose **Replay** (the circular arrow around a play icon). The sidebar collapses until you exit replay. Press **Space** to play or pause. Drag the timeline to scrub, or click **Contact** (**C**) or **Fracture** (**F**) to jump to the first recorded event of that kind. Use **←** and **→** or the frame buttons to move one frame (1/120 second) at a time without snapping. Rewinding a complex scene can take a moment.

**Auto slow** is on by default. Playback switches to ¼× 0.2 seconds before the first fracture and stays there through the final frame. Choose **Follow fragment** from the camera menu to track a fast-moving piece up close. **Free camera** restores the previous view.

Use the expand icon or **H** to hide the controls. Double-click or press **H** or **Esc** to bring them back. You can drag to orbit while the controls are hidden. With controls visible, **Esc** exits replay.

Replay pauses on the last frame. Press **Play** to watch it again or **Exit replay** to return to your scene.

## Scene presets

Open **Scenes → Presets** to pick one of 33 setups. Try **Bottle Pyramid** for a cascade of glass or **Save the Egg** to see if you can crack a brick bridge without breaking the egg underneath. Lower the press when you’re ready. Loading a preset replaces the current scene in one undoable edit.

Scenes remembers the active tab, filters and scroll position in each list until you reload the page. Search **My scenes** by save name.

Search the catalogue by object name. In **Presets**, search by preset or object name and choose a category to narrow the results. The shuffle icon (**Surprise me**) picks from the visible matches and skips the last preset when there’s another choice.

The badge at the top left of the viewport shows the active preset’s name. You can move, resize or add objects and change the press settings before crushing.

| Action | Result |
| --- | --- |
| **Restart preset** (circular arrow beside the preset name) | Restores the original objects and press settings on a clean bed. |
| **Reset press** (up arrow on the press controls) | Raises the ram and leaves the objects and debris in place. |
| **Undo** immediately after a restart | Brings back the previous scene, including damage and residue. |

Loading a save or link, or clearing the bed, ends the preset session. To start it again, pick the preset from **Scenes**. **Undo** and **Redo** keep the badge in step with the scene: undoing an edit stays in the preset, undoing the load leaves it, and undoing a clear returns to it.

Open **Home → Campaign** to see the eleven assignments, their objectives and your best stars. Win an assignment to unlock the next one. The page opens at the first unfinished assignment, marked **Up next**. To experiment freely with any assignment, choose **Sandbox → Scenes → Presets → Challenges**.

Open **Home → Campaign** and select the trophy to see the six medals. Each ring fills one step at a time, and the object inside gains its color as you progress. Wins can earn several achievements at once, and each one appears briefly on screen when you first earn it. For **Steady Hand**, win five different assignments with one downstroke each. Replaying a recording never adds progress.

Break the targets, release **Lower** before you damage what’s protected, and wait for the debris to settle. Objects and press settings are locked during an attempt. The sidebar shows the goal, your progress and the two bonus stars. After a loss it says what went wrong, and the failed protected object turns red. **Retry** starts over, even in the middle of a replay. **Replay** slows down around the moment that decided the attempt, and **F** jumps to it. A win earns one star. On precision assignments, earn an extra star for using a single downstroke and another for keeping the tool at or above the minimum gap shown in the sidebar. Your best score for each challenge stays in this browser. After a win, **Next** opens the following challenge. The arrow beside the assignment’s name returns to the chapter list. Choose **Home → Sandbox** to return to your previous scene with its undo history and replay.

In **Domino Effect**, tip the first tile with a single downstroke and let the line knock both lava lamps off their stacks. Both must shatter without the wedge touching either lamp. Earn bonus stars for releasing before the last tile tips and keeping at least 60 cm of clearance.

**Questionable Science** adds four experiments. Send a shard 200 cm in The Glass Castle, cover 30% of the bed with wet fruit prints in Smoothie, and mix 200 cm² of green paint in Color Bomb. The panel tracks your best result as the scene settles. In The Weakest Link, choose the layer you think will fracture first. Your choice locks on the first downstroke.

## Saving and sharing

Open **Scenes → My scenes** and name the **Current scene** tile to save a personal copy on this device, including damage and debris. Saving or overwriting a scene updates its preview. Your edits leave the built-in preset unchanged.

**Scenes → Share setup** copies a link to the edited starting setup, including object positions, sizes, rotations and press settings. The link opens with a clean bed and a raised ram. Damage, residue and replay stay out of the link.

**Restore object** replaces the selected damaged object at its last placed position, rotation and size, resting on whatever is below. **Remove all** clears the objects and residue and raises the ram.

## Run locally

Use node and pnpm. Run these commands from the project directory, then open the URL printed by Vite.

```sh
pnpm install
pnpm dev
```

Run `pnpm test` for type checks and unit tests, or `pnpm build` to build the site into `dist/`. `pnpm test:performance` checks solver times, and `pnpm test:soak` looks for leaks over a long session.

After a change to physics or rendering, `pnpm calibrate` lists how each object's crush moved from the recorded baseline, and `pnpm capture` photographs a crush at six fixed moments. `pnpm film <object>` films it with sound under each press head. Add `--slow` for half speed. It needs [ffmpeg](https://ffmpeg.org).

Built with React, TypeScript, Three.js and Rapier.
