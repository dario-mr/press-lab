import { init } from '@dimforge/rapier3d-compat'
import { type BatchedMesh, BufferAttribute, BufferGeometry, MeshStandardMaterial, Quaternion, Triangle, Vector3 } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { beforeAll, expect, it, vi } from 'vitest'
import modelData from '../src/assets/models/apple.glb?url&inline'
import { contactFracture } from '../src/objects/contactFracture'
import { flatten, type FragmentGeometry } from '../src/objects/cuboidFracture'
import type { RigidFragment } from '../src/objects/fracturePhysics'
import { workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { appleBlades, appleDepth, applePiece } from '../src/rendering/apple'
import { TriangleBlocks } from '../src/rendering/clipGeometry'
import { fragmentBatches } from '../src/rendering/fractureDisplay'
import { shapeApple } from '../src/rendering/fruitDent'
import type { PressHead } from '../src/simulation/pressHeads'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

vi.mock('../src/rendering/workpieceVisual', async original => ({
  ...await original<object>(), rigidDisplayGeometry: () => model.clone(),
}))

const { dimensions } = workpieceDefinitions.apple

// The peel and stalk of the shipped model, sized as in the game but without its images.
async function loadModel() {
  const file = await (await fetch(modelData)).arrayBuffer()
  const header = new DataView(file).getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, header)))
  const parts: BufferGeometry[] = json.meshes.map(({ primitives: [{ attributes, indices }] }: any) => {
    const read = (index: number) => {
      const { bufferView, byteOffset = 0, count, componentType, type } = json.accessors[index]
      const start = 28 + header + (json.bufferViews[bufferView].byteOffset ?? 0) + byteOffset
      const itemSize = { SCALAR: 1, VEC2: 2, VEC3: 3 }[type as string]!
      const bytes = file.slice(start, start + count * itemSize * (componentType === 5123 ? 2 : 4))
      return new BufferAttribute(componentType === 5123 ? new Uint16Array(bytes) : new Float32Array(bytes), itemSize)
    }
    const part = new BufferGeometry().setIndex(read(indices))
    for (const [name, source] of [['position', 'POSITION'], ['normal', 'NORMAL'], ['uv', 'TEXCOORD_0']]) {
      part.setAttribute(name, read(attributes[source]))
    }
    return part
  })
  const whole = mergeGeometries(parts, true)
  const model = new BufferGeometry()
  const loose = parts.map(part => part.toNonIndexed())
  for (const name of ['position', 'normal', 'uv']) {
    const arrays = loose.map(part => part.attributes[name].array)
    model.setAttribute(name, new BufferAttribute(Float32Array.from(arrays.flatMap(array => [...array])), name === 'uv' ? 2 : 3))
  }
  const count = loose[0].attributes.position.count
  model.addGroup(0, count, 0)
  model.addGroup(count, loose[1].attributes.position.count, 1)
  model.computeBoundingBox()
  const size = model.boundingBox!.getSize(new Vector3())
  for (const shape of [model, whole]) {
    shape.center().scale(dimensions.width / size.x, dimensions.height / size.y, dimensions.depth / size.z)
  }
  return { model, peel: parts[0], whole }
}

let model: BufferGeometry
let peel: BufferGeometry
let whole: BufferGeometry
beforeAll(async () => {
  await init();
  ({ model, peel, whole } = await loadModel())
})

function crush(head: PressHead, x: number) {
  const simulation = new PressSimulation('empty')
  try {
    simulation.setHead(head)
    const apple = simulation.spawn('apple', { x, z: 0 })!
    for (let i = 0; i < 120; i++) simulation.advance(fixedStep)
    simulation.move('lower')
    for (let i = 0; i < 650 && !apple.fragments; i++) simulation.advance(fixedStep)
    const { fractureDefinition } = apple
    if (fractureDefinition.representation !== 'rigid') throw new Error('Unexpected apple')
    return fractureDefinition
  } finally {
    simulation.dispose()
  }
}

