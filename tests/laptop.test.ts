import { init } from '@dimforge/rapier3d-compat'
import { Box3, Quaternion, Vector3 } from 'three'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import modelData from '../src/assets/models/laptop.glb?url&inline'
import { laptopPieces } from '../src/objects/laptop'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

let simulation: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { simulation = new PressSimulation('empty') })
afterEach(() => simulation.dispose())

function place(x = 0, z = 0) {
  const draft = simulation.beginCataloguePlacement('laptop')!
  const pose = simulation.alignDraft(draft, draft.initialPose)
  return simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x, z } })!
}

it('numbers the model nodes in the order of their collision hulls', () => {
  const bytes = Uint8Array.from(atob(modelData.split(',')[1]), char => char.charCodeAt(0))
  const length = new DataView(bytes.buffer).getUint32(12, true)
  const { nodes, meshes, accessors } = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)))
  expect(nodes).toHaveLength(laptopPieces.length)
  for (const { name, mesh, extras } of nodes) {
    const bounds = new Box3()
    for (const { attributes } of meshes[mesh].primitives) {
      const { min, max } = accessors[attributes.POSITION]
      bounds.union(new Box3(new Vector3().fromArray(min), new Vector3().fromArray(max)))
    }
    const { center } = laptopPieces[extras.piece]
    // The heat pipes reach past the board that carries them.
    expect(bounds.getCenter(new Vector3()).distanceTo(center), name).toBeLessThan(0.13)
  }
})

it.each([[0, 0], [0.3, 0.2], [-0.35, -0.3]])('folds, cracks and tears the display, then opens the case in one stroke at %s, %s', (x, z) => {
  const laptop = place(x, z)
  simulation.move('lower')
  const kinds = (kind: string) => laptop.fragments?.filter(f => f.geometry.laptop === kind) ?? []
  const until = (done: () => boolean) => { for (let i = 0; i < 900 && !done(); i++) simulation.advance(fixedStep) }
  const bend = () => new Quaternion().copy(kinds('deck')[0].body.rotation()).angleTo(new Quaternion().copy(kinds('screen')[0].body.rotation()))
  until(() => laptop.fragments !== undefined)
  expect(laptop.fragments).toHaveLength(2)

  until(() => kinds('screen').length > 1)
  expect(bend()).toBeGreaterThan(0.24)
  expect(kinds('deck')).toHaveLength(1)
  // The cracked shell still hangs on the hinge until it reaches the stop.
  until(() => !kinds('screen').some(f => f.geometry.children))
  expect(kinds('screen').length).toBeGreaterThan(20)

  until(() => !kinds('deck').length)
  expect(kinds('case')).toHaveLength(6)
  expect(kinds('key').length).toBeGreaterThan(20)
  expect(kinds('part').length).toBeGreaterThan(10)
  for (let i = 0; i < 300; i++) simulation.advance(fixedStep)
  simulation.move('raise')
  for (let i = 0; i < 900; i++) simulation.advance(fixedStep)
  expect(simulation.running).toBe(false)
  // The sections slide apart far enough to show the batteries.
  const spread = kinds('case').map(({ geometry, body }) => {
    const { x: px, z: pz } = body.translation()
    return Math.hypot(px - x - geometry.center.x, pz - z - geometry.center.z)
  })
  expect(Math.max(...spread)).toBeGreaterThan(0.05)
  simulation.drainSoundEvents()
  for (let i = 0; i < 240; i++) simulation.advance(fixedStep)
  expect(simulation.drainSoundEvents()).toEqual([])
})

it('tears the case into smaller pieces only under a narrow tool', () => {
  const laptop = place()
  laptop.observeCompression(1e5, 1)
  const [deck] = laptop.fragments!
  expect(laptop.splitShard(deck, 1e5)).toBe(false)
  expect(laptop.splitShard(deck, 1e5, 'point')).toBe(true)
  // Losing the board cracks the display with it.
  expect(laptop.fragments!.filter(f => f.geometry.laptop === 'screen').length).toBeGreaterThan(1)
  const section = laptop.fragments!.find(f => f.geometry.laptop === 'case')!
  expect(laptop.splitShard(section, 1e5)).toBe(false)
  expect(laptop.splitShard(section, 1e5, 'point')).toBe(true)
})
