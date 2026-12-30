import { Group, MeshStandardMaterial, type BatchedMesh } from 'three'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { contactFracture } from '../src/objects/contactFracture'
import { flatten, type FragmentGeometry } from '../src/objects/cuboidFracture'
import type { RigidFragment } from '../src/objects/fracturePhysics'
import { workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { meshPiece, pack, type PieceId, type PieceReply, type PieceRequest } from '../src/rendering/pieceMesh'
import { VacuumVortex } from '../src/rendering/vacuumVortex'

type Requests = { id: PieceId; first: number; requests: PieceRequest[] }

class FakeWorker {
  static started: FakeWorker[] = []
  onmessage?: (event: { data: PieceReply }) => void
  onerror?: () => void
  terminated = false
  readonly received: number[] = []
  private readonly requests = new Map<number, PieceRequest>()
  private id: PieceId = 'brick'

  constructor() { FakeWorker.started.push(this) }

  postMessage({ id, first, requests }: Requests) {
    this.id = id
    requests.forEach((request, i) => {
      this.received.push(first + i)
      this.requests.set(first + i, request)
    })
  }

  reply(number: number, fail = false) {
    this.onmessage!({ data: { number, mesh: fail ? undefined : pack(meshPiece(this.id, this.requests.get(number)!)) } })
  }

  terminate() { this.terminated = true }
}

const cut = contactFracture(workpieceDefinitions.brick, { head: 'wedge', point: [0, 0.24, 0], rotation: [0, 0, 0, 1] })
if (cut.representation !== 'rigid' || !cut.fracturePattern) throw Error('Expected a broken brick')
const pattern = cut.fracturePattern
const shard = (geometry: FragmentGeometry) => ({
  geometry, body: { isSleeping: () => true, translation: () => geometry.center, rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }) },
}) as unknown as RigidFragment
const loose = pattern.map(shard)
const later = pattern.flatMap(flatten).length - pattern.length

let pieceBatch: typeof import('../src/rendering/pieces').pieceBatch
const invalidate = vi.fn()

beforeEach(async () => {
  FakeWorker.started = []
  invalidate.mockClear()
  vi.stubGlobal('Worker', FakeWorker)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  // The workers and the finished pieces are shared by the whole module.
  vi.resetModules()
  ;({ pieceBatch } = await import('../src/rendering/pieces'))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function showBroken() {
  const display = pieceBatch(cut, [new MeshStandardMaterial()], invalidate)!
  display.update(loose)
  const mesh = display.group.children[0] as BatchedMesh
  const vertices = () => Array.from({ length: mesh.instanceCount }, (_, id) => id).filter(id => mesh.getVisibleAt(id))
    .reduce((sum, id) => sum + mesh.getGeometryRangeAt(mesh.getGeometryIdAt(id))!.vertexCount, 0)
  return { display, vertices }
}

it('asks for a frame when a detailed piece arrives, and swaps it in while the pieces sleep', () => {
  const { display, vertices } = showBroken()
  const [first] = FakeWorker.started
  const plain = vertices()
  expect(first.received).toHaveLength(pattern.length)
  expect(invalidate).not.toHaveBeenCalled()
  first.received.forEach(number => first.reply(number))
  expect(invalidate).toHaveBeenCalledTimes(pattern.length)
  display.update(loose)
  expect(vertices()).toBeGreaterThan(plain)

  display.dispose()
  const [, second] = FakeWorker.started
  second.reply(second.received[0])
  expect(invalidate).toHaveBeenCalledTimes(pattern.length)
})

it('leaves every piece of a melon to the clean-up while detailed pieces still replace bare ones', () => {
  const { melon } = workpieceDefinitions
  const broken = contactFracture(melon, { head: 'flat', point: [0, melon.dimensions.height / 2, 0], rotation: [0, 0, 0, 1] })
  if (broken.representation !== 'rigid') throw Error('Expected a broken melon')
  const pieces = broken.fracturePattern!.flatMap(flatten).map(shard)
  const display = pieceBatch(broken, [new MeshStandardMaterial(), new MeshStandardMaterial()])!
  display.update(pieces)
  // Some detailed pieces lack the sliver of skin that their bare cell has.
  for (const worker of FakeWorker.started) worker.received.slice(0, worker.received.length / 2).forEach(number => worker.reply(number))
  display.update(pieces)
  const vortex = new VacuumVortex()
  expect(vortex.start(new Group().add(new Group().add(display.group)))).toBeGreaterThan(0)
  // The hose is one more.
  expect(vortex.group.children).toHaveLength(pieces.length + 1)
  vortex.cancel()
  display.dispose()
})

it('requests each piece once, however many objects show it', () => {
  showBroken()
  showBroken()
  const [first, second] = FakeWorker.started
  expect(FakeWorker.started).toHaveLength(2)
  expect(first.received).toHaveLength(pattern.length)
  expect(second.received).toHaveLength(later)
})

it('keeps the plain shape of a piece that cannot be cut', () => {
  const { display, vertices } = showBroken()
  const plain = vertices()
  const [first] = FakeWorker.started
  first.received.forEach(number => first.reply(number, true))
  display.update(loose)
  expect(vertices()).toBe(plain)
  // Nothing is left waiting, so another object does not ask again.
  showBroken()
  expect(first.received).toHaveLength(pattern.length)
})

it('replaces a crashed worker, which continues with the outstanding pieces', () => {
  const { display, vertices } = showBroken()
  const [first] = FakeWorker.started
  const plain = vertices()
  first.reply(first.received[0])
  first.onerror!()
  expect(first.terminated).toBe(true)
  const fresh = FakeWorker.started[2]
  expect(fresh.received).toHaveLength(pattern.length - 1)
  fresh.received.forEach(number => fresh.reply(number))
  display.update(loose)
  expect(vertices()).toBeGreaterThan(plain)
})

it('stops replacing workers that keep crashing and meshes the pieces itself', () => {
  const { display, vertices } = showBroken()
  const plain = vertices()
  for (let i = 0; i < 10; i++) FakeWorker.started.find(worker => !worker.terminated)?.onerror!()
  expect(FakeWorker.started).toHaveLength(4)
  expect(FakeWorker.started.every(worker => worker.terminated)).toBe(true)
  expect(invalidate).toHaveBeenCalled()
  display.update(loose)
  expect(vertices()).toBeGreaterThan(plain)
})

it.each([0, 1, 2])('falls back if construction fails after %i workers started', count => {
  vi.stubGlobal('Worker', class extends FakeWorker {
    constructor() {
      if (FakeWorker.started.length === count) throw new Error('Worker construction refused')
      super()
    }
  })
  const { display, vertices } = showBroken()
  if (count === 2) {
    const plain = vertices()
    FakeWorker.started[0].onerror!()
    display.update(loose)
    expect(vertices()).toBeGreaterThan(plain)
  }
  expect(vertices()).toBeGreaterThan(0)
  expect(FakeWorker.started).toHaveLength(count)
  expect(FakeWorker.started.every(worker => worker.terminated)).toBe(true)
  display.dispose()
})
