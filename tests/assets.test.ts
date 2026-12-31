import { init } from '@dimforge/rapier3d-compat'
import { BatchedMesh, Box3, Matrix4, Quaternion, Vector3, type BufferGeometry, type TypedArray } from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { shotsFor } from '../src/audio/soundPalette'
import { contactFracture } from '../src/objects/contactFracture'
import { flatten } from '../src/objects/cuboidFracture'
import { discoPieces } from '../src/objects/discoBall'
import { splinters } from '../src/objects/dolls'
import { alarmClockPieces } from '../src/objects/alarmClock'
import { crayonPieces } from '../src/objects/crayons'
import { geodeChunks } from '../src/objects/geode'
import { keyboardPieces } from '../src/objects/keyboard'
import { laptopPieces } from '../src/objects/laptop'
import { lavaLampPieces } from '../src/objects/lavaLamp'
import { toyCarPieces } from '../src/objects/toyCar'
import { bankCells } from '../src/objects/piggyBank'
import { isMasonry, workpieceCatalogue, workpieceDefinitions, type WorkpieceDefinition, type WorkpieceId } from '../src/objects/workpieceDefinitions'
import { cartonModel } from '../src/rendering/carton'
import { fragmentBatches } from '../src/rendering/fractureDisplay'
import type { PieceId } from '../src/rendering/pieceMesh'
import { meshedPiece } from '../src/rendering/pieces'
import { hasImportedModel, sources } from '../src/rendering/workpieceAssets'
import { fragmentMaterials, rigidDisplayGeometry } from '../src/rendering/workpieceVisual'
import { bedFixtures, type BedFixture } from '../src/simulation/bedFixtures'
import type { SoundEvent } from '../src/simulation/soundEvents'

type Files = Record<string, () => Promise<string>>
const models = import.meta.glob('../src/assets/models/*.glb', { query: '?url&inline', import: 'default' }) as Files
const clips = import.meta.glob('../src/assets/audio/*', { query: '?url&inline', import: 'default' }) as Files
const named = (files: Files) => Object.entries(files).map(([path, read]): [string, () => Promise<Uint8Array>] =>
  [path.split('/').pop()!, async () => Uint8Array.from(atob((await read()).split(',')[1]), char => char.charCodeAt(0))])

beforeAll(async () => { await init() })

it('ships no model or texture that nothing uses', () => {
  const code = Object.values(import.meta.glob<string>('../src/**/*.{ts,tsx,css}', { eager: true, query: '?raw', import: 'default' })).join('\n')
  const files = Object.keys(import.meta.glob(['../src/assets/models/*', '../src/assets/textures/*'])).map(path => path.split('/').pop()!)
  expect(files.length).toBeGreaterThan(0)
  expect(files.filter(name => !code.includes(`/${name}`))).toEqual([])
})

it('gives every catalogue object a size and a weight', () => {
  for (const { id, mass, dimensions: { width, height, depth } } of workpieceCatalogue) {
    for (const value of [mass, width, height, depth]) expect(value > 0 && Number.isFinite(value), id).toBe(true)
  }
})

describe('sounds', () => {
  it('has a clip for every sound, and a sound for every clip', () => {
    const kinds = Object.keys({
      coin: 0, place: 0, scatter: 0, impact: 0, crack: 0, fracture: 0, buckle: 0, squish: 0, spring: 0, swallow: 0,
    } satisfies Record<SoundEvent['kind'], 0>) as SoundEvent['kind'][]
    // SoundEngine plays these directly.
    const played = new Set(['motor-loop', 'vacuum', 'broom'])
    for (const kind of kinds) for (const material of Object.keys(workpieceDefinitions) as WorkpieceId[]) {
      for (const fragment of [false, true]) for (const intensity of [0.1, 0.5, 1]) {
        for (const { group } of shotsFor({ kind, material, fragment, intensity })) played.add(group)
      }
    }
    const recorded = new Set(named(clips).map(([name]) => name.replace(/(-\d+)?\.mp3$/, '')))
    expect([...recorded].sort()).toEqual([...played].sort())
  })

  it.each(named(clips))('%s is not silent', async (name, read) => {
    const file = await read()
    expect(file.length, name).toBeLessThan(100_000)
    expect(framesWithSound(file)).toBeGreaterThan(0)
  })
})

