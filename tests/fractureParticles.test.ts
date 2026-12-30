import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { InstancedMesh, Line3, Matrix4, PerspectiveCamera, Quaternion, Vector3, type Mesh } from 'three'
import { scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { crackEdges, edgeStride } from '../src/rendering/crackEdges'
import { FractureParticles, ParticleDisplay } from '../src/rendering/fractureParticles'
import { VacuumVortex } from '../src/rendering/vacuumVortex'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'
import { returnRam } from './returnRam'

let simulation: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => {
  simulation = new PressSimulation('empty')
  simulation.resetExperiment()
})
afterEach(() => simulation.dispose())

it.each([
  ['brick', ['chip', 'dust']],
  ['tile', ['chip', 'dust']],
  ['crate', ['chip', 'dust', 'splinter']],
  ['laptop', []],
  ['keyboard', []],
  ['toycar', []],
  ['alarmclock', []],
  ['lavalamp', ['glass']],
  ['glass', ['glass', 'dust']],
  ['melon', ['juice', 'crumb', 'chip']],
  ['egg', ['juice', 'chip', 'yolk']],
  ['apple', ['juice']],
  ['mug', ['chip']],
  ['soap', ['chip']],
  ['bulb', ['glass', 'dust']],
  ['concrete', ['dust', 'chip']],
] as const)('emits one material-specific burst when a %s breaks and clears it on deletion', (id, kinds) => {
  const effects = new FractureParticles()
  const piece = simulation.spawn(id, { x: 0, z: 0 })!
  const advance = (dt: number) => effects.advance(simulation.workpieces, simulation.plateY, dt, simulation.residue)
  expect(advance(fixedStep)).toBe(0)
  piece.observeCompression(1e5, 1)
  const count = advance(fixedStep)
  expect(new Set(effects.particles.map(p => p.kind))).toEqual(new Set(kinds))
  expect(advance(0)).toBe(count)
  expect(advance(fixedStep)).toBe(count)
  simulation.clear()
  expect(advance(0)).toBe(0)
})

it('breathes a little dust from an opening crack, and none from a crack that was already there', () => {
  const piece = simulation.spawn('brick', { x: 0, z: 0 })!
  const { forceThreshold, sustainedSeconds } = workpieceDefinitions.brick.material.fracture
  const advance = (effects: FractureParticles) => effects.advance(simulation.workpieces, simulation.plateY, 0, simulation.residue)
  const press = (share: number) => piece.observeCompression(forceThreshold * 1.1, sustainedSeconds * share,
    () => ({ head: 'point', point: [0, 0.24, 0], rotation: [0, 0, 0, 1] }))
  // Works out the pieces, as the simulation does once a crack starts.
  const crack = (share: number) => { press(share); piece.crackAhead() }
  const effects = new FractureParticles()
  expect(advance(effects)).toBe(0)
  crack(0.6)
  const puffs = advance(effects)
  expect(puffs).toBeGreaterThan(0)
  expect(puffs).toBeLessThan(8)
  expect(effects.particles.every(({ kind }) => kind === 'dust')).toBe(true)
  expect(advance(effects)).toBe(puffs)
  expect(advance(new FractureParticles())).toBe(0)
})

it.each(['glass', 'mug', 'ice', 'concrete', 'soap'] as const)('starts %s debris on the scaled, rotated preview seams', id => {
  const effects = new FractureParticles()
  const piece = simulation.spawn(id, { x: 0.1, z: 0 })!
  const scale = 0.73
  const position = new Vector3(0.1, 0.8, -0.2)
  const orientation = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.61)
  expect(piece.resize(scaledWorkpiece(piece.definition, scale), { position, orientation })).toBe(true)
  piece.observeCompression(1e5, 1)
  const edges = crackEdges(piece.fractureDefinition)
  effects.advance(simulation.workpieces, simulation.plateY, 0, simulation.residue)
  expect(effects.particles.length).toBeGreaterThan(0)
  const line = new Line3(), nearest = new Vector3()
  const inverse = orientation.clone().invert()
  for (const particle of effects.particles) {
    const p = particle.position.clone().sub(position).applyQuaternion(inverse).divideScalar(scale)
    let distance = Infinity
    for (let i = 0; i < edges.length; i += edgeStride) {
      line.start.fromArray(edges, i)
      line.end.fromArray(edges, i + 3)
      distance = Math.min(distance, line.closestPointToPoint(p, true, nearest).distanceTo(p))
    }
    expect(distance).toBeLessThan(1e-5)
  }
})

