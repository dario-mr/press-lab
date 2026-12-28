import { init } from '@dimforge/rapier3d-compat'
import { Box3, Quaternion, Vector3 } from 'three'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import modelData from '../src/assets/models/toy-car.glb?url&inline'
import { shotsFor } from '../src/audio/soundPalette'
import { flatten } from '../src/objects/cuboidFracture'
import { crushPoint, springTravel, toyCarPattern, toyCarPieces } from '../src/objects/toyCar'
import type { Dent } from '../src/objects/dent'
import { workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import type { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { FractureParticles } from '../src/rendering/fractureParticles'
import { occupiedBounds } from '../src/simulation/placement'
import { PressSimulation } from '../src/simulation/PressSimulation'
import type { PressHead } from '../src/simulation/pressHeads'
import { fixedStep } from '../src/simulation/rig.mjs'

let simulation: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { simulation = new PressSimulation('empty') })
afterEach(() => simulation.dispose())

function place({ head = 'flat', scale = 0.75, force = 2500, x = 0, z = 0 }: { head?: PressHead; scale?: number; force?: number; x?: number; z?: number } = {}) {
  const position = { x, y: workpieceDefinitions.toycar.dimensions.height * scale / 2, z }
  simulation.loadSharedScene({
    head, fixture: 'none', speed: 0.6, force,
    pieces: [{ id: 'toycar', scale, pose: { position, orientation: { x: 0, y: 0, z: 0, w: 1 } } }],
  })
  return [...simulation.workpieces.values()][0]
}
const run = (ticks: number) => { for (let i = 0; i < ticks; i++) simulation.advance(fixedStep) }
const until = (done: () => boolean) => { for (let i = 0; i < 900 && !done(); i++) simulation.advance(fixedStep) }
const castings = ({ fragments = [] }: WorkpieceInstance) => fragments.filter(f => f.geometry.toyCar!.hulls)
const parts = (car: WorkpieceInstance) => car.fragments?.length ?? 1
const [glazed, wheeled, bare, folded] = [1, 35, 39, 40]

it('numbers the model nodes in the order of their collision hulls', () => {
  const bytes = Uint8Array.from(atob(modelData.split(',')[1]), char => char.charCodeAt(0))
  const length = new DataView(bytes.buffer).getUint32(12, true)
  const { nodes, meshes, accessors } = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)))
  expect(nodes).toHaveLength(toyCarPieces.length)
  for (const { name, mesh, extras } of nodes) {
    const bounds = new Box3()
    for (const { attributes } of meshes[mesh].primitives) {
      const { min, max } = accessors[attributes.POSITION]
      bounds.union(new Box3(new Vector3().fromArray(min), new Vector3().fromArray(max)))
    }
    const { center, toyCar } = toyCarPieces[extras.piece]
    // The castings keep the origin of the whole car.
    if (!toyCar!.hulls) expect(bounds.getCenter(new Vector3()).distanceTo(center), name).toBeLessThan(0.04)
  }
})

it('keeps every wheel and splinter, and its whole mass, wherever the tool lands', () => {
  for (const head of ['flat', 'cylinder', 'wedge', 'point'] as const) {
    for (const x of [-0.6, -0.2, 0, 0.3, 0.6]) {
      const leaves = toyCarPattern({ head, point: [x, 0.2, 0.1], rotation: [0, 0, 0, 1] }).flatMap(flatten).filter(cell => !cell.children)
      const pieces = leaves.flatMap(cell => cell.toyCar!.piece ?? [])
      const loose = toyCarPieces.flatMap(({ toyCar }) => toyCar!.hulls ? [] : toyCar!.piece!)
      expect(pieces.sort((a, b) => a - b), `${head} at ${x}`).toEqual(loose)
      expect(leaves.reduce((sum, cell) => sum + cell.volume, 0)).toBeCloseTo(1)
    }
  }
})

it('never lets the roof sink past the seats below it', () => {
  for (const depth of [0.04, 0.08, 0.12, 0.166]) {
    const dent: Dent = { head: 'flat', tip: [0, 0.28, 0], up: [0, 1, 0], side: [1, 0, 0], top: 0.28, base: 0.08, depth }
    for (const [x, z] of [[-0.075, 0], [0.1, 0.1], [-0.3, -0.15]]) {
      const heights = [0.09, 0.14, 0.19, 0.24, 0.28].map(y =>
        crushPoint(new Vector3(x, y, z), { sag: 0, dents: [dent], spent: false }, 1).y)
      expect(heights, `${depth} at ${x}, ${z}`).toEqual([...heights].sort((a, b) => a - b))
    }
  }
})

