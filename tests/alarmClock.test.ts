import { ActiveHooks, init } from '@dimforge/rapier3d-compat'
import { Box3, Quaternion, Ray, Vector3 } from 'three'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import model from '../src/assets/models/alarm-clock.json'
import modelData from '../src/assets/models/alarm-clock.glb?url&inline'
import { shotsFor } from '../src/audio/soundPalette'
import { alarmClockPattern, alarmClockPieces, cracked, strainOf } from '../src/objects/alarmClock'
import { caseSkin, clockParts, firstRigid, firstSplinter, glassSkin } from '../src/objects/clockModel'
import { clockDeformation, untouched } from '../src/objects/clockDeformation'
import { flatten } from '../src/objects/cuboidFracture'
import type { RigidFragment } from '../src/objects/fracturePhysics'
import { workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import type { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { FractureParticles } from '../src/rendering/fractureParticles'
import { ContactPolicy } from '../src/simulation/ContactPolicy'
import { restoreScene } from '../src/simulation/sceneState'
import { disposeTrial } from '../src/simulation/trial'
import { occupiedBounds } from '../src/simulation/placement'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { closedGap, pressSettings } from '../src/simulation/PressController'
import { pressHeads, type PressHead } from '../src/simulation/pressHeads'
import { SoundMonitor } from '../src/simulation/soundEvents'
import { fixedStep, plateHalfDepth, plateHalfWidth } from '../src/simulation/rig.mjs'

let simulation: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { simulation = new PressSimulation('empty') })
afterEach(() => simulation.dispose())

const { width, height, depth } = workpieceDefinitions.alarmclock.dimensions
const upright = new Quaternion()
interface Placement {
  head?: PressHead
  speed?: number
  force?: number
  scale?: number
  x?: number
  z?: number
  turn?: Quaternion
}
function place({ head = 'flat', speed = 0.6, force = 2500, scale = 0.75, x = 0, z = 0, turn = upright }: Placement = {}) {
  const half = new Vector3(width, height, depth).multiplyScalar(scale / 2)
  // How far a turned box reaches down.
  const y = Math.max(...[-1, 1].flatMap(a => [-1, 1].flatMap(b => [-1, 1].map(c => half.clone().multiply(new Vector3(a, b, c)).applyQuaternion(turn).y))))
  simulation.loadSharedScene({
    head, fixture: 'none', speed, force,
    pieces: [{ id: 'alarmclock', scale, pose: { position: { x, y, z }, orientation: { x: turn.x, y: turn.y, z: turn.z, w: turn.w } } }],
  })
  return [...simulation.workpieces.values()][0]
}
const run = (ticks: number) => { for (let i = 0; i < ticks; i++) simulation.advance(fixedStep) }
const until = (done: () => boolean) => { for (let i = 0; i < 900 && !done(); i++) simulation.advance(fixedStep) }
const caseOf = ({ fragments = [] }: WorkpieceInstance) => fragments.find(f => f.geometry.clock!.shed !== undefined)
/** How high a part begins and ends. */
function reach({ body, points, geometry }: RigidFragment) {
  const [turn, corners] = [new Quaternion().copy(body.rotation()), points ?? geometry.vertices]
  const heights = Array.from({ length: corners.length / 3 }, (_, i) => new Vector3().fromArray(corners, 3 * i).applyQuaternion(turn).y + body.translation().y)
  return [Math.min(...heights), Math.max(...heights)]
}
const parts = (clock: WorkpieceInstance) => clock.fragments?.length ?? 1
/** How many parts there are after the handle folds, the bells leave, the glass falls out, the case opens and the movement spills. */
const stages = [1, 5, 34, 43, 58]

function clockModel() {
  const bytes = Uint8Array.from(atob(modelData.split(',')[1]), char => char.charCodeAt(0))
  const length = new DataView(bytes.buffer).getUint32(12, true)
  const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)))
  const offset = (a: { bufferView: number; byteOffset?: number }) =>
    28 + length + (gltf.bufferViews[a.bufferView].byteOffset ?? 0) + (a.byteOffset ?? 0)
  function primitives(piece: number) {
    const node = gltf.nodes.find(({ extras }: { extras: { piece: number } }) => extras.piece === piece)
    return gltf.meshes[node.mesh].primitives as { attributes: { POSITION: number }; indices: number }[]
  }
  function verticesOf(piece: number) {
    return primitives(piece).map(({ attributes }) => {
      const positions = gltf.accessors[attributes.POSITION]
      return new Float32Array(bytes.buffer, offset(positions), positions.count * 3)
    })
  }
  function facesOf(piece: number) {
    let base = 0
    return primitives(piece).flatMap(({ attributes, indices }) => {
      const index = gltf.accessors[indices]
      const Index = index.componentType === 5123 ? Uint16Array : Uint32Array
      const faces = Array.from(new Index(bytes.buffer, offset(index), index.count), i => i + base)
      base += gltf.accessors[attributes.POSITION].count
      return faces
    })
  }
  return { ...gltf, verticesOf, facesOf }
}

