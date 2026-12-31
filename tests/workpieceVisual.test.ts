import { crayonEnd, crayonRadius } from '../src/objects/crayons'
import { bend, bentSkin } from '../src/rendering/bentSkin'
import { crayonGeometry } from '../src/rendering/crayonPieces'
import { contactFracture } from '../src/objects/contactFracture'
import {
  Box3, BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, Matrix4, MeshStandardMaterial,
  PlaneGeometry, Quaternion, SphereGeometry, Triangle, Uint16BufferAttribute, Vector3,
} from 'three'
import { expect, it } from 'vitest'
import { bindClay } from '../src/rendering/clayLayers'
import { detailedSurface } from '../src/rendering/deformableDetail'
import { fragmentDisplayGeometry } from '../src/rendering/fragmentGeometry'
import { bindTube } from '../src/rendering/toothpaste'
import { bindRubberToy, bindSurfaceDetail, bindWire } from '../src/rendering/workpieceModels'
import { fragmentMaterials } from '../src/rendering/workpieceVisual'
import { springCoil, springTurnPoints, springWire } from '../src/objects/catalogueGeometry'
import { fragmentHullScale } from '../src/objects/cuboidFracture'
import { compactWorkpiece, scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { createPlacementDraft } from '../src/simulation/placementDraft'

const poseChange = new Matrix4().makeRotationZ(0.7).setPosition(0.5, 0.3, -0.5)

function transformed(positions: ArrayLike<number>) {
  const result = Float32Array.from(positions)
  const point = new Vector3()
  for (let i = 0; i < result.length; i += 3) {
    point.fromArray(positions, i).applyMatrix4(poseChange).toArray(result, i)
  }
  return result
}

it('keeps all clay layers inside a deep dent when the top nearly meets the bed', () => {
  const definition = workpieceDefinitions.clay
  const { positions: rest } = createPlacementDraft(definition, definition.defaultPose)
  const bounds = new Box3().setFromArray(rest)
  const layers = Array.from({ length: 7 }, (_, i) => new Vector3(0, bounds.min.y + i * definition.dimensions.height / 6, 0))
  const geometry = new BufferGeometry().setFromPoints(layers)
  const skin = bindClay(geometry, rest, bounds)
  const dent = rest.slice()
  for (let i = 0; i < rest.length; i += 3) {
    if (rest[i + 1] === bounds.max.y && Math.hypot(rest[i], rest[i + 2]) < 0.01) dent[i + 1] = bounds.min.y + 0.06
  }
  skin.update(dent)
  for (let i = 0; i < layers.length; i++) {
    expect(geometry.attributes.position.getY(i)).toBeCloseTo(bounds.min.y + i * 0.01, 5)
  }
  geometry.dispose()
})

it('shades deformed clay like Three.js across repeated updates', () => {
  const definition = workpieceDefinitions.clay
  const { positions } = createPlacementDraft(definition, definition.defaultPose)
  const bounds = new Box3().setFromArray(positions)
  const size = bounds.getSize(new Vector3())
  const geometry = new BoxGeometry(size.x, size.y, size.z, 7, 3, 5).translate(...bounds.getCenter(new Vector3()).toArray())
  const skin = bindClay(geometry, positions, bounds)
  for (const depth of [0.2, 0.6]) {
    const dent = positions.slice()
    for (let i = 0; i < dent.length; i += 3) {
      if (dent[i + 1] === bounds.max.y) dent[i + 1] -= depth * Math.exp(-10 * (dent[i] ** 2 + dent[i + 2] ** 2))
    }
    skin.update(dent)
    const expected = geometry.clone()
    expected.computeVertexNormals()
    expect(geometry.attributes.normal.array).toEqual(expected.attributes.normal.array)
    expected.dispose()
  }
  geometry.dispose()
})

it('carries the spring model along its wire without thinning it', () => {
  const rest = Float32Array.from(springCoil())
  const sides = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]
  const rings = rest.length / 3
  const position: number[] = []
  for (let i = 0; i < rings; i++) {
    for (const side of sides) position.push(...side.map((offset, axis) => rest[i * 3 + axis] + offset * springWire / 2))
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(Array.from({ length: rings }, () => sides.flat()).flat(), 3))
  geometry.setAttribute('_turn', new Float32BufferAttribute(
    Array.from({ length: rings * sides.length }, (_, i) => Math.floor(i / sides.length) / springTurnPoints), 1))
  const detail = bindWire(geometry, rest)
  const { array } = geometry.attributes.position
  detail.update(transformed(rest))
  const expected = transformed(position)
  expect(Math.max(...expected.map((value, i) => Math.abs(value - array[i])))).toBeLessThan(0.00001)

  detail.update(rest.map((value, i) => i % 3 === 1 ? value * 0.4 : value))
  const a = new Vector3()
  const b = new Vector3()
  for (let i = 0; i < array.length; i += 6) {
    expect(a.fromArray(array, i).distanceTo(b.fromArray(array, i + 3))).toBeCloseTo(springWire, 5)
  }
})

