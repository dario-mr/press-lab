import { init, World, type RigidBody } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { beforeAll, expect, it } from 'vitest'
import { fixedStep } from '../src/simulation/rig.mjs'
import { createCuboidFracture } from '../src/objects/cuboidFracture'
import { brickCoreSpans, brickSections } from '../src/objects/brickCores'
import { contactFracture, type ToolContact } from '../src/objects/contactFracture'
import { WorkpieceInstance } from '../src/objects/WorkpieceInstance'
import { scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'

const { brick } = workpieceDefinitions

beforeAll(async () => { await init() })

it('partitions the clay around the cores into repeatable, irregular convex cells', () => {
  const size = brick.dimensions
  const cut = contactFracture(brick, { head: 'flat', point: [0, 0, 0], rotation: [0, 0, 0, 1] })
  if (cut.representation !== 'rigid') throw Error('Expected brick')
  const cells = cut.fracturePattern!
  const regenerated = createCuboidFracture(size, 2173, cells.length)
  expect(regenerated).toEqual(createCuboidFracture(size, 2173, cells.length))
  expect(regenerated).not.toEqual(createCuboidFracture(size, 3333, cells.length))
  expect(cells).toHaveLength(40)
  const solidVolume = brickSections(size).reduce((sum, section) => sum + section.width * section.height * section.depth, 0)
  expect(cells.reduce((sum, cell) => sum + cell.volume, 0)).toBeCloseTo(solidVolume, 10)
  expect(new Set(cells.map((cell) => cell.volume.toFixed(5))).size).toBeGreaterThan(8)

  for (const cell of cells) {
    const points = []
    for (let i = 0; i < cell.vertices.length; i += 3) {
      const point = new Vector3().fromArray(cell.vertices, i)
      expect(Math.abs(point.x + cell.center.x)).toBeLessThan(size.width / 2 + 1e-8)
      expect(Math.abs(point.y + cell.center.y)).toBeLessThan(size.height / 2 + 1e-8)
      expect(Math.abs(point.z + cell.center.z)).toBeLessThan(size.depth / 2 + 1e-8)
      points.push(point)
    }
    expect(cell.indices.length).toBeGreaterThan(cell.exteriorIndexCount)
    for (let i = 0; i < cell.indices.length; i += 3) {
      const a = points[cell.indices[i]]
      const b = points[cell.indices[i + 1]].clone().sub(a)
      const c = points[cell.indices[i + 2]].clone().sub(a)
      const normal = b.cross(c)
      expect(normal.lengthSq()).toBeGreaterThan(0)
      for (const point of points) {
        expect(normal.dot(point.clone().sub(a))).toBeLessThan(1e-8)
      }
    }
  }
})

it('keeps the cores hollow in the collider before and after resizing', () => {
  const world = new World({ x: 0, y: 0, z: 0 })
  try {
    const specimen = WorkpieceInstance.spawn(world, brick)
    specimen.activate()
    const collider = specimen.loadCollider!
    const pose = specimen.pose!
    function checkCores(width: number, height: number) {
      for (const { left, right } of brickCoreSpans()) {
        const x = (left + right) * width / 2
        for (const y of [0, -0.47 * height, 0.47 * height]) {
          expect(collider.containsPoint({ x, y: pose.position.y + y, z: 0 })).toBe(false)
        }
      }
      expect(collider.containsPoint({ ...pose.position, z: brick.dimensions.depth * 0.4 })).toBe(true)
    }
    checkCores(brick.dimensions.width, brick.dimensions.height)
    const larger = scaledWorkpiece(brick, 1.3)
    expect(specimen.resize(larger, pose)).toBe(true)
    checkCores(larger.dimensions.width, larger.dimensions.height)
    expect(specimen.physics!.body.mass()).toBeCloseTo(larger.mass, 4)
  } finally {
    world.free()
  }
})

function motion(body: RigidBody, origin: Vector3) {
  const angular = new Vector3().copy(body.angvel())
  const { x, y, z } = angular
  const inertia = body.effectiveAngularInertia()
  const spin = new Vector3(
    inertia.m11 * x + inertia.m12 * y + inertia.m13 * z,
    inertia.m21 * x + inertia.m22 * y + inertia.m23 * z,
    inertia.m31 * x + inertia.m32 * y + inertia.m33 * z,
  )
  const linear = new Vector3().copy(body.linvel())
  const momentum = linear.clone().multiplyScalar(body.mass())
  return {
    momentum,
    angularMomentum: new Vector3().copy(body.worldCom()).sub(origin).cross(momentum).add(spin),
    energy: (linear.dot(momentum) + angular.dot(spin)) / 2,
  }
}

it.each(['brick', 'concrete', 'tile', 'apple'] as const)('fixes the crack where the load sets in, well before the %s breaks', id => {
  const definition = workpieceDefinitions[id]
  const world = new World({ x: 0, y: 0, z: 0 })
  try {
    const workpiece = WorkpieceInstance.spawn(world, definition)
    workpiece.activate()
    const { forceThreshold, sustainedSeconds } = definition.material.fracture
    const touch = (x: number) => (): ToolContact => ({ head: 'wedge', point: [x, definition.dimensions.height / 2, 0], rotation: [0, 0, 0, 1] })
    expect(workpiece.fractureDefinition).toBe(definition)

    workpiece.observeCompression(forceThreshold, fixedStep, touch(0.2))
    expect(workpiece.crackAhead()).toBe(true)
    expect(workpiece.crackAhead()).toBe(false)
    const cut = workpiece.fractureDefinition
    expect(workpiece.lifecycle).toBe('active')
    expect(cut).toEqual(contactFracture(definition, touch(0.2)()))

    // The contact drifts as the press squeezes. The prepared pieces must stay the ones that come loose.
    for (let time = fixedStep; time < sustainedSeconds; time += fixedStep) workpiece.observeCompression(forceThreshold, fixedStep, touch(0.1))
    expect(workpiece.lifecycle).toBe('fractured')
    expect(workpiece.fractureDefinition).toBe(cut)

    workpiece.dispose()
  } finally {
    world.free()
  }
})

it('requires sustained force and transfers the moving brick’s mass and momentum to the fragments', () => {
  const world = new World({ x: 0, y: 0, z: 0 })
  try {
    const rotation = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.38)
    const position = new Vector3(-0.2, 1, 0.3)
    const workpiece = WorkpieceInstance.spawn(world, brick, { position, orientation: rotation })
    workpiece.activate()
    const parent = workpiece.physics!.body as RigidBody
    parent.setLinvel({ x: 0.4, y: -0.7, z: 0.2 }, true)
    parent.setAngvel({ x: 1.1, y: -0.4, z: 0.9 }, true)
    world.step()
    const origin = new Vector3().copy(parent.worldCom())
    const orientation = new Quaternion().copy(parent.rotation())
    const before = motion(parent, origin)
    const { forceThreshold, sustainedSeconds } = brick.material.fracture
    const force = forceThreshold * 1.1

    workpiece.observeCompression(force, sustainedSeconds * 0.1)
    expect(workpiece.cracking).toBe(0)
    workpiece.observeCompression(force, sustainedSeconds * 0.7)
    const damage = workpiece.cracking
    expect(damage).toBeGreaterThan(0.7)
    expect(damage).toBeLessThan(1)
    workpiece.observeCompression(0, sustainedSeconds)
    expect(workpiece.cracking).toBe(damage)
    workpiece.observeCompression(forceThreshold * 0.95, sustainedSeconds * 0.8)
    expect(workpiece.lifecycle).toBe('active')
    workpiece.observeCompression(force, sustainedSeconds * 0.25)

    const fragments = workpiece.fragments!
    expect(workpiece.lifecycle).toBe('fractured')
    expect(parent.isValid()).toBe(false)
    expect(fragments).toHaveLength(40)
    expect(fragments.reduce((sum, { body }) => sum + body.mass(), 0)).toBeCloseTo(brick.mass, 4)
    for (const { body, geometry } of fragments) {
      const expected = new Vector3().copy(geometry.center).applyQuaternion(orientation).add(origin)
      expect(expected.distanceTo(new Vector3().copy(body.translation()))).toBeLessThan(1e-6)
      expect(new Quaternion().copy(body.rotation()).angleTo(orientation.clone().normalize())).toBeLessThan(0.001)
    }

    const after = fragments.map(({ body }) => motion(body, origin))
    const momentum = after.reduce((sum, piece) => sum.add(piece.momentum), new Vector3())
    const angularMomentum = after.reduce((sum, piece) => sum.add(piece.angularMomentum), new Vector3())
    const energy = after.reduce((sum, piece) => sum + piece.energy, 0)
    expect(momentum.distanceTo(before.momentum)).toBeLessThan(1e-5)
    expect(angularMomentum.distanceTo(before.angularMomentum)).toBeLessThan(before.angularMomentum.length() * 0.04)
    expect(Math.abs(energy - before.energy)).toBeLessThan(before.energy * 0.02)

    workpiece.observeCompression(force, 1)
    expect(workpiece.fragments).toBe(fragments)
    workpiece.dispose()
    expect(fragments.every(({ body, collider }) => !body.isValid() && !collider.isValid())).toBe(true)
  } finally {
    world.free()
  }
})