function measure({ restPosition }: BufferGeometry['attributes'], start: number, count: number) {
  const triangle = new Triangle()
  const facing = new Vector3()
  const total = new Vector3()
  let area = 0
  for (let i = start; i < start + count; i += 3) {
    triangle.setFromAttributeAndIndices(restPosition, i, i + 1, i + 2)
    area += triangle.getArea()
    total.addScaledVector(triangle.getNormal(facing), triangle.getArea())
  }
  return { area, total }
}

it('finds the peel of the model from its measurements', () => {
  const { position } = model.attributes
  const point = new Vector3()
  for (let i = 0; i < model.groups[0].count; i += 7) {
    expect(Math.abs(appleDepth(point.fromBufferAttribute(position, i), dimensions))).toBeLessThan(0.002)
  }
  expect(appleDepth(point.set(0.2, 0, 0), dimensions)).toBeGreaterThan(0.1)
  expect(appleDepth(point.set(0, 0.36, 0), dimensions)).toBeLessThan(-0.05)
})

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('closes every piece with its peel after a %s break', head => {
  const blocks = new TriangleBlocks(model)
  const whole = new BufferGeometry().setAttribute('restPosition', model.attributes.position)
  const { area: skin } = measure(whole.attributes, 0, model.groups[0].count)
  for (const x of [0, 0.03]) {
    const pattern = crush(head, x).fracturePattern!
    let kept = 0
    let stalks = 0
    for (const top of pattern) {
      const blades = appleBlades(top)
      expect(blades).toHaveLength(head === 'wedge' ? 1 : 0)
      for (const cell of flatten(top)) {
        const piece = applePiece(model, blocks, cell, dimensions, 2, blades)
        const [outer, stalk, flesh] = piece.groups
        const { area, total } = measure(piece.attributes, 0, outer.count)
        const cut = measure(piece.attributes, flesh.start, flesh.count)
        // The outward faces of a closed surface cancel out.
        expect(total.add(cut.total).length()).toBeLessThan(0.012 * (area + cut.area))
        expect(cut.area).toBeGreaterThan(0)
        if (cell === top) {
          kept += area
          stalks += Number(stalk.count > 0)
          if (head === 'wedge') {
            const { normal } = piece.attributes
            for (let i = flesh.start; i < flesh.start + flesh.count; i++) {
              expect(blades[0].normal.dot(new Vector3().fromBufferAttribute(normal, i))).toBeCloseTo(1, 4)
            }
          }
        }
        piece.dispose()
      }
    }
    expect(kept).toBeCloseTo(skin, 4)
    expect(stalks).toBe(1)
  }
})

it('has every piece ready when it breaks off', () => {
  const definition = crush('flat', 0)
  const pattern = definition.fracturePattern!
  const body = { isSleeping: () => false, translation: () => new Vector3(), rotation: () => new Quaternion() }
  const fragments = (cells: readonly FragmentGeometry[]) => cells.map(geometry => ({ geometry, body }) as unknown as RigidFragment)
  const materials = [0, 1, 2].map(() => new MeshStandardMaterial())
  const display = fragmentBatches(definition, materials)!
  // Every piece shows one mesh of flesh.
  const shown = () => (display.group.children as BatchedMesh[]).filter(batch => batch.material === materials[2])
    .reduce((sum, batch) => sum + Array.from({ length: batch.instanceCount }, (_, i) => +batch.getVisibleAt(i)).reduce((a, b) => a + b, 0), 0)

  const first = fragments(pattern)
  display.update(first)
  expect(shown()).toBe(pattern.length)
  // The last one splits before its turn to be built.
  const last = pattern.filter(cell => cell.children).at(-1)!
  const split = fragments([...pattern.filter(cell => cell !== last), ...last.children!])
  display.update(split)
  expect(shown()).toBe(split.length)
  for (let i = 0; i < pattern.length; i++) display.update(split)
  expect(shown()).toBe(split.length)
  const all = fragments(pattern.flatMap(flatten).filter(cell => !cell.children))
  display.update(all)
  expect(shown()).toBe(all.length)
  display.dispose()
})

