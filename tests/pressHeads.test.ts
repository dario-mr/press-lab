import { init, Ray, type RigidBody, type RoundCylinder } from '@dimforge/rapier3d-compat'
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { bedFixtureIds } from '../src/simulation/bedFixtures'
import { pressHeadIds, pressHeads, ramRadius, type PressHead } from '../src/simulation/pressHeads'
import { occupiedBounds } from '../src/simulation/placement'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'
import { returnRam } from './returnRam'

let sim: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { sim = new PressSimulation('empty') })
afterEach(() => sim.dispose())

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) sim.advance(fixedStep)
  return sim.snapshot()
}

// Height at which a ray cast straight up first meets the solid tool, or Infinity if it passes.
function underside(x: number, z = 0, plate = sim.press.headCollider!.parent()!) {
  let lowest = Infinity
  for (let i = 0; i < plate.numColliders(); i++) {
    if (!plate.collider(i).isEnabled()) continue
    const toi = plate.collider(i).castRay(new Ray({ x, y: -1, z }, { x: 0, y: 1, z: 0 }), 10, true)
    if (toi >= 0) lowest = Math.min(lowest, toi - 1)
  }
  return lowest
}

it('replaces the flat plate and its carriage with each head on the end of the ram', () => {
  const flatGap = sim.snapshot().gap
  expect(sim.press.headCollider).toBeUndefined()
  let plate: RigidBody | undefined
  for (const head of ['point', 'wedge', 'cylinder'] as const) {
    sim.setHead(head)
    plate = sim.press.headCollider!.parent()!
    const { gap, head: fitted } = sim.snapshot()
    expect(fitted).toBe(head)
    expect(plate.numColliders()).toBe(3)
    // An open press stays open: the ram keeps its place, so a longer head opens its tip lower.
    expect(gap).toBeCloseTo(flatGap - pressHeads[head].depth, 3)
    expect(underside(0)).toBeCloseTo(gap, 2)
    // Only the head is solid; nothing of the plate or its carriage remains beside it.
    expect(underside(0.6)).toBe(Infinity)
  }
  // The punch is exactly as wide as the ram, its rounded edge included.
  const punch = sim.press.headCollider!.shape as RoundCylinder
  expect(punch.radius + punch.borderRadius).toBeCloseTo(ramRadius, 6)
  expect(underside(ramRadius + 0.005)).toBe(Infinity)
  sim.setHead('point')
  // The cone narrows downwards.
  expect(underside(pressHeads.point.radius * 0.6)).toBeGreaterThan(sim.snapshot().gap + 0.1)
  sim.setHead('flat')
  expect(sim.press.headCollider).toBeUndefined()
  expect(plate!.numColliders()).toBe(1)
  expect(sim.snapshot().gap).toBeCloseTo(flatGap, 3)
  expect(underside(0.6, 0.6, plate)).toBeCloseTo(flatGap, 2)
})

it.each<[PressHead, boolean]>([['flat', false], ['cylinder', false], ['wedge', true], ['point', true]])(
  'concentrates 700 N under a %s head: brick breaks %s', (head, breaks) => {
    // The single-specimen trial reports the contact load.
    sim.reset('brick')
    sim.setHead(head)
    expect(sim.press.head).toBe(head)
    sim.setMaxForce(700)
    sim.move('lower')
    for (let i = 0; i < 900 && !sim.workpiece!.fragments; i++) run(1)
    if (breaks) expect(sim.workpiece!.fragments!.length).toBeGreaterThan(1)
    else expect(sim.workpiece!.fragments).toBeUndefined()
    if (!breaks) {
      const held = sim.snapshot()
      expect(held.phase).toBe('Force limited')
      // The reading is the real force, never the concentrated one.
      expect(held.contactLoad).toBeCloseTo(700, -1)
    }
  })

it.each([['brick', 260], ['ice', 170], ['concrete', 380]] as const)('breaks a %s with %i N only when part of the wedge hangs over its side', (id, force) => {
  function breaks(x: number, z: number) {
    sim.resetExperiment()
    const { defaultPose } = scaledWorkpiece(workpieceDefinitions[id], 0.75)
    sim.loadSharedScene({
      head: 'wedge', fixture: 'none', speed: 0.6, force,
      pieces: [{ id, scale: 0.75, pose: { ...defaultPose, position: { ...defaultPose.position, x, z } } }],
    })
    run(40)
    sim.move('lower')
    run(420)
    return !!sim.workpiece!.fragments
  }
  const { depth } = scaledWorkpiece(workpieceDefinitions[id], 0.75).dimensions
  expect(breaks(0, 0)).toBe(false)
  // Still along the whole edge, just not in the middle.
  expect(breaks(0.12, 0)).toBe(false)
  expect(breaks(0, depth / 2)).toBe(true)
})

