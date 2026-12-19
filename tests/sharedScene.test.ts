import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { decodeScene, encodeScene } from '../src/simulation/sharedScene'

let sim: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { sim = new PressSimulation('empty') })
afterEach(() => sim.dispose())

it('rebuilds a shared setup from its link code as one undoable edit', async () => {
  sim.setHead('wedge')
  const tile = sim.spawn('tile', { x: 0.3, z: 0 })!
  sim.spawn('brick', { stackOn: tile.id })
  sim.setSpeed(0.3)
  const shared = sim.shareScene()
  const code = await encodeScene(shared)
  expect(code.length).toBeLessThan(400)

  const other = new PressSimulation('empty')
  try {
    expect(other.loadSharedScene((await decodeScene(code))!)).toBe(true)
    const rebuilt = other.shareScene()
    expect(rebuilt.head).toBe('wedge')
    expect(rebuilt.speed).toBeCloseTo(0.3)
    expect(rebuilt.pieces.map(piece => [piece.id, piece.variant])).toEqual(shared.pieces.map(piece => [piece.id, piece.variant]))
    rebuilt.pieces.forEach((piece, i) => expect(piece.pose.position.y).toBeCloseTo(shared.pieces[i].pose.position.y, 3))
    other.travelHistory('undo')
    expect(other.workpieces.size).toBe(0)
  } finally {
    other.dispose()
  }
})

it('rejects malformed or out-of-range link codes', async () => {
  expect(await decodeScene('not a scene')).toBeUndefined()
  const scene = sim.shareScene()
  const bad = await encodeScene({ ...scene, pieces: [{ id: 'tile', scale: 9, variant: 0, pose: { position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }] })
  expect(await decodeScene(bad)).toBeUndefined()
})
