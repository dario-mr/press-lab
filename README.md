# Press Lab

[Try Press Lab in your browser](https://dario-mr.github.io/press-lab/)

Press Lab is a hydraulic press in your browser. Pile things up on the bed, bring the ram down and watch them crack, crumple or burst. Then rewind and do it again.

![Watermelons bursting under the hydraulic press in Press Lab](docs/press-lab.png)

## Features

- **Crushable objects**, from cans and bricks to eggs, watermelons and laptops, each failing in its own way: shattering, crumpling, splintering, tearing or bursting.
- **Configurable press:** ram speed, force limit, four heads and three bed fixtures.
- **Replay** with frame stepping, slow motion through the aftermath of a break and a camera that follows a fragment.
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

## Saving and sharing

**Scenes** saves the current state on this device, including damage and debris. **Copy link** in the same window shares the setup as it was before crushing. Replay pauses on the last frame. Press **Play** to watch it again or **Exit replay** to return to your scene.

**Reset press** raises the ram. **Restore object** replaces the selected damaged object at its last placed position, rotation and size, resting on whatever is below. **Remove all** clears the objects and residue and raises the ram.

## Run locally

Use node and pnpm. Run these commands from the project directory, then open the URL printed by Vite.

```sh
pnpm install
pnpm dev
```

Run `pnpm test` for type checks and unit tests, or `pnpm build` to build the site into `dist/`. `pnpm test:performance` checks solver times, and `pnpm test:soak` looks for leaks over a long session.

After a change to physics or rendering, `pnpm calibrate` lists how each object's crush moved from the recorded baseline, and `pnpm capture` photographs a crush at six fixed moments. `pnpm film <object>` films it with sound under each press head. Add `--slow` for half speed. It needs [ffmpeg](https://ffmpeg.org).

Built with React, TypeScript, Three.js and Rapier.
