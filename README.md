# Press Lab

[Try Press Lab in your browser](https://dario-mr.github.io/press-lab/)

Press Lab is a 3D hydraulic press simulator. Stack a brick on a soda can, adjust the press speed and force, then watch the can buckle in slow motion. Save scenes in your browser or restore a damaged object to try again.

![Watermelons bursting under the hydraulic press in Press Lab](docs/press-lab.png)

## Controls

- Drag an object from the catalogue onto the press bed. Turn on **Snap** to quickly align objects.
- Hold **↓** to lower the press or **↑** to raise it.
- Select an object and press **G** to move, **R** to rotate or **S** to resize.
- Double-click an object to focus the camera. Press **0** to reset the view.

## Run locally

Use Node.js LTS and pnpm. Run these commands from the project directory, then open the URL printed by Vite.

```sh
pnpm install
pnpm dev
```

Run `pnpm test` for type checks and unit tests, or `pnpm build` to build the site into `dist/`.

Built with React, TypeScript, Three.js and Rapier.