it('changes heads only while the press is stationary', () => {
  sim.move('lower')
  run(60)
  const { gap, fittableHeads } = sim.snapshot()
  expect(fittableHeads).toEqual([])
  sim.setHead('point')
  expect(sim.press.head).toBe('flat')
  expect(sim.press.command).toBe('lower')
  expect(run(1).gap).toBeLessThan(gap)

  sim.resetPress()
  run(5)
  expect(sim.snapshot().fittableHeads).toEqual([])
  returnRam(sim)
  expect(sim.snapshot().fittableHeads).toEqual(pressHeadIds)
})

it('swaps heads part way down, keeping the tip unless something lies beneath it', () => {
  sim.move('lower')
  run(60)
  sim.move('stop')
  run(10)
  const { gap } = sim.snapshot()
  expect(sim.snapshot().fittableHeads).toEqual(pressHeadIds)
  for (const head of ['point', 'flat'] as const) {
    sim.setHead(head)
    expect(sim.press.head).toBe(head)
    expect(sim.snapshot().gap).toBeCloseTo(gap, 3)
  }

  sim.resetPress()
  returnRam(sim)
  const brick = sim.spawn('brick', { x: 0, z: 0 })!
  run(60)
  sim.setMaxForce(300)
  sim.move('lower')
  for (let i = 0; i < 900 && sim.snapshot().phase !== 'Force limited'; i++) run(1)
  const top = occupiedBounds(brick).max.y
  expect(sim.snapshot().gap).toBeCloseTo(top, 1)
  sim.move('stop')
  run(10)
  sim.setHead('point')
  expect(sim.press.head).toBe('point')
  // The point rests clear of the brick instead of appearing inside it.
  expect(sim.snapshot().gap).toBeGreaterThanOrEqual(top)
  expect(sim.snapshot().gap).toBeLessThan(top + 0.02)
  expect(brick.fragments).toBeUndefined()
})

it('measures each broken piece once for a whole reading', () => {
  const glass = sim.spawn('glass', { x: 0, z: 0 })!
  run(60)
  sim.move('lower')
  for (let i = 0; i < 900 && !glass.fragments; i++) run(1)
  sim.move('stop')
  for (let i = 0; i < 60 && !sim.canSpawn; i++) run(1)
  const measured = vi.spyOn(glass.fragments![0].body, 'translation')
  const { fittableHeads, fittableFixtures } = sim.snapshot()
  expect(measured).toHaveBeenCalledTimes(1)
  // The shared measurement gives the same answers as separate ones.
  expect(fittableHeads).toEqual(pressHeadIds.filter(head => sim.canFitHead(head)))
  expect(fittableFixtures).toEqual(bedFixtureIds.filter(fixture => sim.canFitFixture(fixture)))
})

it('lets objects sit beside a narrow head where the carriage would be', () => {
  sim.setHead('point')
  const draft = sim.beginCataloguePlacement('brick')!
  // Level with the ram's end, clear of the point, where the flat plate and carriage would be.
  const beside = { ...draft.initialPose, position: { x: 0.6, y: sim.snapshot().gap + 0.2, z: 0 } }
  expect(sim.validateDraft(draft, beside)).toBe(true)
  expect(sim.validateDraft(draft, { ...beside, position: { ...beside.position, x: 0 } })).toBe(false)
  sim.cancelPlacement(draft)
  sim.setHead('flat')
  expect(sim.validateDraft(sim.beginCataloguePlacement('brick')!, beside)).toBe(false)
})

it('refuses a head that even fully open would sit inside an object', () => {
  const draft = sim.beginCataloguePlacement('brick')!
  // Held in the air under the open plate, higher than any longer head's open tip.
  sim.applyPlacement(draft, { ...draft.initialPose, position: { x: 0, y: 1.7, z: 0 } })
  expect(sim.snapshot().fittableHeads).toEqual(['flat'])
  sim.setHead('point')
  expect(sim.press.head).toBe('flat')
})

