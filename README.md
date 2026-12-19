# Press Lab

[Try Press Lab in your browser](https://dario-mr.github.io/press-lab/)

Press Lab is a 3D hydraulic press simulator. Stack a brick on a soda can, adjust the press speed and force, then watch the can buckle in slow motion. Save scenes in your browser or restore a damaged object to try again.

![Watermelons bursting under the hydraulic press in Press Lab](docs/press-lab.png)

## Features

- **18 objects to crush:** aluminium can, rubber ball, clay brick, sponge, spring, plastic bottle, ceramic tile, glass bottle, wooden crate, cardboard box, watermelon, egg, light bulb, ceramic mug, apple, laptop, concrete block and a rubber Shiba.
- **Materials that fail their own way:** brittle objects crack and send fragments flying, metal crumples and keeps its creases, wood splinters, cardboard tears, fruit bursts with juice, and rubber and sponge spring back.
- **Press control:** lower and raise the ram by hand, set its speed and force limit, and fit a flat, pointed, wedge or cylindrical head. Sharper heads break brittle objects at lower force.
- **Slow motion and replay:** run the simulation at ½× or ¼× speed, or replay the last crush at ¼× while you move the camera around it.
- **Scene building:** drag objects onto the bed, stack them, snap them to centres and edges, and move, rotate, resize or duplicate one object or a group.
- **History and saving:** undo and redo edits and press strokes, save and load scenes in your browser, and restore a damaged object where it was placed.
- **Sound and effects:** spatial audio with hydraulic strain under load, plus dust, chips, splinters, glass dust and sparks.

## Shortcuts

| Action | Shortcut |
| --- | --- |
| Lower or raise the press | Hold **↓** or **↑** |
| Move, rotate or resize the selected object | **G**, **R**, **S** |
| Select several objects | **Shift**-click |
| Duplicate the selection | **Ctrl/Cmd+D** |
| Delete the selection | **Delete** or **Backspace** |
| Deselect or cancel a move | **Esc** |
| Undo | **Ctrl/Cmd+Z** |
| Redo | **Ctrl/Cmd+Shift+Z** or **Ctrl/Cmd+Y** |
| Orbit, pan and zoom the camera | Left-drag, right-drag, scroll |
| Focus the camera on an object | Double-click it |
| Reset the camera | **0** |

On touch screens, hold a catalogue item to drag it onto the bed, drag with one finger to orbit, and pinch to zoom.

## Run locally

Use Node.js LTS and pnpm. Run these commands from the project directory, then open the URL printed by Vite.

```sh
pnpm install
pnpm dev
```

Run `pnpm test` for type checks and unit tests, or `pnpm build` to build the site into `dist/`.

Built with React, TypeScript, Three.js and Rapier.
