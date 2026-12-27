import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { crayonEnd, waxFlowSeconds } from '../src/objects/crayons'
import { shotsFor } from '../src/audio/soundPalette'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

let simulation: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { simulation = new PressSimulation('empty') })
afterEach(() => simulation.dispose())

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) simulation.advance(fixedStep)
}

it('plays a softer landing for placement and keeps small wax crumbs quiet', () => {
  const material = 'crayons'
  const [place] = shotsFor({ kind: 'place', material, intensity: 0.65 })
  const [drop] = shotsFor({ kind: 'impact', material, intensity: 1 })
  expect(place.group).toBe('crayon-land')
  expect(drop.group).toBe(place.group)
  expect(place.gain).toBeLessThan(drop.gain)
  expect(shotsFor({ kind: 'impact', material, fragment: true, intensity: 0.1 })).toEqual([])
})

it.each(['flat', 'cylinder', 'wedge', 'point'] as const)('releases sticks before breaking loaded crayons under the %s head', head => {
  simulation.setHead(head)
  const draft = simulation.beginCataloguePlacement('crayons')!
  const bundle = simulation.applyPlacement(draft, simulation.alignDraft(draft, draft.initialPose))!
  run(180)
  expect(bundle.awake).toBe(false)
  expect(bundle.fragments).toBeUndefined()
  expect(simulation.drainSoundEvents().some(event => event.kind === 'fracture')).toBe(false)
  simulation.move('lower')
  for (let i = 0; i < 600 && !bundle.fragments; i++) run(1)
  expect(bundle.fragments).toHaveLength(12)
  expect(bundle.fragments!.every(f => !f.geometry.crayon!.pressed)).toBe(true)
  if (head === 'flat') {
    simulation.move('raise')
    run(480)
    expect(bundle.fragments!.some(piece => !piece.geometry.crayon!.pressed)).toBe(true)
    simulation.move('lower')
  }
  run(640)
  const pieces = bundle.fragments!
  expect(pieces.length).toBeGreaterThan(12)
  const wax = pieces.map(piece => piece.geometry.crayon!)
  expect(wax.some(part => part.pressed)).toBe(true)
  // Every millimetre of every original stick belongs to exactly one survivor.
  for (let i = 0; i < 12; i++) {
    const sections = wax.filter(part => part.stick === i).sort((a, b) => a.lo - b.lo)
    let at = -crayonEnd
    for (const section of sections) {
      expect(section.lo).toBe(at)
      expect(section.hi).toBeGreaterThan(at)
      at = section.hi
    }
    expect(at).toBe(crayonEnd)
  }
  expect(pieces.reduce((sum, piece) => sum + piece.body.mass(), 0)).toBeCloseTo(bundle.definition.mass, 4)
  simulation.move('raise')
  run(1200)
  expect(simulation.running).toBe(false)
  const sounds = simulation.drainSoundEvents().flatMap(shotsFor).map(shot => shot.group)
  expect(sounds.filter(group => group === 'crayon-release')).toHaveLength(1)
  expect(sounds).toContain('crayon-snap')
  run(120)
  expect(simulation.drainSoundEvents()).toEqual([])
})

it('settles after moving and turning the bundle, then duplicates it as one object', () => {
  const draft = simulation.beginCataloguePlacement('crayons')!
  const bundle = simulation.applyPlacement(draft, simulation.alignDraft(draft, draft.initialPose))!
  run(180)
  const move = simulation.beginPlacement(bundle.id)!
  const pose = simulation.alignDraft(move, {
    position: { x: 0.1, y: 0, z: -0.36 },
    orientation: { x: 0, y: Math.sin(0.1), z: 0, w: Math.cos(0.1) },
  })
  expect(simulation.applyPlacement(move, pose)).toBe(bundle)
  run(180)
  expect(bundle.awake).toBe(false)
  expect(bundle.pose!.position.x).toBeCloseTo(pose.position.x, 2)
  expect(bundle.pose!.orientation.y).toBeCloseTo(pose.orientation.y, 2)
  const copy = simulation.duplicatePlacement(bundle)?.instance
  expect(copy?.definition.id).toBe('crayons')
  expect(simulation.workpieces.size).toBe(2)
  simulation.travelHistory('undo')
  expect(simulation.workpieces.size).toBe(1)
})

it.each(['wedge', 'point', 'cylinder'] as const)('keeps the %s wound under the tool when the bundle moves', head => {
  for (const x of [-.31, .31]) {
    simulation.resetExperiment()
    simulation.setHead(head)
    const draft = simulation.beginCataloguePlacement('crayons')!
    const pose = simulation.alignDraft(draft, draft.initialPose)
    const bundle = simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x } })!
    run(180)
    simulation.move('lower')
    for (let i = 0; i < 600 && !bundle.fragments?.some(f => f.geometry.crayon!.pressed); i++) run(1)
    const wax = bundle.fragments!.filter(f => f.geometry.crayon!.pressed)
    expect(wax.length).toBeGreaterThan(0)
    for (const f of wax) {
      const { lo, hi } = f.geometry.crayon!
      expect(Math.sign(x) * (lo + hi) / 2).toBeLessThan(-.16)
      expect(Math.abs(f.body.translation().x)).toBeLessThan(head === 'cylinder' ? .18 : .055)
    }
  }
})

it('recuts a moved end and restores its partial compression from a saved scene', () => {
  const draft = simulation.beginCataloguePlacement('crayons')!
  const bundle = simulation.applyPlacement(draft, simulation.alignDraft(draft, draft.initialPose))!
  run(180)
  simulation.move('lower')
  for (let i = 0; i < 600 && !bundle.fragments; i++) run(1)
  simulation.move('stop')
  const stick = bundle.fragments![0]
  const at = new Vector3().copy(stick.body.translation())
  expect(bundle.splitShard(stick, 1000, 'wedge', Infinity, at)).toBe(true)
  const tail = bundle.fragments!.find(f => f.geometry.crayon!.hi < 0 && !f.geometry.crayon!.pressed)!
  tail.body.setTranslation({ x: .12, y: .2, z: 0 }, true)
  tail.body.setRotation({ x: 0, y: Math.sin(.3), z: 0, w: Math.cos(.3) }, true)
  expect(bundle.splitShard(tail, 1000, 'wedge', Infinity, new Vector3(0, .2, 0))).toBe(true)
  const chip = bundle.fragments!.find(f => f.geometry.crayon!.pressed && f.geometry.crayon!.hi < -.3)!
  bundle.splitShard(chip, 1000, 'flat', waxFlowSeconds / 2, at)
  const compressed = chip.compression!.clone()
  const { roll } = chip.geometry.crayon!.pressed!
  const normal = new Vector3(0, Math.cos(roll), Math.sin(roll))
  expect(normal.applyMatrix4(compressed).length()).toBeLessThan(1)
  expect(compressed.determinant()).toBeCloseTo(1, 6)
  const state = structuredClone(simulation.saveScene())
  const sections = bundle.fragments!.map(f => f.geometry.crayon)
  simulation.resetExperiment()
  expect(simulation.loadScene(state)).toBe(true)
  const restored = simulation.workpiece!.fragments!
  expect(restored.map(f => f.geometry.crayon)).toEqual(sections)
  expect(restored.find(f => f.compression)?.compression).toEqual(compressed)
})