it('numbers the model nodes in the order of their collision hulls', () => {
  const { nodes, meshes, accessors } = clockModel()
  expect(nodes).toHaveLength(alarmClockPieces.length)
  expect(new Set(nodes.map(({ extras }: { extras: { piece: number } }) => extras.piece)).size).toBe(nodes.length)
  expect(model.index['bell left']).toBe(firstRigid)
  expect(Object.keys(model.index)).toHaveLength(firstSplinter)
  for (const { name, mesh, extras } of nodes) {
    if (extras.piece < firstSplinter) expect(model.index[extras.part as keyof typeof model.index], name).toBe(extras.piece)
    if (extras.piece < firstRigid) continue
    const bounds = new Box3()
    for (const { attributes } of meshes[mesh].primitives) {
      const { min, max } = accessors[attributes.POSITION]
      bounds.union(new Box3(new Vector3().fromArray(min), new Vector3().fromArray(max)))
    }
    expect(bounds.getCenter(new Vector3()).distanceTo(alarmClockPieces[extras.piece].center), name).toBeLessThan(0.04)
  }
})

it('exports both winding loops beyond their posts on the rear lid', () => {
  const { verticesOf } = clockModel()
  const middle = new Vector3().fromArray(model.middle)
  const front = new Vector3().fromArray(model.front)
  const top = new Vector3().fromArray(model.top)
  const keys = new Set<number>()
  for (const vertices of verticesOf(model.index.lid)) {
    for (let i = 0; i < vertices.length; i += 3) {
      const point = new Vector3().fromArray(vertices, i).sub(middle).divideScalar(model.unit)
      // Both keys stand proud of the lid. One is turned almost upright.
      if (point.dot(front) > -2.8 || Math.abs(point.x) < 0.6) continue
      const [x, y] = point.x > 0 ? [1.755, -0.45] : [-1.8, -0.63]
      if (Math.hypot(point.x - x, point.dot(top) - y) > 0.6) keys.add(Math.sign(point.x))
    }
  }
  expect(keys).toEqual(new Set([-1, 1]))
})

it('sheds every part once, and its whole mass', () => {
  const leaves = alarmClockPattern.flatMap(flatten).filter(cell => !cell.children)
  // The glass comes out in splinters, never whole.
  expect(leaves.map(({ clock }) => clock!.piece).sort((a, b) => a - b)).toEqual(alarmClockPieces.map((_, i) => i).filter(i => i !== glassSkin))
  expect(leaves.reduce((sum, { volume }) => sum + volume, 0)).toBeCloseTo(1, 1)
})

