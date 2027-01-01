import { init } from '@dimforge/rapier3d-compat'
import { MeshStandardMaterial, PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { shotsFor } from '../src/audio/soundPalette'
import { lampCrease, lavaLampSize, squashPoint, type LampPart, type Squash } from '../src/objects/lavaLamp'
import type { RigidFragment } from '../src/objects/fracturePhysics'
import { cavityRadius, floor, LavaWax, stride } from '../src/objects/lavaWax'
import { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { FractureParticles, ParticleDisplay } from '../src/rendering/fractureParticles'
import { rehearseLamp } from '../src/rendering/warmUp'
import { LiquidSurface } from '../src/rendering/liquidSurface'
import { liquidShows, liquidCell, liquidCells, shore } from '../src/simulation/bedLiquid'
import { occupiedBounds } from '../src/simulation/placement'
import { PressSimulation } from '../src/simulation/PressSimulation'
import type { PressHead } from '../src/simulation/pressHeads'
import { fixedStep, floorY } from '../src/simulation/rig.mjs'
import { markLimit } from '../src/simulation/trial'

let simulation: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { simulation = new PressSimulation('empty') })
afterEach(() => simulation.dispose())

function place({ head = 'flat', scale = 0.75, x = 0, z = 0, bottom = 0 }: { bottom?: number; head?: PressHead; scale?: number; x?: number; z?: number } = {}) {
  simulation.loadSharedScene({
    head, fixture: 'none', speed: 0.6, force: 2500,
    pieces: [{ id: 'lavalamp', scale, pose: { position: { x, y: bottom + lavaLampSize.height * scale / 2, z }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }],
  })
  return [...simulation.workpieces.values()][0]
}
const run = (ticks: number) => { for (let i = 0; i < ticks; i++) simulation.advance(fixedStep) }
const parts = ({ fragments = [] }: WorkpieceInstance, kind: LampPart['kind']) => fragments.filter(f => f.geometry.lamp?.kind === kind)
/** The highest corner of a piece that has bent. */
function top({ body, points = new Float32Array() }: RigidFragment) {
  const turn = new Quaternion().copy(body.rotation())
  let highest = -Infinity
  for (let i = 0; i < points.length; i += 3) highest = Math.max(highest, new Vector3().fromArray(points, i).applyQuaternion(turn).y)
  return highest + body.translation().y
}
/** The liquid, with each pour's lamp as its place on the bed. Ids change when a scene is restored. */
const spill = () => {
  const { pours, liquid } = simulation.residue, ids = [...simulation.workpieces.keys()]
  return structuredClone({ pours: pours.map(pour => ({ ...pour, piece: ids.indexOf(pour.piece) })), liquid })
}
/** Squares of the bed under the puddle. */
const wet = () => [...simulation.residue.liquid?.depths ?? []].flatMap((depth, i) => depth > shore ? [i] : [])
const left = (squash: readonly Squash[] = []) => squash.reduce((share, step) => Math.min(share, step.left), 1)
/** Height of the middle of the wax. */
const level = ({ particles }: LavaWax) => {
  let sum = 0
  for (let i = 1; i < particles.length; i += stride) sum += particles[i]
  return sum * stride / particles.length
}

it('rehearses a real lamp impact with a floor puddle in a disposable world', async () => {
  let drawn = false
  await rehearseLamp(new PerspectiveCamera(), () => false, (group, lamp) => {
    expect(parts(lamp, 'wax').length).toBeGreaterThan(0)
    expect(group.children.some(mesh => mesh.visible && mesh.position.y === floorY)).toBe(true)
    drawn = true
  })
  expect(drawn).toBe(true)
})

it('survives a gentle landing on the workshop floor', () => {
  const lamp = place({ x: 3, bottom: floorY + 0.03 })
  run(120)
  expect(lamp.pose!.position.y).toBeLessThan(0)
  expect(lamp.damaged).toBe(false)
})

it('shatters on a fall from bed height and splashes the floor', () => {
  const lamp = place({ x: 3 })
  run(20)
  expect(lamp.damaged).toBe(false)
  run(100)
  expect(parts(lamp, 'wax').length).toBeGreaterThan(0)
  const { floorLiquid, juice, liquid } = simulation.residue
  expect(floorLiquid?.some(liquidShows)).toBe(true)
  expect(juice).toHaveLength(0)
  expect(liquid).toBeUndefined()
  const saved = simulation.saveScene()
  const initial = structuredClone(floorLiquid)
  run(80)
  const spread = simulation.residue.floorLiquid
  const area = (pools: typeof spread) => pools!.reduce((sum, p) => sum + p.depths.filter(d => d > shore).length, 0)
  expect(area(spread)).toBeGreaterThan(area(initial))
  expect(simulation.loadScene(saved)).toBe(true)
  expect(simulation.residue.floorLiquid).toEqual(initial)
  run(80)
  expect(simulation.residue.floorLiquid).toEqual(spread)
  simulation.clear()
  expect(simulation.residue.floorLiquid).toBeUndefined()
})

it('keeps the wax moving inside the bottle for as long as the lamp stands', () => {
  const wax = LavaWax.warm({ x: 0, z: 0 })
  const levels: number[] = []
  for (let second = 0; second < 60; second++) {
    wax.flow(1, new Vector3(0, 1, 0))
    levels.push(level(wax))
    const { particles: p } = wax
    for (let i = 0; i < p.length; i += stride) {
      expect(p[i + 1]).toBeGreaterThan(floor)
      expect(Math.hypot(p[i], p[i + 2])).toBeLessThan(cavityRadius(p[i + 1]))
    }
  }
  // It rises and sinks by centimetres, and never comes to rest.
  expect(Math.max(...levels) - Math.min(...levels)).toBeGreaterThan(2)
  for (let i = 10; i < levels.length; i++) expect(Math.max(...levels.slice(i - 10, i)) - Math.min(...levels.slice(i - 10, i))).toBeGreaterThan(0.1)
})

it('moves its wax while the simulation rests, and stops once it is broken', () => {
  const lamp = place()
  run(240)
  expect(simulation.running).toBe(false)
  const before = lamp.wax!.particles.slice()
  expect(simulation.flow(0.5)).toBe(true)
  expect(lamp.wax!.particles).not.toEqual(before)
  expect(simulation.running).toBe(false)
  simulation.move('lower')
  run(300)
  expect(lamp.fragments).toBeDefined()
  expect(lamp.wax).toBeUndefined()
  expect(simulation.flow(0.5)).toBe(false)
})

it('uses the resting crease only on the first fold of the metal', () => {
  const down: Squash = { up: [0, 1, 0], left: 0.62, low: -2.4, high: 2.5, wide: 3 }
  const sideways: Squash = { ...down, up: [1, 0, 0], low: -3, high: 3 }
  for (const kind of ['base', 'lid'] as const) {
    const point = new Vector3(1.7, kind === 'base' ? 7 : 34, 1.3)
    const crease = lampCrease(point, kind)
    for (const steps of [[down], [sideways, down], [down, sideways, down]]) {
      expect(squashPoint(point.clone(), { kind }, steps, crease)).toEqual(squashPoint(point.clone(), { kind }, steps))
    }
  }
})

it('squashes every part steadily', () => {
  const up = [0, 1, 0] as const
  const lump = { center: [0, 20, 0] as const, reach: Array.from({ length: 26 }, () => 2), size: 33 }
  const shapes: [LampPart, number, number, number][] = [
    [{ kind: 'base' }, 0, 13.8, 5.3], [{ kind: 'lid' }, 31.9 - 34.3, 36.8 - 34.3, 2.8], [{ kind: 'wax', lump }, -2, 2, 2],
  ]
  for (const [part, low, high, wide] of shapes) {
    const origin = part.kind === 'base' ? 0 : part.kind === 'lid' ? 34.3 : 20
    let last = Infinity
    for (const share of [1, 0.85, 0.7, 0.5, 0.35, 0.2]) {
      const heights: number[] = []
      for (let a = 0; a < 6.28; a += 0.3) for (let t = 0; t <= 1; t += 0.1) {
        const radius = part.kind === 'wax' ? wide * Math.sin(Math.PI * t) : wide * 0.8
        const p = new Vector3(radius * Math.cos(a), origin + low + (high - low) * t, radius * Math.sin(a))
        heights.push(squashPoint(p, part, [{ up, low, high, wide, left: share }]).y)
      }
      const height = Math.max(...heights) - Math.min(...heights)
      expect(height, `${part.kind} at ${share}`).toBeLessThan(last)
      expect(height, `${part.kind} at ${share}`).toBeLessThan((high - low) * share * 1.35)
      last = height
    }
  }
})

it.each([['flat', 0, 0], ['cylinder', 0, 0.05], ['wedge', 0.05, 0], ['point', 0, 0]] as const)('bursts, spills and folds under the %s at %s, %s', (head, x, z) => {
  const lamp = place({ head, x, z })
  run(120)
  simulation.drainSoundEvents()
  const effects = new FractureParticles()
  const sounds: string[] = []
  let burst = 0
  simulation.move('lower')
  for (let i = 0; i < 560; i++) {
    run(1)
    if (lamp.fragments && !burst) {
      burst = simulation.press.gap
      // The metal and the wax are still whole when the glass goes.
      for (const { squash } of lamp.fragments) expect(left(squash)).toBe(1)
      expect(parts(lamp, 'base')).toHaveLength(1)
      expect(parts(lamp, 'lid')).toHaveLength(1)
      expect(lamp.fragments.filter(f => !f.geometry.lamp).length).toBeGreaterThan(8)
    }
    sounds.push(...simulation.drainSoundEvents().filter(e => e.kind !== 'impact').flatMap(shotsFor).map(shot => shot.group))
    effects.advance(simulation.workpieces, simulation.plateY, fixedStep, simulation.residue)
  }
  // The cap takes the load at the full height of the lamp.
  expect(burst).toBeGreaterThan(lavaLampSize.height * 0.75 * 0.9)
  expect(sounds.slice(0, 2)).toEqual(['glass-shatter', 'splash'])
  expect(sounds.filter(group => group === 'splash')).toHaveLength(1)
  expect(sounds).toContain('can-crush')
  expect(wet().length).toBeGreaterThan(3000)
  expect(left(parts(lamp, 'base')[0].squash)).toBeLessThan(0.45)
  if (head === 'flat') {
    expect(parts(lamp, 'wax').some(({ squash }) => left(squash) < 0.6)).toBe(true)
    for (const piece of lamp.fragments!.filter(f => f.geometry.lamp)) expect(top(piece), piece.geometry.lamp!.kind).toBeLessThan(simulation.press.gap + 0.02)
  }
  simulation.move('raise')
  const flat = parts(lamp, 'base')[0].squash
  let speed = 0
  for (let i = 0; i < 1200 && simulation.running; i++) {
    run(1)
    speed = Math.max(speed, ...parts(lamp, 'base').map(({ body }) => body.linvel().y))
  }
  expect(simulation.running).toBe(false)
  // It neither springs back nor jumps as the tool leaves.
  expect(parts(lamp, 'base')[0].squash).toBe(flat)
  expect(speed).toBeLessThan(0.8)
  simulation.drainSoundEvents()
  run(120)
  expect(simulation.drainSoundEvents()).toEqual([])
}, 20000)

const breakLamp = (options?: Parameters<typeof place>[0]) => {
  const lamp = place(options)
  run(120)
  simulation.move('lower')
  for (let i = 0; i < 500 && !lamp.fragments; i++) run(1)
  expect(lamp.fragments).toBeDefined()
  return lamp
}

it.each(['flat', 'cylinder', 'wedge', 'point'] as const)('makes the puddle from what lands under the %s, and leaves it where it landed', head => {
  breakLamp({ head, x: head === 'wedge' ? 0.05 : 0 })
  const { residue } = simulation
  const [pour] = residue.pours
  const skin = new LiquidSurface(new MeshStandardMaterial())
  const middle = () => {
    let sum = 0
    for (let i = 0; i < pour.count; i++) sum += pour.positions[3 * i + 1]
    return sum / pour.count
  }
  // It starts where the bottle was, and falls from there.
  const first = middle()
  expect(first).toBeGreaterThan(18)
  const whole = pour.count * 1.05 ** 3 * pour.unit ** 3
  for (let i = 0; i < 60; i++) {
    run(1)
    skin.update(residue.pours)
    const { attributes: { position, normal }, index, drawRange } = skin.mesh.geometry
    const used = index!.array.subarray(0, drawRange.count)
    expect(used.length).toBeGreaterThan(1500)
    let corners = 0
    for (const corner of used) corners = Math.max(corners, corner + 1)
    for (const buffer of [position, normal]) expect(buffer.array.subarray(0, 3 * corners).every(Number.isFinite)).toBe(true)
  }
  expect(middle()).toBeLessThan(first / 2)
  // Every square that gets wet stays wet, or the splash would vanish before the puddle.
  let before = wet()
  for (let i = 0; i < 900 && (residue.pours.length || residue.liquid!.flowing); i++) {
    run(1)
    if (i % 30) continue
    const now = new Set(wet())
    expect(before.filter(spot => !now.has(spot)).length).toBeLessThan(0.01 * before.length)
    before = [...now]
  }
  expect(residue.pours).toEqual([])
  expect(residue.liquid!.flowing).toBe(false)
  const landed = residue.liquid!.depths.reduce((sum, depth) => sum + depth, 0) * liquidCell ** 2
  expect(landed / whole).toBeGreaterThan(0.75)
  expect(landed / whole).toBeLessThan(1.3)
  skin.update(residue.pours)
  expect(skin.mesh.visible).toBe(false)
  skin.dispose()
}, 20000)

it('replaces the oldest mark when a lamp drop hits an already full plate', () => {
  breakLamp()
  const { marks, pours: [pour] } = simulation.residue
  for (let i = 0; i < markLimit; i++) marks.push({ kind: 'wax', x: 0, y: 0, z: 0, size: 0.01, turn: 0, color: i })
  pour.dropCount = 1
  pour.drops.set([0, simulation.press.gap / pour.unit, 0, 0, 30, 0, 0.3])
  run(1)
  expect(marks).toHaveLength(markLimit)
  expect(marks[0].color).toBe(1)
  expect(marks.at(-1)).toMatchObject({ kind: 'juice', head: 'flat' })
})

it('sweeps the puddle away as one undoable edit', () => {
  breakLamp()
  run(500)
  simulation.move('raise')
  for (let i = 0; i < 1500 && (simulation.running || !simulation.canSpawn); i++) run(1)
  simulation.move('stop')
  const puddle = wet()
  expect(simulation.soiled).toBe(true)
  simulation.clean()
  expect(simulation.residue.liquid).toBeUndefined()
  expect(simulation.soiled).toBe(false)
  simulation.travelHistory('undo')
  expect(wet()).toEqual(puddle)
}, 20000)

it('restores liquid in mid-air and lets it land the same way', () => {
  breakLamp()
  simulation.move('stop')
  run(30)
  const display = new ParticleDisplay()
  const camera = new PerspectiveCamera()
  try {
    const scene = simulation.saveScene(), saved = spill()
    expect(saved.pours[0].dropCount).toBeGreaterThan(300)
    expect(saved.pours[0].piece).toBe(0)
    // Drawing changes nothing.
    display.update(simulation.workpieces, simulation.plateY, camera, 2, simulation.residue)
    expect(spill()).toEqual(saved)
    run(60)
    const landed = spill()
    expect(landed).not.toEqual(saved)
    expect(simulation.loadScene(scene)).toBe(true)
    expect(spill()).toEqual(saved)
    run(60)
    expect(spill()).toEqual(landed)
    expect(wet().length).toBeGreaterThan(1000)
    simulation.clear()
    expect(simulation.residue.pours).toEqual([])
  } finally {
    display.dispose()
  }
}, 20000)

it('shows the same spill when playing, seeking forward and rewinding across fracture', () => {
  place()
  run(240)
  simulation.move('lower')
  run(500)
  simulation.move('stop')
  run(300)
  simulation.startReplay(1)
  const fracture = simulation.snapshot().timeline!.fracture!
  function seek(tick: number) {
    simulation.seekReplay(tick)
    while (simulation.seeking) run(1)
  }
  run(fracture + 45)
  const partial = spill()
  expect(partial.pours).toHaveLength(1)
  run(155)
  const full = spill()
  expect(full.pours).toEqual([])
  seek(fracture + 45)
  expect(spill()).toEqual(partial)
  seek(fracture - 1)
  expect(spill()).toEqual({ pours: [], liquid: undefined })
  seek(fracture + 200)
  expect(spill()).toEqual(full)
}, 20000)

it('uses the full lid and base hulls for placement as soon as the lamp breaks', () => {
  const lamp = place({ scale: 1 })
  run(240)
  simulation.move('lower')
  for (let i = 0; i < 400 && !lamp.fragments; i++) run(1)
  const bounds = occupiedBounds(lamp)
  for (const { body, geometry } of lamp.fragments!) {
    if (!geometry.lamp) continue
    const rotation = new Quaternion().copy(body.rotation())
    for (let i = 0; i < geometry.vertices.length; i += 3) {
      const corner = new Vector3().fromArray(geometry.vertices, i).applyQuaternion(rotation).add(body.translation())
      expect(bounds.containsPoint(corner)).toBe(true)
    }
  }
})

it('keeps drifting lamps distinct when their restore order changes', () => {
  const first = simulation.spawn('lavalamp', { x: -0.4, z: 0 })!
  const second = simulation.spawn('lavalamp', { x: 0.36, z: 0.1 })!
  run(240)
  expect(simulation.running).toBe(false)
  const initial = [first.wax!.save(), second.wax!.save()]
  simulation.flow(1)
  const saved = [first.wax!.save(), second.wax!.save()]
  expect(saved[0]).not.toEqual(initial[0])
  expect(saved[1]).not.toEqual(initial[1])
  expect(saved[0]).not.toEqual(saved[1])
  const restore = WorkpieceInstance.captureIdle(simulation.saveScene().pieces)!
  simulation.flow(1)
  restore([second, first])
  expect([first.wax!.save(), second.wax!.save()]).toEqual(saved)
})

it('spills all of the liquid of lamps that burst together', () => {
  const scale = 0.75
  const positions = [-0.4, 0, 0.4]
  simulation.loadSharedScene({
    head: 'flat', fixture: 'none', speed: 0.6, force: 2500,
    pieces: positions.map(x => ({
      id: 'lavalamp', scale, pose: { position: { x, y: lavaLampSize.height * scale / 2, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
    })),
  })
  run(240)
  simulation.move('lower')
  let most = 0
  for (let i = 0; i < 400; i++) {
    run(1)
    most = Math.max(most, simulation.residue.pours.length)
  }
  expect(most).toBe(positions.length)
  // Each wets the bed around its own base.
  const spots = new Set(wet())
  for (const x of positions) expect(spots.has(liquidCells * liquidCells / 2 + Math.round(liquidCells / 2 + x / liquidCell))).toBe(true)
}, 20000)

it('lets the plate come to rest on the wreck', () => {
  place()
  run(120)
  simulation.move('lower')
  run(500)
  simulation.move('stop')
  run(60)
  // The user can undo or place something as soon as the plate stands still.
  for (let i = 0; i < 300; i++) {
    run(1)
    expect(simulation.canSpawn).toBe(true)
  }
  expect(simulation.running).toBe(false)
}, 20000)

it('replays the wax as it was after a pause above the lamp', () => {
  const lamp = place()
  run(240)
  simulation.move('lower')
  run(60)
  simulation.move('stop')
  run(240)
  expect(simulation.running).toBe(false)
  simulation.flow(9)
  simulation.move('lower')
  run(500)
  simulation.move('stop')
  run(300)
  const crushed = () => parts(simulation.workpiece!, 'wax').map(f => [f.geometry.lamp, f.body.translation(), f.squash])
  const live = crushed()
  expect(lamp.fragments).toBeDefined()
  simulation.startReplay()
  for (let i = 0; i < 12000 && !simulation.replayPaused; i++) run(1)
  expect(crushed()).toEqual(live)
}, 20000)

it('repeats a crush after its wax has moved, and restores one stopped halfway', () => {
  const lamp = place()
  run(240)
  simulation.flow(7)
  const state = () => simulation.workpiece!.fragments?.map(f => [f.geometry.lamp?.kind, f.body.translation(), f.squash])
  simulation.move('lower')
  run(330)
  simulation.move('raise')
  run(900)
  const partial = state()!
  const folded = left(parts(lamp, 'base')[0].squash)
  expect(folded).toBeLessThan(0.98)
  expect(folded).toBeGreaterThan(0.3)
  const scene = structuredClone(simulation.saveScene())
  simulation.startReplay()
  expect(state()).toBeUndefined()
  for (let i = 0; i < 12000 && !simulation.replayPaused; i++) run(1)
  expect(simulation.replayPaused).toBe(true)
  expect(state()).toEqual(partial)
  simulation.stopReplay()
  simulation.clear()
  expect(simulation.loadScene(scene)).toBe(true)
  expect(simulation.workpiece!.wax).toBeUndefined()
  expect(state()).toEqual(partial)
  simulation.drainSoundEvents()
  run(60)
  expect(simulation.drainSoundEvents()).toEqual([])
  simulation.move('lower')
  run(600)
  expect(left(parts(simulation.workpiece!, 'base')[0].squash)).toBeLessThan(folded)
}, 20000)
