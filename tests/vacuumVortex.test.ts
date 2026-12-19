import { BatchedMesh, BoxGeometry, Group, Matrix4, Mesh, MeshStandardMaterial } from 'three'
import { expect, it, vi } from 'vitest'
import { VacuumVortex, vortexMouth } from '../src/rendering/vacuumVortex'

it('flies copies of whole pieces and shards into the hose, then clears them away', () => {
  const material = new MeshStandardMaterial()
  const source = new Group()
  const whole = new Group()
  const box = new Mesh(new BoxGeometry(), material)
  box.position.set(2, 0.5, 0)
  whole.add(box)
  // Two batches, as for a shard's skin and cut faces, plus one hidden shard.
  const broken = new Group()
  for (let layer = 0; layer < 2; layer++) {
    const batch = new BatchedMesh(2, 48, 0, material)
    const shard = new BoxGeometry().toNonIndexed()
    const geometry = batch.addGeometry(shard)
    const shown = batch.addInstance(geometry)
    batch.setMatrixAt(shown, new Matrix4().makeTranslation(-2, 0.5, 0))
    batch.setVisibleAt(batch.addInstance(geometry), false)
    broken.add(batch)
  }
  source.add(whole, broken)

  const vortex = new VacuumVortex()
  const dispose = vi.spyOn(material, 'dispose')
  const seconds = vortex.start(source)
  expect(seconds).toBeGreaterThan(1)
  const pieces = vortex.group.children.slice(0, -1) // the last child is the hose
  expect(pieces.map(piece => piece.children.length)).toEqual([1, 2])
  expect(pieces[0].position.toArray()).toEqual([2, 0.5, 0])

  const scene = {}
  const closest = pieces.map(() => Infinity)
  let frames = 0
  while (vortex.update(1 / 60, scene) && frames++ < 600) {
    pieces.forEach((piece, i) => { closest[i] = Math.min(closest[i], piece.position.distanceTo(vortexMouth)) })
  }
  for (const distance of closest) expect(distance).toBeLessThan(0.35)
  expect(frames / 60).toBeCloseTo(seconds, 1)
  expect(vortex.group.children).toHaveLength(0)
  expect(dispose).toHaveBeenCalled()
})

it('stops as soon as the bench is replaced, and ignores an empty scene', () => {
  const vortex = new VacuumVortex()
  expect(vortex.start(new Group())).toBe(0)
  const source = new Group()
  source.add(new Group().add(new Mesh(new BoxGeometry(), new MeshStandardMaterial())))
  vortex.start(source)
  expect(vortex.update(1 / 60, 'first')).toBe(true)
  expect(vortex.update(1 / 60, 'undone')).toBe(false)
  expect(vortex.group.children).toHaveLength(0)
})
