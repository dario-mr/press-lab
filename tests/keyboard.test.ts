import { init } from '@dimforge/rapier3d-compat'
import { Box3, Quaternion, Vector3 } from 'three'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import modelData from '../src/assets/models/keyboard.glb?url&inline'
import { shotsFor } from '../src/audio/soundPalette'
import { flatten } from '../src/objects/cuboidFracture'
import { keyboardPattern, keyboardPieces } from '../src/objects/keyboard'
import { scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { FractureParticles } from '../src/rendering/fractureParticles'
import { occupiedBounds } from '../src/simulation/placement'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'
import type { WorkpieceInstance } from '../src/objects/WorkpieceInstance'

const capCount = 68

let simulation: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { simulation = new PressSimulation('empty') })
afterEach(() => simulation.dispose())

function place(x = 0, z = 0) {
  const draft = simulation.beginCataloguePlacement('keyboard')!
  const pose = simulation.alignDraft(draft, draft.initialPose)
  return simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x, z } })!
}
const run = (ticks: number) => { for (let i = 0; i < ticks; i++) simulation.advance(fixedStep) }
const until = (done: () => boolean) => { for (let i = 0; i < 900 && !done(); i++) simulation.advance(fixedStep) }
const loose = ({ fragments = [] }: WorkpieceInstance) => fragments.filter(f => f.geometry.release && f.geometry.release !== 'inherit')
const halves = ({ fragments = [] }: WorkpieceInstance) => fragments.filter(f => f.geometry.keyboard!.crease)
const bend = (keyboard: WorkpieceInstance) => {
  const [a, b] = halves(keyboard).map(({ body }) => new Quaternion().copy(body.rotation()))
  return a.angleTo(b)
}

it('numbers the model nodes in the order of their collision hulls', () => {
  const bytes = Uint8Array.from(atob(modelData.split(',')[1]), char => char.charCodeAt(0))
  const length = new DataView(bytes.buffer).getUint32(12, true)
  const { nodes, meshes, accessors } = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)))
  expect(nodes).toHaveLength(keyboardPieces.length)
  for (const { name, mesh, extras } of nodes) {
    const bounds = new Box3()
    for (const { attributes } of meshes[mesh].primitives) {
      const { min, max } = accessors[attributes.POSITION]
      bounds.union(new Box3(new Vector3().fromArray(min), new Vector3().fromArray(max)))
    }
    expect(bounds.getCenter(new Vector3()).distanceTo(keyboardPieces[extras.piece].center), name).toBeLessThan(0.03)
  }
})

it('keeps every part, wherever the tool lands', () => {
  // A crease can run through the middle of a wide cap.
  for (const head of ['flat', 'cylinder', 'wedge', 'point'] as const) {
    for (const x of [-0.6, -0.3, 0, 0.152, 0.3, 0.6]) {
      const pattern = keyboardPattern({ head, point: [x, 0.05, 0.1], rotation: [0, 0, 0, 1] }, 0.75)
      const pieces = pattern.flatMap(flatten).filter(cell => !cell.children).map(cell => cell.keyboard!.piece!)
      expect(pieces.sort((a, b) => a - b), `${head} at ${x}`).toEqual(keyboardPieces.map((_, i) => i))
    }
  }
})

it.each([['cylinder', 0, 0, 30, 50], ['wedge', 0.25, 0, 15, 30], ['point', -0.2, 0.08, 10, 25], ['point', 0, 0, 10, 25]] as const)('sheds caps in waves, then folds under the %s at %s, %s', (head, x, z, least, most) => {
  simulation.setHead(head)
  const keyboard = place(x, z)
  run(60)
  expect(keyboard.fragments).toBeUndefined()
  simulation.drainSoundEvents()
  const effects = new FractureParticles()
  const sounds: string[] = []
  const waves: number[] = []
  simulation.move('lower')
  for (let i = 0; i < 540; i++) {
    run(1)
    const folded = halves(keyboard).length > 0
    if (folded && !waves.includes(-1)) waves.push(-1)
    else if (!folded && loose(keyboard).length > (waves.at(-1) ?? 0)) waves.push(loose(keyboard).length)
    sounds.push(...simulation.drainSoundEvents().filter(e => e.kind !== 'impact').flatMap(shotsFor).map(shot => shot.group))
    effects.advance(simulation.workpieces, simulation.plateY, 0, simulation.residue)
    // Caps come off whole. Only the case sheds chips.
    if (!folded) expect(effects.particles).toHaveLength(0)
  }
  expect(waves).toHaveLength(4)
  expect(sounds).toEqual(['keyboard-release', 'keyboard-release', 'keyboard-release', 'keyboard-snap'])
  const chips = effects.particles.length
  expect(chips).toBeGreaterThan(10)
  simulation.move('raise')
  run(900)
  // The outer caps are still on their switches. A tip or an edge only clears the keys around it.
  expect(loose(keyboard).length).toBeGreaterThan(least)
  expect(loose(keyboard).length).toBeLessThan(most)
  expect(simulation.running).toBe(false)
  expect(bend(keyboard)).toBeGreaterThan(0.1)
  expect(keyboard.fragments!.reduce((sum, f) => sum + f.body.mass(), 0)).toBeCloseTo(keyboard.definition.mass, 4)
  effects.advance(simulation.workpieces, simulation.plateY, 0, simulation.residue)
  expect(effects.particles).toHaveLength(chips)
  simulation.drainSoundEvents()
  run(120)
  expect(simulation.drainSoundEvents()).toEqual([])
})