it('deforms a textured mesh with the simulation surface and preserves its UVs', () => {
  const definition = workpieceDefinitions.ball
  const { height } = definition.dimensions
  const draft = createPlacementDraft(definition, definition.defaultPose)
  const geometry = new SphereGeometry(height / 2, 24, 12)
  try {
    const uvs = geometry.attributes.uv.array.slice()
    const detail = bindSurfaceDetail(geometry, draft.positions, draft.indices!)
    const compressed = draft.positions.map((value, i) => i % 3 === 1 ? value * 0.6 : value)
    detail.update(compressed)
    geometry.computeBoundingBox()
    expect(geometry.boundingBox!.getSize(new Vector3()).y).toBeLessThan(height * 0.72)
    expect(geometry.attributes.uv.array).toEqual(uvs)
  } finally {
    geometry.dispose()
  }
})

it.each([
  ['standard', workpieceDefinitions.bottle],
  ['enlarged', scaledWorkpiece(workpieceDefinitions.bottle, 1.5)],
  ['compact', compactWorkpiece(workpieceDefinitions.bottle)!],
] as const)('keeps the %s bottle cap rigid while the neck and shell distort', (_, definition) => {
  const { positions, indices } = createPlacementDraft(definition, definition.defaultPose)
  const cap = new BoxGeometry(0.08, 0.035, 0.08).translate(0, definition.dimensions.height, 0)
  try {
    const { position } = cap.attributes
    const before = Float32Array.from(position.array)
    const bound = bindSurfaceDetail(cap, positions, indices!, { cap: { start: 0, count: position.count } })
    const deformed = positions.slice()
    for (let i = 0; i < deformed.length; i += 3) {
      deformed[i] = deformed[i] * 0.7 + deformed[i + 1] * 0.13
      deformed[i + 1] = deformed[i + 1] * 0.65 + deformed[i + 2] * 0.4
    }
    bound.update(deformed)
    const a = new Vector3()
    const b = new Vector3()
    const initial = a.fromArray(before, 0).clone()
    const moved = b.fromBufferAttribute(position, 0).clone()
    expect(initial.distanceTo(moved)).toBeGreaterThan(0.3)
    for (let i = 0; i < position.count; i++) {
      expect(b.fromBufferAttribute(position, i).distanceTo(moved))
        .toBeCloseTo(a.fromArray(before, i * 3).distanceTo(initial), 5)
    }
  } finally {
    cap.dispose()
  }
})

it.each([
  ['standard', workpieceDefinitions.toothpaste],
  ['compact', compactWorkpiece(workpieceDefinitions.toothpaste)!],
] as const)('keeps the %s toothpaste nozzle rigid while the sleeve folds', (_, definition) => {
  const { positions: rest, indices } = createPlacementDraft(definition, definition.defaultPose)
  const box = new Box3().setFromArray(rest)
  const { x, y, z } = box.getSize(new Vector3())
  const geometry = new BoxGeometry(x, y, z, 60, 2, 2).translate(...box.getCenter(new Vector3()).toArray())
  geometry.computeBoundingBox()
  try {
    const { position } = geometry.attributes
    const before = Float32Array.from(position.array)
    const nozzleStart = box.max.x - x * 0.07
    // Flatten the sleeve and swing the whole tube, nozzle included.
    const flat = rest.map((value, i) => i % 3 === 1 && rest[i - 1] < nozzleStart ? value * 0.3 : value)
    bindTube(geometry, rest, indices!, definition.tube!.spout).update(transformed(flat))
    const a = new Vector3(), b = new Vector3(), points: number[] = []
    for (let i = 0; i < position.count; i++) if (before[i * 3] > nozzleStart) points.push(i)
    expect(points.length).toBeGreaterThan(20)
    for (const i of points) {
      expect(a.fromBufferAttribute(position, i).distanceTo(b.fromBufferAttribute(position, points[0])))
        .toBeCloseTo(a.fromArray(before, i * 3).distanceTo(b.fromArray(before, points[0] * 3)), 5)
    }
    const expected = transformed(before.map((value, i) => i % 3 === 1 ? value * 0.3 : value))
    for (let i = 0; i < position.count; i++) {
      if (before[i * 3] < x * -0.1) expect(a.fromBufferAttribute(position, i).distanceTo(b.fromArray(expected, i * 3))).toBeLessThan(y)
    }
  } finally {
    geometry.dispose()
  }
})