/** Counts the MP3 frames that hold any sound. An encoder stores silence as frames with no data in them. */
function framesWithSound(file: Uint8Array) {
  const kbps = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
  let count = 0
  for (let start = 0; start + 40 < file.length;) {
    const [sync, version, rates, mode] = file.subarray(start)
    // MPEG 1, layer 3, with or without a checksum
    if (sync !== 0xff || (version & 0xfe) !== 0xfa) { start++; continue }
    let bit = 8 * (start + (version & 1 ? 4 : 6))
    const read = (length: number) => {
      let value = 0
      for (; length; length--, bit++) value = value * 2 + (file[bit >> 3] >> (7 - (bit & 7)) & 1)
      return value
    }
    const channels = mode >> 6 === 3 ? 1 : 2
    bit += channels === 1 ? 18 : 20
    let size = 0
    for (let granule = 0; granule < 2 * channels; granule++) {
      size += read(12)
      bit += 47
    }
    if (size) count++
    start += Math.floor(144_000 * kbps[rates >> 4] / [44_100, 48_000, 32_000][rates >> 2 & 3]) + (rates >> 1 & 1)
  }
  return count
}

/** Points that are nowhere, and points a triangle uses that have no normal. One such pixel blackens part of the bed. */
function faults(position: TypedArray, normal?: TypedArray, index: ArrayLike<number> = Array.from({ length: position.length / 3 }, (_, i) => i)) {
  let nowhere = 0, unlit = 0
  for (let i = 0; i < index.length; i++) {
    const at = index[i] * 3
    if (!Number.isFinite(position[at] + position[at + 1] + position[at + 2])) nowhere++
    if (normal && !(Math.hypot(normal[at], normal[at + 1], normal[at + 2]) > 1e-6)) unlit++
  }
  return { nowhere, unlit }
}
const sound = { nowhere: 0, unlit: 0 }
const check = ({ attributes: { position, normal }, index }: BufferGeometry, name: string) =>
  expect(faults(position.array, normal.array, index?.array), name).toEqual(sound)

