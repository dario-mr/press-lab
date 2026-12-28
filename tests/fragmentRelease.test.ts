import { ColliderDesc, init, RigidBodyDesc, World } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { beforeAll, expect, it } from 'vitest'
import type { FragmentGeometry } from '../src/objects/cuboidFracture'
import { createFragments, fragmentClearance } from '../src/objects/fracturePhysics'

beforeAll(async () => { await init() })

it('applies local release velocity, independent spin frames, damping and clearance without object tags', () => {
  const world = new World({ x: 0, y: 0, z: 0 })
  try {
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2)
    const parent = world.createRigidBody(RigidBodyDesc.dynamic().setRotation(turn).setLinvel(0, 0, 2))
    world.createCollider(ColliderDesc.ball(1), parent)
    parent.recomputeMassPropertiesFromColliders()
    const cell: FragmentGeometry = {
      center: new Vector3(), vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], volume: 1,
      indices: [], exteriorIndexCount: 0, clearance: 0.5, damping: { linear: 3, angular: 4 },
    }
    const kick = { velocity: new Vector3(1, 0, 0), spin: new Vector3(2, 0, 0) }
    const material = { friction: 0.4, fracture: { forceThreshold: 10, sustainedSeconds: 0, fragmentFriction: 0.3, releaseRate: 4 } }
    const [local, global, held] = createFragments(world, parent, [
      { ...cell, release: { ...kick, spinSpace: 'local' } },
      { ...cell, release: { ...kick, spinSpace: 'world' } },
      { ...cell, center: new Vector3(1, 0, 0), release: 'inherit' },
    ], material)
    expect(local.body.linvel().y).toBeCloseTo(1)
    expect(local.body.linvel().z).toBeCloseTo(2)
    expect(local.body.angvel().y).toBeCloseTo(2)
    expect(global.body.angvel().x).toBeCloseTo(2)
    expect(held.body.linvel().y).toBeCloseTo(0)
    expect(held.body.linearDamping()).toBe(3)
    expect(held.body.angularDamping()).toBe(4)
    expect(fragmentClearance(cell, material)).toBe(0.5)
    expect(held.collider.volume()).toBeCloseTo(0.5 ** 3 / 6, 6)
  } finally {
    world.free()
  }
})
