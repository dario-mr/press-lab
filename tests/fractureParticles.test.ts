import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { PerspectiveCamera, type Mesh } from 'three'
import { FractureParticles, ParticleDisplay } from '../src/rendering/fractureParticles'
import { VacuumVortex } from '../src/rendering/vacuumVortex'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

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
  ['glass', ['glass', 'dust']],
  ['melon', ['juice']],
  ['egg', ['juice', 'chip', 'yolk']],
  ['apple', ['juice']],
  ['mug', ['chip']],
  ['bulb', ['glass', 'dust']],
  ['concrete', ['dust', 'chip']],
] as const)('emits one material-specific burst when a %s breaks and clears it on deletion', (id, kinds) => {
  const effects = new FractureParticles()
  const piece = simulation.spawn(id, { x: 0, z: 0 })!
  const advance = (dt: number) => effects.advance(simulation.workpieces, simulation.plateY, dt)
  expect(advance(fixedStep)).toBe(0)
  piece.observeCompression(1e5, 1)
  const count = advance(fixedStep)
  expect(new Set(effects.particles.map(p => p.kind))).toEqual(new Set(kinds))
  expect(advance(0)).toBe(count)
  expect(advance(fixedStep)).toBe(count)
  simulation.clear()
  expect(advance(0)).toBe(0)
})

it('delays laptop glass and sparks until the display fails, then only emits local glass', () => {
  const effects = new FractureParticles()
  const piece = simulation.spawn('laptop', { x: 0, z: 0 })!
  piece.observeCompression(1e5, 1)
  const advance = () => effects.advance(simulation.workpieces, simulation.plateY, fixedStep)
  expect(advance()).toBe(0)
  simulation.move('lower')
  for (let i = 0; i < 700 && piece.fragments!.length === 2; i++) simulation.advance(fixedStep)
  expect(advance()).toBeGreaterThan(0)
  expect(new Set(effects.particles.map(p => p.kind))).toEqual(new Set(['glass', 'spark']))
  for (let i = 0; i < 140; i++) advance()
  expect(advance()).toBe(0)
  const shard = piece.fragments!.find(item => item.geometry.panel === 'screen' && item.geometry.children)!
  expect(piece.splitShard(shard, 1e5)).toBe(true)
  expect(advance()).toBe(2)
  expect(effects.particles.every(p => p.kind === 'glass')).toBe(true)
  for (let i = 0; i < 140; i++) advance()
  expect(advance()).toBe(0)
})

it('stops juice on the bed without bouncing and eventually releases the batch', () => {
  const effects = new FractureParticles()
  const piece = simulation.spawn('melon', { x: 0, z: 0 })!
  piece.observeCompression(1e5, 1)
  const advance = () => effects.advance(simulation.workpieces, simulation.plateY, fixedStep)
  expect(advance()).toBeGreaterThan(0)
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
})

it('keeps an egg yolk where it settled, across later frames and a restored scene', () => {
  const effects = new FractureParticles()
  const piece = simulation.spawn('egg', { x: 0, z: 0 })!
  piece.observeCompression(1e5, 1)
  const advance = () => effects.advance(simulation.workpieces, simulation.plateY, fixedStep)
  advance()
  for (let i = 0; i < 400; i++) advance()
  expect(advance()).toBe(0)
  const yolk = effects.particles.find(p => p.kind === 'yolk')!
  expect(yolk.landedAt).toBeDefined()
  expect(piece.yolk).toEqual({ x: yolk.position.x, y: yolk.position.y, z: yolk.position.z, flattening: 0 })
  // A later stroke leaves the spill flatter even after release.
  effects.advance(simulation.workpieces, 0.14, fixedStep)
  expect(piece.yolk!.flattening).toBeGreaterThan(0.5)
  const spread = piece.yolk!.flattening
  advance()
  expect(piece.yolk!.flattening).toBe(spread)
  expect(piece.saveState().yolk).toEqual(piece.yolk)

  const restored = new FractureParticles()
  piece.restoredFragments = piece.fragments
  expect(restored.advance(simulation.workpieces, simulation.plateY, fixedStep)).toBe(0)
  expect(restored.particles.map(p => [p.kind, p.position])).toEqual([['yolk', yolk.position]])
})

it('gives the vacuum a spilled yolk and white, and keeps its own', () => {
  const display = new ParticleDisplay()
  display.prepareWarmup()
  const camera = new PerspectiveCamera()
  expect(display.spills().children).toHaveLength(0)
  simulation.spawn('egg', { x: 0, z: 0 })!.observeCompression(1e5, 1)
  for (let i = 0; i < 400; i++) display.update(simulation.workpieces, simulation.plateY, camera, fixedStep)
  const dispose = vi.spyOn((display.group.children[0] as Mesh).geometry, 'dispose')
  const vortex = new VacuumVortex()
  expect(vortex.start(display.spills())).toBeGreaterThan(0)
  expect(vortex.group.children).toHaveLength(3) // white, yolk and hose
  vortex.cancel()
  expect(dispose).not.toHaveBeenCalled()
  display.dispose()
})