it('shades a dented peel smoothly across its texture seam', () => {
  const dented = whole.clone()
  shapeApple(dented, workpieceDefinitions.apple, 0.69, { head: 'flat', point: [0, 0.2, 0], rotation: [0, 0, 0, 1] })
  const { restPosition, normal } = dented.attributes
  const seen = new Map<string, Vector3>()
  let shared = 0
  for (let i = 0; i < normal.count; i++) {
    const key = [restPosition.getX(i), restPosition.getY(i), restPosition.getZ(i)].map(v => v.toFixed(5)).join()
    const facing = new Vector3().fromBufferAttribute(normal, i)
    const twin = seen.get(key)
    if (twin) {
      shared++
      expect(facing.distanceTo(twin)).toBeLessThan(1e-5)
    } else seen.set(key, facing)
  }
  expect(shared).toBeGreaterThan(50)
})

// The highest point of the stalk, whether on the whole fruit or on its piece.
const highest = (position: { count: number; getY(i: number): number }, first: number) => {
  let top = -Infinity
  for (let i = first; i < position.count; i++) top = Math.max(top, position.getY(i))
  return top
}

it.each(['flat', 'point', 'wedge', 'cylinder'] as const)('bends the stalk out of the way of the %s and leaves it bent', head => {
  const simulation = new PressSimulation('empty')
  simulation.setHead(head)
  const apple = simulation.spawn('apple', { x: 0, z: 0 })!
  for (let i = 0; i < 60; i++) simulation.advance(fixedStep)
  expect(apple.apple!.stalk).toBeUndefined()
  const shown = whole.clone()
  const stalkStart = peel.attributes.position.count
  const straight = highest(shown.attributes.position, stalkStart)
  simulation.move('lower')
  for (let i = 0; i < 900 && !apple.fragments; i++) {
    simulation.advance(fixedStep)
    const { pose, height } = apple
    if (!apple.apple!.stalk || !pose || head !== 'flat') continue
    shapeApple(shown, apple.definition, height!, apple.rindContact, apple.apple!.stalk)
    // The plate only ever rests on the stalk.
    expect(pose.position.y + highest(shown.attributes.position, stalkStart)).toBeLessThan(simulation.snapshot().gap + 0.012)
  }
  expect(apple.lifecycle).toBe('fractured')
  // Its pieces start out squeezed, and have sprung back once the press is up.
  expect(apple.apple!.squeezed).toBeGreaterThan(0.5)
  const bent = apple.apple!.stalk!
  expect(Math.hypot(...bent)).toBeCloseTo(1, 5)
  shapeApple(shown, apple.definition, dimensions.height, undefined, bent)
  expect(highest(shown.attributes.position, stalkStart)).toBeLessThan(straight - 0.004)
  simulation.resetPress()
  for (let i = 0; i < 900 && !simulation.snapshot().atTop; i++) simulation.advance(fixedStep)
  const left = apple.apple!.stalk
  expect(apple.apple!.squeezed).toBe(0)
  const scene = structuredClone(simulation.saveScene())
  simulation.clear()
  expect(simulation.loadScene(scene)).toBe(true)
  expect(simulation.workpiece!.apple!.stalk).toEqual(left)
  simulation.dispose()
})

it('keeps the stalk bent on the piece that carries it', () => {
  const cut = contactFracture(workpieceDefinitions.apple, { head: 'flat', point: [0, 0.28, 0], rotation: [0, 0, 0, 1] })
  if (cut.representation !== 'rigid') throw Error('Expected rigid body')
  const materials = [0, 1, 2].map(() => new MeshStandardMaterial())
  const display = fragmentBatches(cut, materials)!
  if (!('prepare' in display)) throw Error('Expected prepared pieces')
  const pieces = cut.fracturePattern!.map(geometry => ({
    geometry, body: { isSleeping: () => false, translation: () => new Vector3(), rotation: () => new Quaternion() },
  })) as unknown as RigidFragment[]
  display.update(pieces)
  const stalk = () => highest((display.group.children[1] as BatchedMesh).geometry.attributes.position, 0)
  const straight = stalk()
  display.update(pieces, [-0.954, 0.3, 0])
  expect(stalk()).toBeLessThan(straight - 0.05)
  display.dispose()
})
