import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, test } from 'vitest'
import { columnX, createRig, pressFrame } from '../src/simulation/rig.mjs'

beforeAll(() => RAPIER.init())

function settle(start: { x: number, y: number, z: number }, velocity = { x: 0, y: 0, z: 0 }) {
  const { world } = createRig()
  const ball = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(start.x, start.y, start.z)
    .setLinvel(velocity.x, velocity.y, velocity.z).setCcdEnabled(true))
  world.createCollider(RAPIER.ColliderDesc.ball(0.05), ball)
  for (let i = 0; i < 480; i++) world.step()
  return ball.translation()
}

test('debris lands on the press base instead of falling through it', () => {
  const { size, at } = pressFrame.base
  expect(settle({ x: 1.35, y: 0.5, z: 0.6 }).y).toBeCloseTo(at[1] + size[1] / 2 + 0.05, 2)
})

test('debris thrown sideways bounces off a column', () => {
  expect(settle({ x: 0.7, y: 1, z: 0 }, { x: 8, y: 0, z: 0 }).x).toBeLessThan(columnX)
})