it.each([['flat', 0, 0], ['cylinder', 0, 0], ['wedge', 0, 0], ['point', 0, 0]] as const)('folds its handle, then loses its bells, its glass, its front and its movement under the %s', (head, x, z) => {
  const clock = place({ head, x, z })
  run(180)
  expect(clock.fragments).toBeUndefined()
  simulation.drainSoundEvents()
  const effects = new FractureParticles()
  const sounds: string[] = []
  const seen: number[] = []
  simulation.move('lower')
  for (let i = 0; i < 540; i++) {
    run(1)
    if (clock.fragments && parts(clock) !== seen.at(-1)) {
      seen.push(parts(clock))
      // The handle is flat before the bells leave.
      if (parts(clock) === stages[1]) expect(caseOf(clock)!.bent!.fold).toBe(1)
    }
    sounds.push(...simulation.drainSoundEvents().filter(e => !['impact', 'coin'].includes(e.kind)).flatMap(shotsFor).map(shot => shot.group))
    effects.advance(simulation.workpieces, simulation.plateY, 0, simulation.residue)
    if (parts(clock) < stages[2]) expect(effects.particles).toHaveLength(0)
  }
  expect(seen).toEqual(stages)
  expect(sounds).toEqual([
    'car-fold', 'car-snap', 'coin-ring', 'spring-land', 'coin-ring', 'glass-shatter', 'glass-chip', 'can-crush', 'car-fold', 'spring-land', 'coin-spill',
  ])
  expect(new Set(effects.particles.map(p => p.kind))).toEqual(new Set(['glass']))
  simulation.move('raise')
  run(1800)
  expect(simulation.running).toBe(false)
  expect(clock.fragments!.reduce((sum, f) => sum + f.body.mass(), 0)).toBeCloseTo(clock.definition.mass, 4)
  simulation.drainSoundEvents()
  run(120)
  expect(simulation.drainSoundEvents()).toEqual([])
})

it.each([
  ['cylinder', -0.02, 0], ['wedge', -0.08, 0], ['cylinder', -0.08, Math.PI / 2], ['wedge', -0.08, Math.PI],
] as const)('folds the handle under an offset %s at z=%s with yaw %s', (head, z, yaw) => {
  const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw)
  const clock = place({ head, z, turn })
  run(120)
  simulation.move('lower')
  until(() => !!clock.fragments)
  expect(simulation.press.gap).toBeCloseTo(height * 0.75, 1)
  until(() => parts(clock) === stages[1])
  expect(parts(clock)).toBe(stages[1])
  expect(caseOf(clock)!.bent!.fold).toBe(1)
})

it('leaves a loose bell in flight alone when the tool is low elsewhere', () => {
  const clock = place()
  simulation.move('lower')
  until(() => parts(clock) === stages[1])
  const bell = clock.fragments!.find(f => f.geometry.clock!.piece === model.index['bell left'])!
  bell.body.setTranslation({ x: 0, y: 0.35, z: 1.5 }, true)
  const velocity = new Vector3(0, 2, 5)
  bell.body.setLinvel(velocity, true)
  clock.splitShard(bell, 0, undefined, fixedStep, new Vector3(0, 0.1, 0))
  expect(bell.body.linvel()).toMatchObject(velocity)
})

/** Transform the original GLB positions exactly as the display does, including the fragment origin. */
function meshPoints({ body, geometry, bent }: RigidFragment, vertices: Float32Array[], scale: number, visit: (p: Vector3) => void) {
  const { piece } = geometry.clock!
  const deform = clockDeformation(piece, bent ?? untouched, scale)
  const rotation = new Quaternion().copy(body.rotation())
  const position = body.translation()
  const point = new Vector3()
  for (const buffer of vertices) {
    for (let i = 0; i < buffer.length; i += 3) {
      point.fromArray(buffer, i).sub(alarmClockPieces[piece].center)
      visit(deform(point).multiplyScalar(scale).applyQuaternion(rotation).add(position))
    }
  }
}

