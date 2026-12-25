import { init, World } from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { rubber } from '../src/objects/materials'
import { workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { PressController } from '../src/simulation/PressController'
import { createWorkpieceRig } from '../src/simulation/trial'

beforeAll(async () => { await init() })

describe('workpiece definitions', () => {
  it('breaks thin lamp glass more readily than bottle glass and distinguishes diagnostic blocks', () => {
    const { glass, bulb, block, spring, ball } = workpieceDefinitions
    expect(bulb.material.fracture.forceThreshold).toBeLessThan(glass.material.fracture.forceThreshold)
    expect(bulb.material.fracture.sustainedSeconds).toBeLessThan(glass.material.fracture.sustainedSeconds)
    expect(glass.behaviours).toEqual(bulb.behaviours)
    expect(glass.behaviours).toEqual(['rigid', 'brittle'])
    expect(block.behaviours).toEqual(['rigid'])
    expect(spring.behaviours).toEqual(['mechanical', 'elastic'])
    expect(ball.behaviours).toEqual(['elastic'])
  })

  it('keeps canonical identifiers, geometry settings and shared materials immutable', () => {
    for (const [id, definition] of Object.entries(workpieceDefinitions)) {
      expect(definition.id).toBe(id)
      expect(Object.isFrozen(definition)).toBe(true)
      expect(Object.isFrozen(definition.material)).toBe(true)
      expect(Object.isFrozen(definition.dimensions)).toBe(true)
      expect(Object.isFrozen(definition.behaviours)).toBe(true)
      expect(Object.isFrozen(definition.defaultPose.position)).toBe(true)
      expect(Object.isFrozen(definition.defaultPose.orientation)).toBe(true)
    }
    expect(workpieceDefinitions.ball.material).toBe(rubber.material)
    expect(workpieceDefinitions.can.behaviours).toContain('plastic')
  })
})

describe('workpiece lifecycle', () => {
  it.each(Object.values(workpieceDefinitions))('creates independent $id instances in one world and removes each separately', (definition) => {
    const world = new World({ x: 0, y: -9.81, z: 0 })
    const { defaultPose } = definition
    try {
      const first = WorkpieceInstance.spawn(world, definition)
      const second = WorkpieceInstance.spawn(world, definition, {
        position: { ...defaultPose.position, x: 2 },
        orientation: defaultPose.orientation,
      })
      expect(first.id).not.toBe(second.id)
      expect(first.definition).toBe(second.definition)
      expect(first.physics!.body.handle).not.toBe(second.physics!.body.handle)
      expect(first.physics!.body.mass()).toBeCloseTo(definition.mass, 3)
      expect(first.lifecycle).toBe('spawned')
      expect(first.physics!.body.isEnabled()).toBe(false)

      first.activate()
      world.step()
      expect(first.lifecycle).toBe('active')
      expect(first.physics!.body.isEnabled()).toBe(true)
      expect(second.physics!.body.isEnabled()).toBe(false)
      second.activate()
      first.synchronise()
      second.synchronise()
      expect(second.pose!.position.x - first.pose!.position.x).toBeCloseTo(2, 4)
      if (first.surface && second.surface) {
        expect(first.surface.positions).not.toBe(second.surface.positions)
        expect(first.surface.indices).not.toBe(second.surface.indices)
        expect(first.surface.positions[0]).not.toBe(second.surface.positions[0])
      }

      const firstPhysics = first.physics!
      const secondPhysics = second.physics!
      const secondPose = second.pose
      const secondPositions = second.surface?.positions.slice()
      first.remove()
      first.remove()
      expect(first.lifecycle).toBe('removed')
      expect(firstPhysics.body.isValid()).toBe(false)
      if (firstPhysics.kind === 'rigid') expect(firstPhysics.collider.isValid()).toBe(false)
      expect(first.surface).toBeUndefined()
      expect(first.physics).toBeUndefined()
      expect(secondPhysics.body.isValid()).toBe(true)
      expect(second.pose).toEqual(secondPose)
      expect(second.surface?.positions).toEqual(secondPositions)

      world.step()
      second.synchronise()
      expect(second.pose!.position.y).toBeLessThan(secondPose!.position.y)
      second.dispose()
      second.dispose()
      expect(second.lifecycle).toBe('disposed')
      expect(secondPhysics.body.isValid()).toBe(false)
      if (secondPhysics.kind === 'rigid') expect(secondPhysics.collider.isValid()).toBe(false)
    } finally {
      world.free()
    }
  })

  it('lets a settled rubber ball sleep and wakes it on platen contact', () => {
    const definition = workpieceDefinitions.ball
    const rig = createWorkpieceRig(definition)
    const press = new PressController(rig)
    try {
      const ball = WorkpieceInstance.spawn(rig.world, definition)
      ball.activate()
      const body = ball.physics!.body
      for (let i = 0; i < 600 && !body.isSleeping(); i++) rig.world.step()
      expect(body.isSleeping()).toBe(true)
      ball.synchronise()
      const height = ball.height!

      press.move('lower')
      for (let i = 0; i < 220; i++) rig.world.step()
      ball.synchronise()
      expect(body.isSleeping()).toBe(false)
      expect(ball.height).toBeLessThan(height * 0.8)
      ball.dispose()
    } finally {
      rig.world.free()
    }
  })

  it('applies a different spawn pose to the same shell definition', () => {
    const world = new World({ x: 0, y: 0, z: 0 })
    try {
      const can = WorkpieceInstance.spawn(world, workpieceDefinitions.can, {
        position: { x: 3, y: 2, z: 0 },
        orientation: { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 },
      })
      can.activate()
      can.synchronise()
      expect(can.height).toBeCloseTo(workpieceDefinitions.can.dimensions.width, 1)
      expect(can.pose!.position.x).toBeLessThan(3)
      expect(can.pose!.orientation.z).toBeCloseTo(Math.SQRT1_2)
      expect(workpieceDefinitions.can.defaultPose.orientation.z).toBe(0)
      can.dispose()
    } finally {
      world.free()
    }
  })
})

it.each(['apple', 'melon'] as const)('lets the %s yield gradually before the skin tears', id => {
  const world = new World({ x: 0, y: -9.81, z: 0 })
  try {
    const definition = workpieceDefinitions[id]
    const fruit = WorkpieceInstance.spawn(world, definition)
    fruit.activate()
    const { forceThreshold, sustainedSeconds } = definition.material.fracture
    const original = fruit.height!
    fruit.observeCompression(forceThreshold, sustainedSeconds * 0.5)
    const halfway = fruit.height!
    fruit.observeCompression(forceThreshold, sustainedSeconds * 0.48)
    expect(fruit.height!).toBeLessThan(0.87 * original)
    expect(fruit.height!).toBeLessThan(halfway)
    expect(halfway).toBeLessThan(original)
    expect(fruit.lifecycle).toBe('active')
    fruit.observeCompression(forceThreshold, sustainedSeconds * 0.03)
    expect(fruit.lifecycle).toBe('fractured')
  } finally {
    world.free()
  }
})