it.each([['flat', 0, 0], ['cylinder', 0.3, 0.1], ['wedge', 0, 0], ['point', 0, 0]] as const)('sinks on its springs, bursts its windows, drops its wheels and folds under the %s at %s, %s', (head, x, z) => {
  const car = place({ head, x, z })
  run(180)
  expect(car.fragments).toBeUndefined()
  simulation.drainSoundEvents()
  const effects = new FractureParticles()
  const sounds: string[] = []
  const stages: number[] = []
  let sag = 0
  simulation.move('lower')
  for (let i = 0; i < 540; i++) {
    run(1)
    if (car.fragments && parts(car) !== stages.at(-1)) stages.push(parts(car))
    if (parts(car) < wheeled) sag = Math.max(sag, castings(car)[0]?.crush?.sag ?? 0)
    sounds.push(...simulation.drainSoundEvents().filter(e => e.kind !== 'impact').flatMap(shotsFor).map(shot => shot.group))
    effects.advance(simulation.workpieces, simulation.plateY, 0, simulation.residue)
    if (parts(car) < wheeled) expect(effects.particles).toHaveLength(0)
  }
  expect(stages).toEqual([glazed, wheeled, bare, folded])
  // The springs are down before anything breaks.
  expect(sag).toBeGreaterThan(springTravel * 0.7)
  expect(sounds).toEqual(['spring-squeeze', 'glass-shatter', 'ball-bounce', 'glass-chip', 'car-snap', 'car-fold'])
  expect(new Set(effects.particles.map(p => p.kind))).toEqual(new Set(['glass']))
  simulation.move('raise')
  run(900)
  expect(simulation.running).toBe(false)
  expect(car.fragments!.reduce((sum, f) => sum + f.body.mass(), 0)).toBeCloseTo(car.definition.mass, 4)
  const [rear, front] = castings(car).map(({ body }) => new Quaternion().copy(body.rotation()))
  expect(rear.angleTo(front)).toBeGreaterThan(0.08)
  simulation.drainSoundEvents()
  run(120)
  expect(simulation.drainSoundEvents()).toEqual([])
})

it.each([0.5, 0.75, 1.25])('stays under the plate and on the bed at size %s', scale => {
  const car = place({ scale })
  simulation.move('lower')
  run(560)
  expect(parts(car)).toBe(folded)
  expect(Math.max(...castings(car).map(({ body }) => body.translation().y))).toBeLessThan(simulation.press.gap)
  simulation.move('raise')
  let speed = 0
  for (let i = 0; i < 240; i++) {
    run(1)
    speed = Math.max(speed, ...castings(car).map(({ body }) => body.linvel().y))
  }
  // The body doesn't jump as the plate leaves it.
  expect(speed).toBeLessThan(0.8)
})

it('restores a car stopped after its windows burst, and folds it on the next stroke', () => {
  const car = place()
  simulation.move('lower')
  until(() => parts(car) === wheeled)
  simulation.move('raise')
  run(900)
  expect(parts(car)).toBe(wheeled)
  const state = () => simulation.workpiece!.fragments?.map(f => [f.geometry.toyCar!.piece, f.body.translation(), f.crush])
  const partial = state()!
  // Its springs lift the body again, and its dents stay.
  const [{ crush }] = castings(car)
  expect(crush!.sag).toBeLessThan(0.001)
  expect(crush!.dents[0].depth).toBeGreaterThan(0.004)
  const bounds = occupiedBounds(car)
  const scene = structuredClone(simulation.saveScene())
  simulation.startReplay()
  expect(state()).toBeUndefined()
  for (let i = 0; i < 12000 && !simulation.replayPaused; i++) run(1)
  simulation.stopReplay()
  expect(state()).toEqual(partial)
  simulation.clear()
  expect(simulation.loadScene(scene)).toBe(true)
  expect(state()).toEqual(partial)
  expect(occupiedBounds(simulation.workpiece!)).toEqual(bounds)
  simulation.move('lower')
  run(600)
  expect(parts(simulation.workpiece!)).toBe(folded)
}, 20000)

it('lands where it was dropped', () => {
  for (const scale of [0.5, 0.75, 1]) for (const turn of [0, 0.25, 0.5, 0.75]) for (const lift of [0.3, 0.6, 0.9, 1.2]) {
    const position = { x: 0, y: workpieceDefinitions.toycar.dimensions.height * scale / 2 + lift, z: 0 }
    const { x, y, z, w } = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn * 2 * Math.PI)
    simulation.loadSharedScene({ head: 'flat', fixture: 'none', speed: 0.6, force: 2500, pieces: [{ id: 'toycar', scale, pose: { position, orientation: { x, y, z, w } } }] })
    run(240)
    const { position: rest } = [...simulation.workpieces.values()][0].pose!
    expect(Math.hypot(rest.x, rest.z), `size ${scale}, turn ${turn}, from ${lift}`).toBeLessThan(0.02)
  }
})

it('lies still under a stopped press, so its crush can be undone', () => {
  for (const ticks of [360, 380, 400, 440, 560]) {
    place()
    run(60)
    simulation.move('lower')
    run(ticks)
    simulation.move('stop')
    run(120)
    let refused = 0
    for (let i = 0; i < 120; i++) {
      run(1)
      if (!simulation.canSpawn) refused++
    }
    expect(refused, `${ticks} ticks down`).toBeLessThan(6)
  }
})