it.each([0.5, 0.75, 1.5])('pins the caps under a flat plate and throws them all as it lifts at size %s', scale => {
  const { defaultPose } = scaledWorkpiece(workpieceDefinitions.keyboard, scale)
  simulation.loadSharedScene({ head: 'flat', fixture: 'none', speed: 0.6, force: 2500, pieces: [{ id: 'keyboard', scale, pose: defaultPose }] })
  const [keyboard] = simulation.workpieces.values()
  simulation.move('lower')
  run(540)
  expect(halves(keyboard)).toHaveLength(2)
  expect(loose(keyboard)).toHaveLength(0)
  const height = () => Math.max(...halves(keyboard).map(({ body }) => body.translation().y))
  simulation.move('raise')
  const before = height()
  let jump = 0
  let caps = 0
  until(() => {
    jump = Math.max(jump, height() - before)
    // The highest row goes first.
    if (!caps) caps = loose(keyboard).length
    return loose(keyboard).length === capCount
  })
  expect(caps).toBeGreaterThan(0)
  expect(caps).toBeLessThan(capCount / 2)
  expect(loose(keyboard)).toHaveLength(capCount)
  // The case stays on the bed.
  expect(jump).toBeLessThan(0.033 * scale)
  run(900)
  expect(simulation.running).toBe(false)
})

it.each(['flat', 'cylinder', 'wedge'] as const)('leaves the case on the bed when the %s lifts in the middle of a crush', head => {
  simulation.setHead(head)
  const keyboard = place()
  simulation.move('lower')
  until(() => halves(keyboard).length > 0)
  run(60)
  simulation.resetPress()
  let speed = 0
  for (let i = 0; i < 240; i++) {
    run(1)
    speed = Math.max(speed, ...halves(keyboard).map(({ body }) => body.linvel().y))
  }
  expect(speed).toBeLessThan(0.8)
})

it('survives being set down on the spikes, and keeps its bounds once broken', () => {
  simulation.setFixture('spikes')
  const keyboard = place()
  run(240)
  expect(keyboard.fragments).toBeUndefined()
  simulation.move('lower')
  until(() => halves(keyboard).length > 0)
  // Every cap is still pinned, so only the two halves can say how large it is.
  expect(keyboard.fragments).toHaveLength(2)
  expect(occupiedBounds(keyboard).getSize(new Vector3()).x).toBeGreaterThan(0.9)
})

it('restores a keyboard stopped after its first wave, and replays it', () => {
  simulation.setHead('point')
  const keyboard = place()
  run(60)
  simulation.move('lower')
  until(() => keyboard.fragments !== undefined)
  simulation.move('raise')
  run(900)
  expect(halves(keyboard)).toHaveLength(0)
  const poses = () => simulation.workpiece!.fragments?.map(f => [f.geometry.keyboard!.piece, f.body.translation()])
  const partial = poses()!
  const scene = structuredClone(simulation.saveScene())
  simulation.startReplay()
  expect(poses()).toBeUndefined()
  for (let i = 0; i < 12000 && !simulation.replayPaused; i++) run(1)
  expect(simulation.replayPaused).toBe(true)
  simulation.stopReplay()
  expect(poses()).toEqual(partial)
  simulation.clear()
  expect(simulation.loadScene(scene)).toBe(true)
  expect(poses()).toEqual(partial)
  simulation.move('lower')
  run(600)
  expect(halves(simulation.workpiece!)).toHaveLength(2)
}, 20000)