it('cuts ice into shards with glints only on the borders of each cut', () => {
  const definition = contactFracture(workpieceDefinitions.ice, { head: 'flat', point: [0, 0, 0], rotation: [0, 0, 0, 1] })
  if (definition.representation !== 'rigid') throw Error('Expected ice')
  const { width, height, depth } = definition.dimensions
  const model = new BoxGeometry(width, height, depth).toNonIndexed()
  model.clearGroups()
  function area(geometry: BufferGeometry, start: number, count: number) {
    let total = 0
    const triangle = new Triangle()
    for (let i = start; i < start + count; i += 3) {
      triangle.setFromAttributeAndIndices(geometry.attributes.position, i, i + 1, i + 2)
      total += triangle.getArea()
    }
    return total
  }
  try {
    let surface = 0
    for (const fragment of definition.fracturePattern!) {
      const piece = fragmentDisplayGeometry(model, fragment, definition.dimensions, 1)
      const [outer, caps] = piece.groups
      expect(caps.materialIndex).toBe(1)
      expect(caps.count).toBeGreaterThan(0)
      const edges = piece.attributes.facetEdge
      expect(edges.count).toBe(outer.count + caps.count)
      expect(edges.array.subarray(caps.start * 3)).toContain(0)
      // Every vertex steps toward the shard centre, opening the seam.
      const { position, restPosition } = piece.attributes
      const center = new Vector3().copy(fragment.center)
      const delta = new Vector3().fromBufferAttribute(restPosition, 0).sub(center)
      expect(new Vector3().fromBufferAttribute(position, 0).length()).toBeCloseTo(delta.length() * fragmentHullScale, 6)
      surface += area(piece, outer.start, outer.count) / fragmentHullScale ** 2
      piece.dispose()
    }
    expect(surface).toBeCloseTo(area(model, 0, model.attributes.position.count), 6)
  } finally {
    model.dispose()
  }
})

it('keeps metal highlights and raised details continuous across a bent solver edge', () => {
  const rest = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -1, 0])
  const geometry = new BufferGeometry()
  // Two points straddle the hinge at the same height above the sheet.
  const source = [0.3, 0.0001, 0.02, 0.3, -0.0001, 0.02]
  geometry.setAttribute('position', new Float32BufferAttribute(source, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute([0, 0, 1, 0, 0, 1], 3))
  const detail = bindSurfaceDetail(geometry, rest, [0, 1, 2, 1, 0, 3], { metal: true })
  const { position, normal } = geometry.attributes
  detail.update(transformed(rest))
  const expected = transformed(source)
  for (let i = 0; i < expected.length; i++) expect(position.array[i]).toBeCloseTo(expected[i], 6)
  const bent = rest.slice()
  bent.set([0, 0, 1], 9)
  detail.update(bent)
  const first = new Vector3().fromBufferAttribute(normal, 0)
  const second = new Vector3().fromBufferAttribute(normal, 1)
  expect(first.dot(second)).toBeGreaterThan(0.999)
  expect(new Vector3().fromBufferAttribute(position, 0).distanceTo(
    new Vector3().fromBufferAttribute(position, 1))).toBeLessThan(0.001)
  geometry.dispose()
})

it('blends wear from both faces at a fold and keeps it off the surrounding print', () => {
  const rest = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -1, 0])
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute([0.2, 0, 0, 0.2, 0.5, 0], 3))
  geometry.setAttribute('normal', new Float32BufferAttribute([0, 0, 1, 0, 0, 1], 3))
  const wear = new Float32BufferAttribute([0, 0], 1)
  geometry.setAttribute('wear', wear)
  const damage = new Float32Array(6)
  const detail = bindSurfaceDetail(geometry, rest, [0, 1, 2, 1, 0, 3], { blend: true, damage })
  detail.update(rest)
  expect(wear.getX(0)).toBe(0)
  damage[2] = 1
  detail.update(transformed(rest))
  expect(wear.getX(0)).toBeCloseTo(0.5)
  expect(wear.getX(1)).toBe(0)
  geometry.dispose()
})

it('retains a local metal crease after unloading a bent hinge', () => {
  const rest = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -1, 0])
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute([0.2, 0.01, 0, 0.2, 0.5, 0], 3))
  geometry.setAttribute('normal', new Float32BufferAttribute([0.6, 0, 0.8, 0.6, 0, 0.8], 3))
  const detail = bindSurfaceDetail(geometry, rest, [0, 1, 2, 1, 0, 3], { metal: true })
  const { normal } = geometry.attributes
  detail.update(rest)
  expect(normal.getZ(0)).toBeCloseTo(0.8)
  const folded = rest.slice()
  folded.set([0, 0, 1], 9)
  detail.update(folded)
  // The ridge follows the bisector of the bent faces (+Y and +Z).
  const bisector = new Vector3(0, 1, 1).normalize()
  expect(new Vector3().fromBufferAttribute(normal, 0).dot(bisector)).toBeGreaterThan(0.98)
  expect(normal.getZ(1)).toBeCloseTo(0.8)
  detail.update(rest)
  expect(normal.getZ(0)).toBeGreaterThan(0.98)
  expect(geometry.attributes.position.getZ(0)).toBeLessThan(0)
  expect(geometry.attributes.position.getZ(1)).toBe(0)
  geometry.dispose()
})