/** Overlapping bounding boxes are normal while the dial slides out. Test edges against the actual triangles. */
function crosses(points: Vector3[], edges: number[], surface: Vector3[], faces: number[]) {
  const box = new Box3().setFromPoints(points)
  const triangles = []
  for (let i = 0; i < faces.length; i += 3) {
    const a = surface[faces[i]], b = surface[faces[i + 1]], c = surface[faces[i + 2]]
    const bounds = new Box3().setFromPoints([a, b, c])
    if (box.intersectsBox(bounds)) triangles.push({ a, b, c, bounds })
  }
  if (!triangles.length) return false
  const ray = new Ray(), hit = new Vector3()
  for (let i = 0; i < edges.length; i++) {
    const from = points[edges[i]], to = points[edges[i % 3 === 2 ? i - 2 : i + 1]]
    box.setFromPoints([from, to])
    ray.origin.copy(from)
    ray.direction.subVectors(to, from)
    for (const { a, b, c, bounds } of triangles) {
      if (box.intersectsBox(bounds) && ray.intersectTriangle(a, b, c, false, hit) &&
          hit.distanceToSquared(from) <= ray.direction.lengthSq()) return true
    }
  }
  return false
}

it.each([
  ['point', 0, 0], ['point', 0.03, 0], ['point', 0.01, -0.015], ['point', -0.1, -0.04], ['flat', 0, 0],
] as const)('keeps the dial clear of the case during a %s stroke at (%s, %s)', (head, x, z) => {
  const scale = 0.75
  const clock = place({ head, x, z, scale })
  const { verticesOf, facesOf } = clockModel()
  const wall = verticesOf(caseSkin), wallFaces = facesOf(caseSkin)
  const dial = verticesOf(model.index.dial), dialFaces = facesOf(model.index.dial)
  const { radius, length } = pressHeads.point
  run(120)
  simulation.move('lower')
  until(() => parts(clock) === stages[3])
  expect(parts(clock)).toBe(stages[3])
  const face = clock.fragments!.find(f => f.geometry.clock!.piece === model.index.dial)!
  let deepest = 0
  for (let tick = 0; tick <= 240; tick += 4) {
    const { gap } = simulation.press
    const metal: Vector3[] = [], card: Vector3[] = []
    meshPoints(caseOf(clock)!, wall, scale, p => {
      metal.push(p.clone())
      if (head === 'point') {
        const reach = radius * Math.min(1, (p.y - gap) / length)
        deepest = Math.max(deepest, reach - Math.hypot(p.x, p.z))
      }
    })
    meshPoints(face, dial, scale, p => card.push(p.clone()))
    const crossing = crosses(card, dialFaces, metal, wallFaces) || crosses(metal, wallFaces, card, dialFaces)
    expect(crossing, `dial crosses case after ${tick} ticks`).toBe(false)
    run(4)
  }
  if (head === 'point') expect(deepest).toBeLessThan(0.002)
  expect(simulation.press.gap).toBeLessThan(0.09)
})

it.each([0.5, 0.75, 1, 1.25])('keeps the bent model above the bed after release at size %s', scale => {
  const clock = place({ scale })
  run(120)
  simulation.move('lower')
  run(550)
  simulation.move('raise')
  run(1800)
  expect(parts(clock)).toBe(stages[4])
  const { verticesOf } = clockModel()
  for (const fragment of clock.fragments!) {
    const { piece } = fragment.geometry.clock!
    if (!clockParts[piece].bends) continue
    let low = Infinity
    meshPoints(fragment, verticesOf(piece), scale, point => {
      if (Math.abs(point.x) <= plateHalfWidth && Math.abs(point.z) <= plateHalfDepth) low = Math.min(low, point.y)
    })
    // A fragment can fly off the bed, but one centred on it must have a finite sample.
    const { x, z } = fragment.body.worldCom()
    if (Math.abs(x) <= plateHalfWidth && Math.abs(z) <= plateHalfDepth) expect(Number.isFinite(low)).toBe(true)
    expect(low, `mesh of part ${piece} in the bed`).toBeGreaterThan(-0.02)
  }
})

