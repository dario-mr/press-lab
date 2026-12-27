# Press Lab

[Try Press Lab in your browser](https://dario-mr.github.io/press-lab/)

Press Lab is a hydraulic press in your browser. Pile things up on the bed, bring the ram down and watch them crack, crumple or burst. Then rewind and do it again.

![Watermelons bursting under the hydraulic press in Press Lab](docs/press-lab.png)

## Features

- **Crushable objects**, from cans and bricks to eggs, watermelons and laptops, each failing in its own way: shattering, crumpling, splintering, tearing or bursting.
- **Configurable press:** ram speed, force limit, four heads and three bed fixtures.
- **Slow motion and replay** of the last crush from any angle.
- **Scene building** with snapping, stacking, undo and redo, and scenes saved in your browser.
- **Spatial audio** and particle effects.

## Shortcuts

| Action | Shortcut |
| --- | --- |
| Open the shortcut guide | **?** |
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

## Saving and sharing

**Scenes** saves the current state on this device, including damage and debris. **Share** copies a link that rebuilds the setup before crushing. **Replay** shows the last crush in slow motion and then returns to your current scene.

**Reset press** raises the ram. **Restore object** replaces the selected damaged object at its last placed position, rotation and size, resting on whatever is below. **Clear scene** removes the objects and residue and raises the ram.

## Run locally

Use node and pnpm. Run these commands from the project directory, then open the URL printed by Vite.

```sh
pnpm install
pnpm dev
```

Run `pnpm test` for type checks and unit tests, or `pnpm build` to build the site into `dist/`. `pnpm test:performance` checks solver times, and `pnpm test:soak` looks for leaks over a long session.

After a change to physics or rendering, `pnpm calibrate` lists how each object's crush moved from the recorded baseline, and `pnpm capture` photographs a crush at six fixed moments. `pnpm film <object>` films it with sound under each press head. Add `--slow` for half speed. It needs [ffmpeg](https://ffmpeg.org).

Built with React, TypeScript, Three.js and Rapier.
