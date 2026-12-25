import { ColliderDesc, ConvexPolyhedron, init, RigidBodyDesc, World } from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it, vi } from 'vitest'
import { CollisionHull } from '../src/objects/CollisionHull'
import { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'

beforeAll(async () => { await init() })

it('keeps the mass of a brick through a point cut with a rejected hull', () => {
  const world = new World({ x: 0, y: 0, z: 0 })
  try {
    // At this angle Rapier rejects one of the half-scale brick's cut sections.
    const definition = scaledWorkpiece(workpieceDefinitions.brick, 0.5)
    const brick = WorkpieceInstance.spawn(world, definition)
    brick.activate()
    brick.observeCompression(3000, 1, () => ({
      head: 'point', point: [-0.03499999999999999, 0.42, 0.01],
      rotation: [0.7492830280717357, 0.42261088763433513, 0.5021264545616224, 0.08856638824037524],
    }))
    // The bad section appears several levels down the fracture tree.
    const queued = [...brick.fragments!]
    for (const shard of queued) {
      const { children } = shard.geometry
      if (!children) continue
      expect(brick.splitShard(shard, Infinity)).toBe(true)
      queued.push(...brick.fragments!.filter(part => children.includes(part.geometry)))
    }
    expect(brick.fragments!.reduce((mass, shard) => mass + shard.body.mass(), 0)).toBeCloseTo(definition.mass, 4)
    expect(world.bodies.len()).toBe(brick.fragments!.length)
    expect(world.colliders.len()).toBe(brick.fragments!.length)
  } finally {
    world.free()
  }
})

it('recovers a failed hull during a second mug break without losing the parent mass', () => {
  const world = new World({ x: 0, y: 0, z: 0 })
  try {
    const mug = WorkpieceInstance.spawn(world, scaledWorkpiece(workpieceDefinitions.mug, 0.75))
    mug.activate()
    mug.observeCompression(2500, 1, () => ({ head: 'flat', point: [0, 0.42, 0], rotation: [0, 0, 0, 1] }))
    const parent = mug.fragments!.find(shard => shard.geometry.children)!
    const mass = parent.body.mass()
    // Reproduce the raw WASM result on just the first child, regardless of contact noise.
    const build = vi.spyOn(ConvexPolyhedron.prototype, 'intoRaw').mockReturnValueOnce(undefined!)
    try {
      expect(mug.splitShard(parent, 2500)).toBe(true)
      expect(build).toHaveBeenCalledTimes(parent.geometry.children!.length + 1)
    } finally {
      build.mockRestore()
    }
    const children = mug.fragments!.filter(shard => parent.geometry.children!.includes(shard.geometry))
    expect(children.reduce((sum, shard) => sum + shard.body.mass(), 0)).toBeCloseTo(mass, 5)
    expect(world.colliders.len()).toBe(mug.fragments!.length)
    world.step()
  } finally {
    world.free()
  }
})

it('keeps a collapsed sliver solid when neither order forms a hull', () => {
  const world = new World({ x: 0, y: 0, z: 0 })
  try {
    const body = world.createRigidBody(RigidBodyDesc.dynamic())
    const points = new Float32Array([-0.01, 0, 0, 0, 0, 0, 0.01, 0, 0])
    const collider = world.createCollider(new ColliderDesc(new CollisionHull(points)).setMass(0.01), body)
    world.step()
    expect(collider.volume()).toBeGreaterThan(0)
    expect(body.mass()).toBeCloseTo(0.01, 6)
  } finally {
    world.free()
  }
})
