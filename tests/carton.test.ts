import { init } from '@dimforge/rapier3d-compat'
import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { cartonModel } from '../src/rendering/carton'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'
import type { PressHead } from '../src/simulation/pressHeads'

let sim: PressSimulation
beforeAll(() => init())
beforeEach(() => { sim = new PressSimulation('empty') })
afterEach(() => sim.dispose())

const run = (steps: number) => { for (let i = 0; i < steps; i++) sim.advance(fixedStep) }

function place(head: PressHead) {
  sim.setHead(head)
  const draft = sim.beginCataloguePlacement('carton')!
  return sim.applyPlacement(draft, sim.alignDraft(draft, draft.initialPose))!
}

it('builds the box from board that fits its simulated shell', () => {
  const { restPositions, indices } = place('flat').surface!
  const { geometry } = cartonModel(restPositions, indices)
  const bounds = (values: ArrayLike<number>, axis: number) => {
    const axisValues = Array.from(values).filter((_, i) => i % 3 === axis)
    return [axisValues.reduce((a, b) => Math.min(a, b)), axisValues.reduce((a, b) => Math.max(a, b))]
  }
  for (const axis of [0, 1, 2]) {
    const [shell, cage] = [bounds(geometry.attributes.position.array, axis), bounds(restPositions, axis)]
    expect(Math.abs(shell[0] - cage[0])).toBeLessThan(0.002)
    expect(Math.abs(shell[1] - cage[1])).toBeLessThan(0.002)
  }
  geometry.dispose()
})

/** Edges of the board that have no face on the other side. */
function openEdges({ surface }: ReturnType<typeof place>, crushed: boolean) {
  const { positions, restPositions, indices, folds } = surface!
  const { geometry, update } = cartonModel(restPositions, indices, folds!.weights)
  update(crushed ? positions : restPositions)
  const { position } = geometry.attributes
  expect(position.array.every(Number.isFinite)).toBe(true)
  // Points of neighbouring panels must land on the same spot, however they bent.
  const welded = Array.from({ length: position.count }, (_, i) =>
    [position.getX(i), position.getY(i), position.getZ(i)].map(value => Math.round(value * 2e4)).join())
  const edges = new Map<string, number>()
  const index = geometry.index!.array
  for (let i = 0; i < index.length; i += 3) {
    const face = [0, 1, 2].map(j => welded[index[i + j]])
    if (new Set(face).size < 3) continue
    for (let j = 0; j < 3; j++) {
      const key = [face[j], face[(j + 1) % 3]].sort().join('|')
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
  }
  geometry.dispose()
  expect(edges.size).toBeGreaterThan(3000)
  return [...edges.values()].filter(count => count % 2).length
}

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('stays a closed skin under the %s', head => {
  const box = place(head)
  expect(openEdges(box, false)).toBe(0)
  sim.move('lower')
  run(520)
  expect(openEdges(box, true)).toBe(0)
  sim.resetPress()
  run(240)
  expect(openEdges(box, true)).toBe(0)
})

it('faces outwards on every side', () => {
  const { restPositions, indices } = place('flat').surface!
  const { geometry } = cartonModel(restPositions, indices)
  geometry.computeBoundingBox()
  const centre = geometry.boundingBox!.getCenter(new Vector3())
  const shell = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }))
  const ray = new Raycaster()
  let inward = 0
  for (let i = 0; i < 500; i++) {
    const y = 1 - 2 * (i + 0.5) / 500
    const out = new Vector3(Math.cos(i * 2.399963) * Math.sqrt(1 - y * y), y, Math.sin(i * 2.399963) * Math.sqrt(1 - y * y))
    ray.set(centre.clone().addScaledVector(out, 3), out.clone().negate())
    const hit = ray.intersectObject(shell)[0]
    if (!hit?.face || hit.face.normal.dot(out) < 0) inward++
  }
  expect(inward).toBe(0)
  geometry.dispose()
})

it('keeps a local fold after a partial stroke and deepens it on the next stroke', () => {
  const { positions, restPositions } = place('point').surface!
  const top = Math.max(...restPositions.filter((_, i) => i % 3 === 1))
  run(120)
  function pressTo(gap: number) {
    sim.move('lower')
    for (let i = 0; i < 500 && sim.press.gap > gap; i++) run(1)
    sim.resetPress()
    run(240)
    const lid = positions.filter((_, i) => i % 3 === 1 && restPositions[i] === top)
    return Math.max(...lid) - Math.min(...lid)
  }
  const partial = pressTo(0.3)
  expect(partial).toBeGreaterThan(0.08)
  expect(pressTo(0.09)).toBeGreaterThan(partial + 0.08)
})