it.each(['glass', 'bulb', 'crate', 'concrete'] as const)('sheds only small %s debris on a second split', id => {
  const piece = simulation.spawn(id, { x: 0, z: 0 })!
  const effects = new FractureParticles()
  const advance = () => effects.advance(simulation.workpieces, simulation.plateY, 0, simulation.residue)
  piece.observeCompression(1e5, 1)
  const first = advance()
  const coarse = effects.particles.filter(p => !p.fine && p.kind !== 'dust')
  expect(coarse.length).toBeGreaterThan(0)
  const parent = piece.fragments!.find(f => !f.geometry.bulbBase && f.geometry.children)!
  parent.body.setTranslation({ x: 3, y: 1, z: 0 }, true)
  expect(piece.splitShard(parent, 1e5)).toBe(true)
  const count = advance()
  const later = effects.particles.slice(first)
  const chips = later.filter(p => p.kind !== 'dust')
  expect(chips.length).toBeGreaterThan(0)
  expect(chips.every(p => p.fine && p.size < Math.min(...coarse.map(c => c.size)))).toBe(true)
  expect(later.every(p => p.position.x > 1.5)).toBe(true)
  expect(advance()).toBe(count)
})

it('sprays laptop glass as the display cracks, then battery sparks as the case bursts', () => {
  const effects = new FractureParticles()
  const piece = simulation.spawn('laptop', { x: 0, z: 0 })!
  piece.observeCompression(1e5, 1)
  const advance = () => effects.advance(simulation.workpieces, simulation.plateY, fixedStep, simulation.residue)
  const kinds = () => new Set(effects.particles.map(p => p.kind))
  expect(advance()).toBe(0)
  simulation.move('lower')
  for (let i = 0; i < 700 && piece.fragments!.length === 2; i++) simulation.advance(fixedStep)
  expect(advance()).toBeGreaterThan(0)
  expect(kinds()).toEqual(new Set(['glass']))
  for (let i = 0; i < 700 && piece.fragments!.some(f => f.geometry.laptop === 'deck'); i++) simulation.advance(fixedStep)
  for (let i = 0; i < 140; i++) effects.advance(new Map(), simulation.plateY, fixedStep, simulation.residue)
  expect(advance()).toBeGreaterThan(0)
  expect(kinds()).toEqual(new Set(['glass', 'spark']))
  const spark = effects.particles.find(p => p.kind === 'spark')!
  spark.position.set(0, 0.01, 0)
  spark.velocity.set(1, -2, 0)
  for (let i = 0; i < 140; i++) advance()
  expect(simulation.residue.marks.some(m => m.kind === 'graphite' && !m.head)).toBe(true)
  expect(advance()).toBe(0)
})

it('sheds less loose debris at a lower density, but every drop of juice', () => {
  const egg = simulation.spawn('egg', { x: 0, z: 0 })!
  const [full, sparse] = [new FractureParticles(), new FractureParticles()]
  sparse.density = 0.3
  egg.observeCompression(1e5, 1)
  const count = (effects: FractureParticles, kind: string) => effects.particles.filter(p => p.kind === kind).length
  for (const effects of [full, sparse]) effects.advance(simulation.workpieces, simulation.plateY, 0, simulation.residue)
  expect(count(sparse, 'juice')).toBe(count(full, 'juice'))
  expect(count(sparse, 'chip')).toBe(Math.ceil(count(full, 'chip') * 0.3))
})

it('stops juice on the bed without bouncing and leaves every drop as a stain', () => {
  const effects = new FractureParticles()
  const piece = simulation.spawn('melon', { x: 0, z: 0 })!
  piece.observeCompression(1e5, 1)
  const advance = () => effects.advance(simulation.workpieces, simulation.plateY, fixedStep, simulation.residue)
  advance()
  const drops = effects.particles.filter(p => p.kind === 'juice').length
  expect(drops).toBeGreaterThan(0)
  const drop = effects.particles[0]
  drop.position.set(0, 0.01, 0)
  drop.velocity.set(1, -3, 0)
  advance()
  const landed = drop.position.clone()
  expect(landed.y).toBe(0)
  expect(drop.landedAt).toBeDefined()
  advance()
  expect(drop.position).toEqual(landed)
  for (let i = 0; i < 350; i++) advance()
  expect(advance()).toBe(0)
  expect(simulation.residue.juice).toHaveLength(drops)
  // Red crumbs of pulp leave wet marks, and dark seeds stay whole.
  expect(simulation.residue.marks.length).toBeGreaterThan(0)
  for (const { kind, color } of simulation.residue.marks) expect(kind).toBe(color >> 16 < 0x50 ? 'fragment' : 'juice')
  expect(simulation.residue.juice).toContainEqual(expect.objectContaining({ x: landed.x, y: 0, z: landed.z }))
})

