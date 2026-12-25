import { BatchedMesh, BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import modelData from '../src/assets/models/vacuum.glb?url&inline'
import { shotsFor } from '../src/audio/soundPalette'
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

it('keeps the triangles of shards from an indexed batch', () => {
  const batch = new BatchedMesh(2, 48, 72, new MeshStandardMaterial())
  const shards = [new BoxGeometry(1, 1, 1), new BoxGeometry(1, 2, 3)]
  shards.forEach((shard, i) => {
    batch.setMatrixAt(batch.addInstance(batch.addGeometry(shard)), new Matrix4().makeTranslation(3 * i, 0, 0))
  })
  const vortex = new VacuumVortex()
  vortex.start(new Group().add(new Group().add(batch)))
  shards.forEach((shard, i) => {
    const { geometry } = vortex.group.children[i].children[0] as Mesh<BoxGeometry>
    expect([...geometry.index!.array]).toEqual([...shard.index!.array])
    expect([...geometry.attributes.position.array]).toEqual([...shard.attributes.position.array])
  })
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

it('lifts every displaced magnet from its world position with its own color', () => {
  const balls = new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial(), 216)
  const source = new Group()
  source.position.x = 2
  source.add(balls)
  for (let i = 0; i < balls.count; i++) {
    balls.setMatrixAt(i, new Matrix4().makeTranslation(i / 216, .2, -.4))
    balls.setColorAt(i, balls.material.color.clone().setHSL(i / 216, 1, .5))
  }
  const vortex = new VacuumVortex()
  vortex.start(source)
  const copy = vortex.group.children[0] as InstancedMesh
  expect(copy.count).toBe(216)
  expect(copy.instanceColor!.array).toEqual(balls.instanceColor!.array)
  const position = (i: number) => {
    const m = new Matrix4()
    copy.getMatrixAt(i, m)
    return new Vector3().setFromMatrixPosition(m)
  }
  for (let i = 0; i < balls.count; i++) expect(position(i).x).toBeCloseTo(2 + i / 216)
  for (let frame = 0; frame < 60; frame++) vortex.update(1 / 60, source)
  for (let i = 0; i < balls.count; i++) expect(position(i).y).toBeGreaterThan(.2)
  const dispose = vi.spyOn(copy, 'dispose')
  vortex.cancel()
  expect(dispose).toHaveBeenCalledOnce()
})

it('shrinks only what is wider than the hose, and sounds each piece once as it goes in', () => {
  const source = new Group()
  const add = (material: string, size: number, x: number) => {
    const object = new Group()
    object.userData.material = material
    const mesh = new Mesh(new BoxGeometry(size, size, size), new MeshStandardMaterial())
    mesh.position.set(x, 0.2, 0)
    source.add(object.add(mesh))
  }
  add('brick', 0.3, -0.5)
  add('crate', 0.8, 0.5)
  const vortex = new VacuumVortex()
  vortex.start(source)
  const [brick, crate] = vortex.group.children
  const heard: string[] = []
  while (vortex.update(1 / 60, source)) {
    for (const event of vortex.drainSoundEvents()) {
      expect(event).toMatchObject({ kind: 'swallow', position: vortexMouth })
      heard.push(event.material)
      // Both fit through the mouth by the time they reach it.
      const [piece, size] = event.material === 'brick' ? [brick, 0.3] : [crate, 0.8]
      expect(piece.position.y).toBeCloseTo(vortexMouth.y, 0)
      expect(piece.scale.x * size * Math.sqrt(3) / 2).toBeLessThan(0.351)
      if (event.material === 'brick') expect(piece.scale.x).toBe(1)
    }
  }
  expect(heard.sort()).toEqual(['brick', 'crate'])
  vortex.start(source)
  vortex.update(1 / 60, source)
  vortex.cancel()
  expect(vortex.drainSoundEvents()).toEqual([])
})

it('muffles the sound a piece makes on its way into the hose', () => {
  const [landing] = shotsFor({ kind: 'impact', material: 'brick', intensity: 0.4 })
  const [swallowed] = shotsFor({ kind: 'swallow', material: 'brick', intensity: 0.4 })
  expect(swallowed.group).toBe(landing.group)
  expect(swallowed.rate![1]).toBeLessThan(landing.rate![1])
  expect(swallowed.lowpass).toBeLessThan(5000)
})

it('ships a hose section whose copies join into one straight helix', async () => {
  const file = await (await fetch(modelData)).arrayBuffer()
  const model = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, new DataView(file).getUint32(12, true))))
  const { mesh, rotation } = model.nodes.find((node: { name: string }) => node.name === 'Hose')
  const { min, max } = model.accessors[model.meshes[mesh].primitives[0].attributes.POSITION]
  expect(rotation).toBeUndefined()
  // Ten turns, 1.05 in all, plus the one that the seam climbs.
  expect(max[1] - min[1]).toBeCloseTo(1.05 + 0.105)
  expect(min[0] + max[0]).toBeCloseTo(0, 1)
})