it('makes the ram above a head solid only while a spring is in the scene', () => {
  sim.setHead('point')
  for (const [id, solid] of [['brick', false], ['spring', true]] as const) {
    const draft = sim.beginCataloguePlacement(id)!
    sim.applyPlacement(draft, sim.alignDraft(draft, { ...draft.initialPose, position: { x: 3, y: 0, z: 0 } }))
    run(1)
    expect(sim.press.ramCollider!.isEnabled()).toBe(solid)
  }
  sim.travelHistory('undo')
  run(1)
  expect(sim.press.ramCollider!.isEnabled()).toBe(false)
})

it('restores the head with undo and saved scenes', () => {
  sim.setHead('wedge')
  const scene = sim.saveScene()
  sim.setHead('cylinder')
  sim.travelHistory('undo')
  expect(sim.press.head).toBe('wedge')
  expect(sim.press.headCollider!.parent()!.numColliders()).toBe(3)
  expect(underside(0)).toBeCloseTo(sim.snapshot().gap, 2)

  sim.setHead('flat')
  expect(sim.loadScene(scene)).toBe(true)
  expect(sim.snapshot().head).toBe('wedge')
  expect(underside(0)).toBeCloseTo(sim.snapshot().gap, 2)
})

// Zero drops the mug the way the app does, with the point off the cup's centre towards the wall.
it.each([0, 1])('reaches into the mug and only breaks it against the floor, centring %s', centring => {
  sim.setHead('point')
  const { width, depth } = workpieceDefinitions.mug.dimensions
  const mug = sim.spawn('mug', { x: centring * (width - depth) / 2, z: 0 })!
  sim.move('lower')
  for (let i = 0; i < 900 && sim.press.gap > 0.2; i++) sim.advance(fixedStep)
  expect(sim.press.gap).toBeLessThanOrEqual(0.2)
  expect(mug.lifecycle).toBe('active')
  run(520)
  expect(mug.lifecycle).toBe('fractured')
})

// Soft shells collide at their vertices, so large stiff triangles let a sharp tip through.
it.each([
  ['can', 0, 1], ['can', -0.14, 1], ['bottle', 0, 1], ['bottle', -0.14, 1],
  ['bottle', 0, 1.5], ['bottle', 0.05, 1.5], ['bottle', 0, 2],
] as const)('dents a %s on its side without piercing the wall (%s m along, scale %s)', (id, along, scale) => {
  const half = workpieceDefinitions[id].dimensions.height * scale / 2
  sim.loadSharedScene({
    ...sim.shareScene(), head: 'point', speed: 0.6, force: 2500,
    pieces: [{ id, scale, pose: { position: { x: half + along, y: scale > 1 ? 0.5 : 0.3, z: 0 }, orientation: { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 } } }],
  }, { settle: true })
  checkTipContact()
})

it.each([
  ['carton', 0, 0], ['carton', 0.07, 0],
  ['shiba', 0, 0], ['shiba', 0.08, 0], ['shiba', 0, -0.2], ['clay', 0.05, 0.04],
] as const)('supports the point on %s at offset (%s, %s)', (id, x, z) => {
  const scale = 0.75
  const { position, orientation } = scaledWorkpiece(workpieceDefinitions[id], scale).defaultPose
  sim.loadSharedScene({
    ...sim.shareScene(), head: 'point', speed: 0.6, force: 2500,
    pieces: [{ id, scale, pose: { position: { ...position, x, z }, orientation } }],
  })
  run(120)
  checkTipContact()
})

function checkTipContact() {
  const { surface } = [...sim.workpieces.values()][0]
  const geometry = new BufferGeometry().setIndex(new BufferAttribute(surface!.indices, 1))
  const wall = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }))
  const up = new Vector3(0, 1, 0)
  let touched = false
  sim.move('lower')
  for (let i = 0; i < 500; i++) {
    run(1)
    const { gap } = sim.press
    if (gap > surface!.maxY) continue
    touched = true
    geometry.setAttribute('position', new BufferAttribute(surface!.positions, 3))
    geometry.computeBoundingSphere()
    const [skin] = new Raycaster(new Vector3(0, gap, 0), up).intersectObject(wall)
    expect(skin?.distance ?? 0).toBeLessThan(0.04)
  }
  expect(touched).toBe(true)
  geometry.dispose()
  wall.material.dispose()
}