it('keeps settled dust through deletion, undo and a saved scene until the bench is cleared', () => {
  const effects = new FractureParticles()
  const piece = simulation.spawn('concrete', { x: 0, z: 0 })!
  const clean = structuredClone(simulation.saveScene())
  piece.observeCompression(1e5, 1)
  for (let i = 0; i < 200; i++) effects.advance(simulation.workpieces, simulation.plateY, fixedStep, simulation.residue)
  const settled = [...simulation.residue.dust]
  expect(settled.length).toBeGreaterThan(0)
  simulation.remove(piece.id)
  expect(simulation.residue.dust).toEqual(settled)
  expect(simulation.snapshot()).toMatchObject({ workpieceCount: 0, soiled: true })
  const soiled = structuredClone(simulation.saveScene())
  simulation.clear()
  expect(simulation.snapshot().soiled).toBe(false)
  returnRam(simulation)
  simulation.travelHistory('undo')
  expect(simulation.residue.dust).toEqual(settled)
  simulation.loadScene(clean)
  expect(simulation.residue.dust).toEqual([])
  simulation.loadScene(soiled)
  expect(simulation.residue.dust).toEqual(settled)
})

it('leaves no dust where ice frost melts', () => {
  const effects = new FractureParticles()
  simulation.spawn('ice', { x: 0, z: 0 })!.observeCompression(1e5, 1)
  for (let i = 0; i < 200; i++) effects.advance(simulation.workpieces, simulation.plateY, fixedStep, simulation.residue)
  expect(simulation.residue.dust).toEqual([])
  expect(simulation.residue.marks.some(m => m.kind === 'water')).toBe(true)
})

it('keeps an egg yolk where it settled, across later frames and a restored scene', () => {
  const effects = new FractureParticles()
  const piece = simulation.spawn('egg', { x: 0, z: 0 })!
  piece.observeCompression(1e5, 1)
  const advance = () => effects.advance(simulation.workpieces, simulation.plateY, fixedStep, simulation.residue)
  advance()
  for (let i = 0; i < 400; i++) advance()
  expect(advance()).toBe(0)
  const yolk = effects.particles.find(p => p.kind === 'yolk')!
  expect(yolk.landedAt).toBeDefined()
  expect(piece.yolk).toEqual({ x: yolk.position.x, y: yolk.position.y, z: yolk.position.z, flattening: 0 })
  // A later stroke leaves the spill flatter even after release.
  effects.advance(simulation.workpieces, 0.14, fixedStep, simulation.residue)
  expect(piece.yolk!.flattening).toBeGreaterThan(0.5)
  const spread = piece.yolk!.flattening
  advance()
  expect(piece.yolk!.flattening).toBe(spread)
  expect(piece.saveState().yolk).toEqual(piece.yolk)

  const restored = new FractureParticles()
  piece.restoredFragments = piece.fragments
  expect(restored.advance(simulation.workpieces, simulation.plateY, fixedStep, simulation.residue)).toBe(0)
  expect(restored.particles.map(p => [p.kind, p.position])).toEqual([['yolk', yolk.position]])
})

it('gives the vacuum a spilled yolk, white and juice, and keeps its own', () => {
  const display = new ParticleDisplay()
  display.prepareWarmup()
  const camera = new PerspectiveCamera()
  expect(display.spills().children).toHaveLength(0)
  simulation.spawn('egg', { x: 0, z: 0 })!.observeCompression(1e5, 1)
  for (let i = 0; i < 400; i++) display.update(simulation.workpieces, simulation.plateY, camera, fixedStep, simulation.residue)
  const dispose = vi.spyOn((display.group.children[0] as Mesh).geometry, 'dispose')
  const vortex = new VacuumVortex()
  expect(vortex.start(display.spills())).toBeGreaterThan(0)
  expect(vortex.group.children).toHaveLength(4) // white, yolk, juice and hose
  vortex.cancel()
  expect(dispose).not.toHaveBeenCalled()
  display.dispose()
})

it('wipes a broken egg and the tool without replacing the pieces or reviving the spill', () => {
  const effects = new FractureParticles()
  const egg = simulation.spawn('egg', { x: 0, z: 0 })!
  egg.observeCompression(1e5, 1)
  const advance = () => effects.advance(simulation.workpieces, 0.18, fixedStep, simulation.residue)
  for (let i = 0; i < 400; i++) advance()
  const marks = simulation.residue.marks
  expect(marks.some(m => m.head === 'flat' && m.kind === 'juice')).toBe(true)
  expect(marks.some(m => m.kind === 'fragment')).toBe(true)
  const fragments = egg.fragments
  simulation.clean()
  expect(egg.fragments).toBe(fragments)
  expect(simulation.soiled).toBe(false)
  expect(advance()).toBe(0)
  simulation.travelHistory('undo')
  expect(simulation.residue.marks).toEqual(marks)
  expect(Array.from(simulation.workpieces.values())[0].yolk).toBeDefined()
  simulation.travelHistory('redo')
  expect(advance()).toBe(0)
  expect(simulation.soiled).toBe(false)
})