it.each([0.5, 0.75, 1.25])('flattens between the plate and the bed at size %s, and stays flat', scale => {
  const clock = place({ scale })
  simulation.move('lower')
  run(600)
  expect(parts(clock)).toBe(stages.at(-1))
  const strain = strainOf(caseOf(clock)!.bent!)
  expect(strain).toBeGreaterThan(0.6)
  // Neither the case nor the bells stop the plate.
  expect(simulation.press.gap).toBeLessThan(closedGap + 0.005)
  const { body } = caseOf(clock)!
  simulation.move('raise')
  let speed = 0
  for (let i = 0; i < 240; i++) {
    run(1)
    speed = Math.max(speed, body.linvel().y)
  }
  // The case doesn't jump as the plate leaves it, and doesn't spring back.
  expect(speed).toBeLessThan(0.8)
  expect(strainOf(caseOf(clock)!.bent!)).toBeGreaterThanOrEqual(strain)
})

const [ahead, side] = [new Vector3(1, 0, 0), new Vector3(0, 0, 1)]
it.each([
  ['on its back', new Quaternion().setFromAxisAngle(ahead, -Math.PI / 2)], ['on its face', new Quaternion().setFromAxisAngle(ahead, Math.PI / 2)],
  ['on its side', new Quaternion().setFromAxisAngle(side, Math.PI / 2)], ['upside down', new Quaternion().setFromAxisAngle(side, Math.PI)],
])('comes apart lying %s', (_, turn) => {
  const clock = place({ turn })
  run(240)
  simulation.move('lower')
  run(700)
  expect(parts(clock)).toBe(stages.at(-1))
  simulation.move('raise')
  run(1800)
  expect(simulation.running).toBe(false)
})

it.each([
  ['flat', 'standing', upright], ['cylinder', 'standing', upright], ['point', 'standing', upright],
  ['flat', 'on its face', new Quaternion().setFromAxisAngle(ahead, Math.PI / 2)], ['cylinder', 'on its face', new Quaternion().setFromAxisAngle(ahead, Math.PI / 2)],
  ['flat', 'on its back', new Quaternion().setFromAxisAngle(ahead, -Math.PI / 2)], ['cylinder', 'on its back', new Quaternion().setFromAxisAngle(ahead, -Math.PI / 2)],
] as const)('crushes what lies between the %s and the bed, %s', (head, _, turn) => {
  const clock = place({ head, turn })
  run(60)
  simulation.move('lower')
  run(640)
  const { gap } = simulation.press
  expect(gap).toBeLessThan(0.09)
  const names = clock.fragments!.map(part => [part.geometry.clock!.piece, part] as const).filter(([piece, { body }]) => piece < firstSplinter && body.translation().y > -0.2)
  for (const [piece, part] of names) {
    const [low, high] = reach(part)
    expect(low, `part ${piece} in the bed`).toBeGreaterThan(-0.02)
    if (head === 'flat') expect(high, `part ${piece} in the plate`).toBeLessThan(gap + 0.03)
  }
  // The bells and the movement give way too.
  expect(names.filter(([piece, { bent }]) => piece >= firstRigid && bent && strainOf(bent) > 0.1).length).toBeGreaterThan(1)
})