it('keeps Shiba details aligned inside and outside the moving rubber skin', () => {
  const definition = workpieceDefinitions.shiba
  const { positions } = createPlacementDraft(definition, definition.defaultPose)
  const geometry = new BufferGeometry()
  const points = new Float32BufferAttribute([0, 0, 0, 0.15, 0.59, 0.28, 0.02, 0.25, 0.58], 3)
  geometry.setAttribute('position', points)
  const expected = transformed(points.array)
  const detail = bindRubberToy(geometry, positions, definition.dimensions.height, 'shiba')
  detail.update(transformed(positions))
  expected.forEach((value, i) => expect(points.array[i]).toBeCloseTo(value, 5))
  geometry.dispose()
})

it('shades the squashed ball smoothly across its texture seam', () => {
  const definition = workpieceDefinitions.ball
  const { positions } = createPlacementDraft(definition, definition.defaultPose)
  const geometry = new SphereGeometry(definition.dimensions.width / 2, 24, 16)
  const { position, normal } = geometry.attributes
  bindRubberToy(geometry, positions, definition.dimensions.height, 'ball')
    .update(positions.map((value, i) => i % 3 === 1 ? value * 0.6 : value))
  // The first and last vertex of each ring meet at the seam.
  for (let ring = 1; ring < 16; ring++) {
    const [first, last] = [ring * 25, ring * 25 + 24]
    for (let axis = 0; axis < 3; axis++) {
      expect(position.getComponent(last, axis)).toBeCloseTo(position.getComponent(first, axis), 5)
      expect(normal.getComponent(last, axis)).toBeCloseTo(normal.getComponent(first, axis), 5)
    }
  }
  geometry.dispose()
})

it('starts broken faces without the selection glow', () => {
  const { brick } = workpieceDefinitions
  for (const material of fragmentMaterials(brick, brick.appearance!)) {
    expect((material as MeshStandardMaterial).emissiveIntensity).toBe(0)
  }
})

it('turns authored normals with tilted, flipped and collapsed panels', () => {
  const panel = new PlaneGeometry(2, 1)
  const authored = new Vector3(1, 2, 3).normalize()
  panel.attributes.normal.setXYZ(0, authored.x, authored.y, authored.z)
  const material = new MeshStandardMaterial()
  const skin = bentSkin(panel, material)
  for (const angle of [0.73, Math.PI, 0]) {
    const up = new Vector3(0, 0, 1)
    const axis = new Vector3(1, 1, 0).normalize()
    bend(skin, point => angle ? point.applyAxisAngle(axis, angle) : point.setScalar(0))
    const bent = angle ? up.clone().applyAxisAngle(axis, angle) : new Vector3()
    const expected = authored.clone().applyQuaternion(new Quaternion().setFromUnitVectors(up, bent))
    const actual = new Vector3().fromBufferAttribute(skin.mesh.geometry.attributes.normal, 0)
    expect(actual.distanceTo(expected)).toBeLessThan(1e-6)
  }
  skin.mesh.geometry.dispose()
  panel.dispose()
  material.dispose()
})

it('preserves normalized wrapper colours on cut sticks and pressed flakes without editing the source', () => {
  const source = new CylinderGeometry(crayonRadius, crayonRadius, crayonEnd * 2, 24, 6, true)
    .rotateZ(Math.PI / 2).deleteAttribute('uv').toNonIndexed()
  const print = new Uint16BufferAttribute(new Uint16Array(source.attributes.position.count * 4).fill(32768), 4, true)
  source.setAttribute('color', print)
  const before = source.attributes.position.array.slice()
  const part = { stick: 0, lo: -0.3, hi: 0.2 }
  for (const pressed of [undefined, { roll: 0.7, thickness: 0.02, seed: 3 }]) {
    const piece = crayonGeometry(source, { ...part, pressed })
    const { color, normal, position } = piece.attributes
    expect(color.count).toBe(position.count)
    expect(color.array.some(value => Math.abs(value - 32768 / 65535) < 1e-6)).toBe(true)
    expect(normal.array.every(Number.isFinite)).toBe(true)
    expect(position.array.every(Number.isFinite)).toBe(true)
    piece.dispose()
  }
  expect(source.attributes.position.array).toEqual(before)
  source.dispose()
})
