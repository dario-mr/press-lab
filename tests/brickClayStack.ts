import type { SharedScene } from '../src/simulation/sharedScene'

const upright = { x: 0, y: 0, z: 0, w: 1 }

/** Clay between two bricks, whose debris stays in contact with the clay. */
export const brickClayStack: SharedScene = {
  head: 'flat', fixture: 'none', speed: 0.3, force: 2500,
  pieces: [
    { id: 'brick', scale: 0.75, pose: { position: { x: 0, y: 0.18, z: 0 }, orientation: upright } },
    { id: 'clay', scale: 0.6, pose: { position: { x: 0, y: 0.5922, z: 0 }, orientation: upright } },
    { id: 'brick', scale: 0.75, pose: { position: { x: 0, y: 1.0044, z: 0 }, orientation: upright } },
  ],
}