it('stays calm when the plate squeezes flat parts on the V-block', () => {
  simulation.loadSharedScene({
    head: 'flat', fixture: 'vblock', speed: 0.6, force: 2500,
    pieces: [{ id: 'alarmclock', scale: 0.75, pose: { position: { x: 0, y: 0.722, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }],
  })
  const clock = [...simulation.workpieces.values()][0]
  simulation.move('lower')
  let fastest = 0
  for (let i = 0; i < 800; i++) {
    run(1)
    for (const { body } of clock.fragments ?? []) fastest = Math.max(fastest, new Vector3().copy(body.linvel()).length())
  }
  expect(parts(clock)).toBe(stages.at(-1))
  expect(fastest).toBeLessThan(40)
  // A hull without a volume has no inertia, and the solver throws everything around.
  for (const { collider, geometry } of clock.fragments!) if (geometry.clock!.piece < firstSplinter) expect(collider.volume()).toBeGreaterThan(1e-7)
})

it.each([1, 2, 3, 4])('restores a clock stopped with %s layers off, and opens it on the next stroke', layers => {
  const clock = place()
  simulation.move('lower')
  until(() => parts(clock) === stages[layers])
  // Long enough to flatten the bells and the gears.
  if (layers === 4) run(120)
  simulation.move('raise')
  run(1800)
  expect(parts(clock)).toBe(stages[layers])
  // Whatever is still on the case is drawn and moved with it.
  expect(clock.fragments!.every(({ geometry }) => geometry.clock!.piece === caseSkin || clockParts[geometry.clock!.piece].layer <= layers)).toBe(true)
  const state = () => simulation.workpiece!.fragments?.map(f => [f.geometry.clock!.piece, f.body.translation(), f.bent])
  const partial = state()!
  const bounds = occupiedBounds(clock)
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
  run(700)
  expect(parts(simulation.workpiece!)).toBe(stages.at(-1))
}, 20000)

it('keeps the sounds of the glass, case and movement at the clock after the handle flies off', () => {
  const clock = place()
  simulation.move('lower')
  until(() => parts(clock) === stages[1])
  simulation.drainSoundEvents()
  for (const kind of ['fracture', 'buckle', 'spring']) {
    const count = parts(clock)
    until(() => parts(clock) > count)
    const sound = simulation.drainSoundEvents().find(event => event.kind === kind)
    expect(sound?.position, kind).toEqual(caseOf(clock)!.body.translation())
  }
})

it('rings the bells on impact and keeps every glass splinter silent', () => {
  const clock = place()
  simulation.move('lower')
  until(() => parts(clock) === stages[4])
  const monitor = new SoundMonitor()
  monitor.observeMotion([clock], fixedStep, false)
  monitor.drain()
  const glass = clock.fragments!.filter(({ geometry }) => geometry.clock!.piece >= firstSplinter)
  expect(glass).toHaveLength(29)
  const bells = clock.fragments!.filter(({ geometry }) => [model.index['bell left'], model.index['bell right']].includes(geometry.clock!.piece))
  expect(bells).toHaveLength(2)
  // Give only these bodies an impact large enough to trigger the sound monitor.
  for (const { body } of [...glass, ...bells]) body.setLinvel(new Vector3().copy(body.linvel()).setY(10), true)
  monitor.observeMotion([clock], fixedStep, false)
  const heard = monitor.drain()
  expect(heard.map(event => event.kind)).toEqual(['coin', 'coin'])
  expect(heard.map(event => event.position)).toEqual(bells.map(({ body }) => body.translation()))
})

it('keeps the glass cracked when a new tool smooths out a shallow dent', () => {
  const clock = place({ head: 'cylinder', speed: 0.3, force: 600 })
  run(180)
  simulation.move('lower')
  until(() => !!caseOf(clock)?.bent?.cracked)
  simulation.move('raise')
  run(900)
  expect(strainOf(caseOf(clock)!.bent!)).toBeGreaterThan(cracked)
  simulation.setHead('flat')
  simulation.move('lower')
  until(() => caseOf(clock)?.bent?.dents.at(-1)?.head === 'flat')
  simulation.move('raise')
  run(900)
  expect(strainOf(caseOf(clock)!.bent!)).toBeLessThan(cracked)
  expect(caseOf(clock)!.bent!.cracked).toBe(true)
  const scene = structuredClone(simulation.saveScene())
  simulation.clear()
  expect(simulation.loadScene(scene)).toBe(true)
  expect(caseOf(simulation.workpiece!)!.bent!.cracked).toBe(true)
})

it('only lets trapped parts overlap their own folded case until they escape', () => {
  simulation.loadSharedScene({
    head: 'flat', fixture: 'none', speed: 0.6, force: 2500,
    pieces: [-0.325, 0.325].map(x => ({
      id: 'alarmclock', scale: 0.75,
      pose: { position: { x, y: height * 0.375, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
    })),
  })
  run(120)
  const clocks = [...simulation.workpieces.values()]
  simulation.move('lower')
  run(520)
  for (const clock of clocks) {
    const core = caseOf(clock)!
    const trapped = clock.fragments!.filter(f => f.trappedBy)
    expect(trapped.length).toBeGreaterThan(0)
    for (const part of trapped) {
      expect(part.trappedBy).toBe(core.collider)
      expect(part.collider.collisionGroups()).toBe(core.collider.collisionGroups())
    }
  }
  const saved = restoreScene(structuredClone(simulation.saveScene()))
  try {
    const { world, workpieces, controller } = saved
    for (const clock of workpieces.values()) {
      const part = clock.fragments!.find(f => f.trappedBy)!
      expect(part.trappedBy).toBe(caseOf(clock)!.collider)
      expect(part.collider.activeHooks()).toBe(ActiveHooks.FILTER_CONTACT_PAIRS)
    }
    const policy = new ContactPolicy()
    policy.update(world, workpieces, controller)
    expect(world.integrationParameters.normalizedPredictionDistance).toBeCloseTo(pressSettings.speed.initial * fixedStep, 6)
    const single = new Map([...workpieces].slice(0, 1))
    policy.update(world, single, controller)
    expect(world.integrationParameters.normalizedPredictionDistance).toBeCloseTo(0.02, 6)
  } finally {
    disposeTrial(saved)
  }
  const escaped = clocks[0].fragments!.find(f => f.trappedBy)!
  simulation.move('raise')
  escaped.body.setTranslation({ x: 2, y: 0.5, z: 0 }, true)
  run(2)
  expect(escaped.trappedBy).toBeUndefined()
  expect(escaped.collider.activeHooks()).toBe(0)
})

it('breaks a fresh brick at its normal height beside two settled piles', () => {
  simulation.loadSharedScene({
    head: 'flat', fixture: 'none', speed: 0.6, force: 2500,
    pieces: [-0.32, 0.32].map(x => ({
      id: 'alarmclock', scale: 0.5,
      // The dial comes out forwards. Face the clocks away from the brick's landing spot.
      pose: { position: { x, y: height / 4, z: -0.65 }, orientation: { x: 0, y: 1, z: 0, w: 0 } },
    })),
  })
  run(120)
  simulation.move('lower')
  run(530)
  simulation.move('raise')
  run(1800)
  expect(simulation.running).toBe(false)
  for (const clock of simulation.workpieces.values()) expect(parts(clock)).toBe(stages[4])
  const brick = simulation.spawn('brick', { x: 0, z: 0.65 })
  if (!brick) throw new Error('No room for the brick beside the settled piles')
  run(120)
  const heightAtRest = occupiedBounds(brick).max.y
  expect(heightAtRest).toBeCloseTo(brick.definition.dimensions.height, 2)
  simulation.move('lower')
  until(() => !!brick.fragments)
  expect(brick.fragments!.length).toBeGreaterThan(1)
  expect(simulation.press.gap).toBeCloseTo(heightAtRest, 1)
})

it('stands where it was dropped', () => {
  for (const scale of [0.5, 0.75, 1]) for (const turn of [0, 0.25, 0.5, 0.75]) for (const lift of [0.3, 0.6]) {
    const position = { x: 0, y: height * scale / 2 + lift, z: 0 }
    const { x, y, z, w } = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn * 2 * Math.PI)
    simulation.loadSharedScene({ head: 'flat', fixture: 'none', speed: 0.6, force: 2500, pieces: [{ id: 'alarmclock', scale, pose: { position, orientation: { x, y, z, w } } }] })
    run(300)
    const { position: rest } = [...simulation.workpieces.values()][0].pose!
    expect(Math.hypot(rest.x, rest.z), `size ${scale}, turn ${turn}, from ${lift}`).toBeLessThan(0.1)
    expect(rest.y, `size ${scale}, turn ${turn}, from ${lift}`).toBeGreaterThan(height * scale * 0.48)
  }
})

it('lies still under a stopped press, so its crush can be undone', () => {
  for (const ticks of [280, 320, 360, 440, 560]) {
    place()
    run(60)
    simulation.move('lower')
    run(ticks)
    simulation.move('stop')
    run(240)
    let refused = 0
    for (let i = 0; i < 120; i++) {
      run(1)
      if (!simulation.canSpawn) refused++
    }
    expect(refused, `${ticks} ticks down`).toBeLessThan(6)
  }
})
