# Press Lab

A hydraulic press in your browser. Pile things up on the bed, bring the ram down and watch them crack, crumple or burst. Then rewind and do it again.

**[Play Press Lab](https://press-lab.dariolab.com/)**

![A mug, a rubber dog and an egg under the hydraulic press, with a bottle and a light bulb already shattered](docs/press-lab.png)

## Game modes

- **Sandbox**: crush anything from eggs to laptops. Swap press heads and fixtures, load a preset, save your scenes or share a setup as a link.
- **Campaign**: break the targets, spare what's protected and earn stars.

Press **?** in the game for keyboard shortcuts.

## Run locally

Needs Node and pnpm.

```sh
pnpm install
pnpm dev
```

Built with React, TypeScript, Three.js and Rapier. See the [architecture](docs/architecture.md), [how to add an object](docs/adding-objects.md) and the [roadmap](docs/roadmap.md).