it('leaves wax from the pressed crayons on the bed and the flat plate', () => {
  const effects = new FractureParticles()
  const draft = simulation.beginCataloguePlacement('crayons')!
  simulation.applyPlacement(draft, simulation.alignDraft(draft, draft.initialPose))
  for (let i = 0; i < 180; i++) simulation.advance(fixedStep)
  simulation.move('lower')
  for (let i = 0; i < 950; i++) {
    simulation.advance(fixedStep)
    effects.advance(simulation.workpieces, simulation.plateY, fixedStep, simulation.residue)
  }
  expect(simulation.residue.marks.some(m => !m.head && m.kind === 'wax')).toBe(true)
  expect(simulation.residue.marks.some(m => m.head === 'flat' && m.kind === 'wax')).toBe(true)
})

it('mixes overlapping doll paint without recoloring a previously saved scene', () => {
  const effects = new FractureParticles()
  simulation.spawn('dolls', { x: 0, z: 0 })!.observeCompression(1e5, 1)
  const advance = () => effects.advance(simulation.workpieces, simulation.plateY, fixedStep, simulation.residue)
  advance()
  const flakes = effects.particles.filter(p => p.kind === 'splinter')
  effects.particles.splice(0, effects.particles.length, ...flakes.slice(0, 2))
  for (const [i, flake] of effects.particles.entries()) {
    flake.position.set(0, 0.005 + i * 0.01, 0)
    flake.velocity.set(0, -1, 0)
    flake.color.set(i ? 0x00ff00 : 0xff0000)
  }
  advance()
  const saved = simulation.saveScene()
  expect(saved.residue.marks).toHaveLength(1)
  const first = saved.residue.marks[0].color
  advance()
  const [a, b] = simulation.residue.marks
  expect(a.kind).toBe('paint')
  expect(a.color).toEqual(b.color)
  expect(a.color).not.toEqual(first)
  expect(saved.residue.marks[0].color).toBe(first)
})

it('carries a stain with its own tool through a head change and reload', () => {
  const display = new ParticleDisplay()
  const camera = new PerspectiveCamera()
  simulation.residue.marks.push({ head: 'wedge', kind: 'paint', x: 0, y: 0, z: 0, size: 0.02, turn: 0, color: 0xff0000 })
  const saved = structuredClone(simulation.saveScene())
  simulation.clean()
  simulation.loadScene(saved)
  const draw = (y: number, head: 'wedge' | 'point') => {
    display.update(simulation.workpieces, y, camera, fixedStep, simulation.residue, head)
    const matrix = new Matrix4()
    const batch = display.group.children.find(mesh => mesh.visible && mesh instanceof InstancedMesh)
    if (!(batch instanceof InstancedMesh)) return
    batch.getMatrixAt(0, matrix)
    return matrix.elements[13]
  }
  expect(draw(0.3, 'wedge')).toBeCloseTo(0.2)
  expect(draw(1, 'point')).toBeUndefined()
  expect(draw(1, 'wedge')).toBeCloseTo(0.9)
  display.dispose()
})

it('sweeps the spill off the bench and cancels on undo', () => {
  const display = new ParticleDisplay()
  const camera = new PerspectiveCamera()
  const stain = { x: 0.35, y: 0, z: 0.1, turn: 0, size: 0.02, color: 0xff0000 }
  simulation.residue.juice.push(stain)
  display.update(simulation.workpieces, simulation.plateY, camera, fixedStep, simulation.residue)
  simulation.clean()
  const { sweep } = display
  display.clean(simulation.residue, camera, [])
  const matrix = new Matrix4()
  const stainCopy = sweep.group.children.at(-1) as InstancedMesh
  stainCopy.getMatrixAt(0, matrix)
  expect(matrix.elements[12]).toBeCloseTo(stain.x)
  expect(sweep.update(10, simulation.residue)).toBe(true) // first frame after idle
  for (let i = 0; i < 26; i++) sweep.update(1 / 60, simulation.residue)
  stainCopy.getMatrixAt(0, matrix)
  expect(matrix.elements[12]).toBeGreaterThan(stain.x)
  for (let i = 0; i < 30; i++) sweep.update(1 / 60, simulation.residue)
  expect(sweep.group.visible).toBe(false)
  display.clean(simulation.residue, camera, [])
  simulation.travelHistory('undo')
  expect(sweep.update(1 / 60, simulation.residue)).toBe(false)
  expect(simulation.residue.juice).toEqual([stain])
  display.dispose()
})