describe('models', () => {
  const precut: Record<string, readonly unknown[]> = {
    alarmclock: alarmClockPieces, crayons: crayonPieces, disco: discoPieces, dolls: splinters, geode: geodeChunks, keyboard: keyboardPieces, laptop: laptopPieces, lavalamp: lavaLampPieces, piggy: bankCells, toycar: toyCarPieces,
  }

  it.each(named(models))('%s is sound and fits its object', async (name, read) => {
    const file = await read()
    expect(file.length).toBeLessThan(4_000_000)
    const header = new DataView(file.buffer).getUint32(12, true)
    const { nodes, scenes, meshes, accessors, bufferViews } = JSON.parse(new TextDecoder().decode(file.subarray(20, 20 + header)))
    const array = (accessor: number): TypedArray => {
      const { bufferView, byteOffset = 0, count, componentType, type } = accessors[accessor]
      const start = 28 + header + (bufferViews[bufferView].byteOffset ?? 0) + byteOffset
      const Values = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[componentType as 5121]
      return new Values(file.buffer.slice(start, start + count * (type === 'VEC3' ? 3 : 1) * Values.BYTES_PER_ELEMENT))
    }
    const bounds = new Box3(), pieces = new Set<number>(), feet: Record<string, Box3> = {}
    function visit(id: number, parent: Matrix4, piece?: number) {
      const { matrix, translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1], mesh, children = [], extras } = nodes[id]
      const place = parent.clone().multiply(matrix ? new Matrix4().fromArray(matrix)
        : new Matrix4().compose(new Vector3().fromArray(translation), new Quaternion().fromArray(rotation), new Vector3().fromArray(scale)))
      piece = extras?.piece ?? piece
      for (const { attributes, indices } of meshes[mesh]?.primitives ?? []) {
        const position = array(attributes.POSITION)
        const normal = attributes.NORMAL === undefined ? undefined : array(attributes.NORMAL)
        expect(faults(position, normal, indices === undefined ? undefined : array(indices)), nodes[id].name).toEqual(sound)
        for (let i = 0; i < position.length; i += 3) bounds.expandByPoint(new Vector3().fromArray(position, i).applyMatrix4(place))
        if (piece !== undefined) pieces.add(piece)
        if (name === 'press.glb' && nodes[id].name in bedFixtures) for (let i = 0; i < position.length; i += 3) {
          if (Math.abs(position[i + 1]) < 1e-4) (feet[nodes[id].name] ??= new Box3()).expandByPoint(new Vector3().fromArray(position, i))
        }
      }
      for (const child of children) visit(child, place, piece)
    }
    for (const node of scenes[0].nodes) visit(node, new Matrix4())
    // A fixture that narrows towards the bed seems to float above it.
    if (name === 'press.glb') for (const fixture of ['vblock', 'ring', 'spikes'] satisfies BedFixture[]) {
      expect(feet[fixture].max.x, fixture).toBeCloseTo(bedFixtures[fixture].halfWidth, 3)
      expect(feet[fixture].max.z, fixture).toBeCloseTo(bedFixtures[fixture].halfLength, 3)
    }

    const id = Object.keys(sources).find(id => sources[id].url.endsWith(`/${name}`)) as WorkpieceId | undefined
    if (!id) return
    if (precut[id]) expect([...pieces].sort((a, b) => a - b)).toEqual(precut[id].map((_, i) => i))
    // The game stretches a model to its object's size, which must not distort it.
    const { width, height, depth } = workpieceDefinitions[id].dimensions
    const size = bounds.getSize(new Vector3())
    const stretch = [width / size.x, height / size.y, depth / size.z]
    // The Shiba's body is narrower than its remastered model.
    expect(Math.max(...stretch) / Math.min(...stretch)).toBeLessThan(id === 'shiba' ? 1.15 : 1.03)
  })

  const drawn = workpieceCatalogue.filter(({ id }) => !hasImportedModel(id))
  it.each(drawn.map((definition): [WorkpieceId, WorkpieceDefinition] => [definition.id, definition]))('draws a sound %s', (id, definition) => {
    if (definition.representation === 'rigid') return check(rigidDisplayGeometry(definition), id)
    if (definition.representation !== 'thin-shell') throw new Error('Expected a shell')
    const { vertices, faces } = definition.geometry()
    check(cartonModel(new Float32Array(vertices), new Uint32Array(faces)).geometry, id)
  })

  // The pieces of precut models are in their files, checked above. The apple and the ice need their loaded model.
  const cut = workpieceCatalogue.filter(({ id, representation, material }) => representation === 'rigid' && 'fracture' in material
    && id !== 'magnets' && (!hasImportedModel(id) || id === 'soap' || isMasonry({ id })))
  it('covers every object whose pieces are cut in the game', () => {
    expect(cut.map(({ id }) => id)).toEqual(['brick', 'tile', 'glass', 'crate', 'melon', 'egg', 'bulb', 'mug', 'concrete', 'soap'])
  })
  it.each(cut.map((definition): [WorkpieceId, WorkpieceDefinition] => [definition.id, definition]))('breaks %s into sound pieces', (id, definition) => {
    for (const head of ['flat', 'point'] as const) {
      const top = definition.dimensions.height / 2
      const broken = contactFracture(definition, { head, point: [0.02, top, 0.02], rotation: [0, 0, 0, 1] })
      if (broken.representation !== 'rigid') throw new Error('Expected pieces')
      if (id === 'soap' || id === 'melon' || isMasonry(definition)) {
        for (const cell of broken.fracturePattern!.flatMap(flatten)) check(meshedPiece(id as PieceId, { cell }), `${id} under the ${head} head`)
        continue
      }
      const batches: BatchedMesh[] = []
      fragmentBatches(broken, fragmentMaterials(broken, broken.appearance!))!.group.traverse(object => {
        if (object instanceof BatchedMesh) batches.push(object)
      })
      expect(batches.length).toBeGreaterThan(0)
      for (const { geometry } of batches) check(geometry, `${id} under the ${head} head`)
    }
  })
})
