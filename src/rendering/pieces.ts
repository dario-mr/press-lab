import { BatchedMesh, BufferAttribute, BufferGeometry, Float32BufferAttribute, Group, Matrix4, Object3D, Quaternion, Sphere, type MeshStandardMaterial } from 'three'
import type { StalkDirection } from '../objects/apple'
import { contactFracture } from '../objects/contactFracture'
import { flatten, fragmentHullScale, type FragmentGeometry } from '../objects/cuboidFracture'
import type { RigidFragment } from '../objects/fracturePhysics'
import { workpieceDefinitions, type WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { cuttableModel } from './cuttableModel'
import { bendStalk, type Squeeze } from './fruitDent'
import { markFlattened, meshPiece, pack, unpack, type PackedModel, type PieceId, type PieceReply, type PieceRequest } from './pieceMesh'
import { unsquash } from './soapPiece'

const pieces = new WeakMap<FragmentGeometry, BufferGeometry>()

/** One detailed piece in its body frame. */
export function meshedPiece(id: PieceId, request: PieceRequest) {
  let piece = pieces.get(request.cell)
  if (!piece) {
    piece = meshPiece(id, request, cutModel(id))
    pieces.set(request.cell, piece)
  }
  return piece
}

function cutModel(id: PieceId) {
  if (id !== 'apple' && id !== 'ice') return
  const definition = workpieceDefinitions[id]
  return { ...cuttableModel(definition), dimensions: definition.dimensions }
}

/** The bare cell, shown for the few frames until its rough piece arrives from the worker. */
export function plainPiece({ parts, ...cell }: FragmentGeometry, id?: PieceId) {
  const positions: number[] = []
  const rest: number[] = []
  for (const { center, vertices, indices } of parts ?? [cell]) for (const i of indices) {
    const point = [vertices[i * 3] + center.x, vertices[i * 3 + 1] + center.y, vertices[i * 3 + 2] + center.z]
    rest.push(...cell.soap ? unsquash(cell.soap.squash, [...point]) : point)
    positions.push(point[0] - cell.center.x, point[1] - cell.center.y, point[2] - cell.center.z)
  }
  const piece = new BufferGeometry()
  piece.setAttribute('position', new Float32BufferAttribute(positions, 3))
  piece.setAttribute('restPosition', new Float32BufferAttribute(rest, 3))
  piece.computeVertexNormals()
  if (id === 'ice') {
    piece.setAttribute('facetEdge', new BufferAttribute(new Float32Array(rest.length).fill(1), 3))
    piece.addGroup(0, cell.exteriorIndexCount, 0)
    piece.addGroup(cell.exteriorIndexCount, cell.indices.length - cell.exteriorIndexCount, 1)
    return piece.scale(fragmentHullScale, fragmentHullScale, fragmentHullScale)
  }
  if (id === 'apple') {
    // Somewhere on the cheek, until the real peel arrives.
    piece.setAttribute('uv', new BufferAttribute(new Float32Array(rest.length / 3 * 2).fill(0.5), 2))
    piece.addGroup(0, cell.exteriorIndexCount, 0)
    piece.addGroup(cell.exteriorIndexCount, cell.indices.length - cell.exteriorIndexCount, 2)
    return piece
  }
  if (id === 'soap') markFlattened(piece, cell)
  if (id === 'melon') {
    piece.addGroup(0, cell.exteriorIndexCount, 0)
    piece.addGroup(cell.exteriorIndexCount, cell.indices.length - cell.exteriorIndexCount, 1)
  }
  piece.setIndex(Array.from({ length: rest.length / 3 }, (_, i) => i))
  return piece
}

// Vertices and indices that hold most breaks without growing.
const capacity: Record<string, [number, number][]> = {
  masonry: [[120_000, 720_000]],
  apple: [[100_000, 0], [5_000, 0], [170_000, 0]],
  ice: [[90_000, 0], [16_000, 0]],
  // Leaves room for bare cells, which several melons at once show while the workers catch up.
  melon: [[62_000, 290_000], [230_000, 1_050_000]],
  soap: [[180_000, 1_100_000]],
}

// The part of a piece drawn with one material. Batches copy these views into their own buffers.
function layerOf(piece: BufferGeometry, layer: number) {
  if (!piece.groups.length) return piece
  const group = piece.groups.find(({ materialIndex, count }) => materialIndex === layer && count)
  if (!group) return
  const part = new BufferGeometry()
  let { start, count } = group
  if (piece.index) {
    // The vertices of a layer lie next to each other.
    const indices = Uint32Array.from(piece.index.array.subarray(start, start + count))
    start = indices.reduce((a, b) => Math.min(a, b))
    count = indices.reduce((a, b) => Math.max(a, b)) + 1 - start
    part.setIndex(new BufferAttribute(indices.map(i => i - start), 1))
  }
  for (const [name, { array, itemSize }] of Object.entries(piece.attributes)) {
    part.setAttribute(name, new BufferAttribute(array.subarray(start * itemSize, (start + count) * itemSize), itemSize))
  }
  return part
}

interface Job { id: PieceId; request: PieceRequest }
interface Lane { worker: Worker; models: Set<PieceId>; waiting: Map<number, Job> }

let lanes: Lane[] | undefined
let requested = 0
// A worker that cannot start or keeps crashing is replaced this often. After that, pieces are meshed as they are shown.
let restarts = 2
const working = () => typeof Worker !== 'undefined' && restarts >= 0
const pending = new Set<FragmentGeometry>()
// The displays that need another frame when a piece arrives, even if the simulation has come to rest.
const redraws = new Set<() => void>()
const redraw = () => { for (const invalidate of redraws) invalidate() }

function useMainThread() {
  console.warn('Pieces are meshed without a worker, which can slow down a break.')
  restarts = -1
  for (const { worker } of lanes ?? []) worker.terminate()
  lanes = undefined
  pending.clear()
  redraw()
}

function startLane() {
  let worker: Worker
  try {
    worker = new Worker(new URL('./pieceWorker.ts', import.meta.url), { type: 'module' })
  } catch {
    // A browser can refuse construction before the worker gets an error handler.
    useMainThread()
    return
  }
  const lane: Lane = { worker, models: new Set(), waiting: new Map() }
  lane.worker.onmessage = ({ data: { number, mesh } }: MessageEvent<PieceReply>) => {
    const { id, request: { cell } } = lane.waiting.get(number)!
    lane.waiting.delete(number)
    pending.delete(cell)
    if (!mesh) console.warn(`A piece of the ${id} keeps its plain shape.`)
    if (!pieces.has(cell)) pieces.set(cell, mesh ? unpack(mesh) : plainPiece(cell, id))
    redraw()
  }
  lane.worker.onerror = lane.worker.onmessageerror = () => replaceLane(lane)
  return lane
}

function replaceLane(lane: Lane) {
  if (!lanes?.includes(lane)) return
  if (restarts-- <= 0) return useMainThread()
  const fresh = startLane()
  if (!fresh) return
  lane.worker.terminate()
  lanes[lanes.indexOf(lane)] = fresh
  for (const { id, request } of lane.waiting.values()) send(fresh, id, [request])
}

function send(lane: Lane, id: PieceId, requests: readonly PieceRequest[]) {
  const source = !lane.models.has(id) && cutModel(id)
  if (source) {
    lane.models.add(id)
    lane.worker.postMessage({ id, model: pack(source.model), dimensions: source.dimensions } satisfies PackedModel)
  }
  for (const [i, request] of requests.entries()) {
    lane.waiting.set(requested + i, { id, request })
    pending.add(request.cell)
  }
  // The parts of a later split are requested by themselves.
  const alone = (cell: FragmentGeometry) => ({ ...cell, children: undefined })
  lane.worker.postMessage({
    id, first: requested, requests: requests.map(({ cell, half }) => ({ cell: alone(cell), half: half && alone(half) })),
  })
  requested += requests.length
}

const requestsOf = (top: FragmentGeometry): PieceRequest[] => flatten(top).map(cell => ({ cell, half: top.sliced ? top : undefined }))

/**
 * Meshes pieces in the background. Later splits
 * have their own worker, so several objects breaking together do not wait for each other's.
 */
function requestPieces(id: PieceId, requests: readonly PieceRequest[], split: 0 | 1) {
  // Tests run without workers.
  if (!working()) return
  if (!lanes) {
    lanes = []
    for (let i = 0; i < 2; i++) {
      const lane = startLane()
      if (!lane) return
      lanes.push(lane)
    }
  }
  const missing = requests.filter(({ cell }) => !pieces.has(cell) && !pending.has(cell))
  if (missing.length) send(lanes[split], id, missing)
}

/** Samples the material and meshes one break in the workers, so the first real one runs compiled code. */
export function preparePieces(definition: WorkpieceDefinition) {
  for (const head of ['point', 'wedge', 'cylinder', 'flat'] as const) {
    const cut = contactFracture(definition, { head, point: [0, definition.dimensions.height / 2, 0], rotation: [0, 0, 0, 1] })
    if (head !== 'flat' || cut.representation !== 'rigid' || !cut.fracturePattern) continue
    const requests = cut.fracturePattern.map(requestsOf)
    requestPieces(definition.id as PieceId, requests.map(([top]) => top), 0)
    requestPieces(definition.id as PieceId, requests.flatMap(([, ...later]) => later), 1)
  }
}

/**
 * Shows the pieces of one broken object, with one batch for each material. They are meshed in the
 * background while the press squeezes the whole object. A piece that is needed sooner shows as its
 * bare cell.
 */
export function pieceBatch(definition: WorkpieceDefinition, materials: MeshStandardMaterial[], invalidate = () => {}) {
  if (definition.representation !== 'rigid' || !definition.fracturePattern) return
  const base = definition.size?.definition ?? definition
  if (base.representation !== 'rigid' || !base.fracturePattern) return
  const scale = definition.size?.factor ?? 1
  const id = definition.id as PieceId
  // Placement scales the cells, while the material is sampled at the original size.
  const cells = definition.fracturePattern.flatMap(flatten)
  const indices = new Map(cells.map((cell, i) => [cell, i]))
  const sources = base.fracturePattern.flatMap(requestsOf)
  const first = new Set(base.fracturePattern)
  // Larger pieces come loose sooner.
  const queues = [true, false].map(top => sources.flatMap(({ cell }, i) => first.has(cell) === top ? [i] : [])
    .sort((a, b) => cells[b].volume - cells[a].volume))
  const request = (split: 0 | 1) => requestPieces(id, queues[split].map(i => sources[i]), split)
  const group = new Group()
  const batches = materials.map((material, layer) => {
    // Each piece can need two instances, its bare cell and the detailed one.
    const batch = new BatchedMesh(2 * cells.length, ...(capacity[id] ?? capacity.masonry)[layer], material)
    batch.castShadow = batch.receiveShadow = true
    batch.frustumCulled = false
    batch.sortObjects = false
    // Measuring every piece would stall the frame that shows them.
    batch.perObjectFrustumCulled = false
    batch.boundingSphere = new Sphere()
    // Drawn empty, it would compile a shader of its own.
    batch.visible = false
    group.add(batch)
    return batch
  })
  const shapes: BufferGeometry[] = []
  const stalks: (StalkDirection | undefined)[] = []
  const slots: { batch: BatchedMesh; id: number }[][] = []
  const plain = new Set<number>()
  const matrix = new Matrix4()

  function slot(index: number) {
    const shown = slots[index]
    const source = sources[index]
    const late = working() && !pieces.has(source.cell)
    if (shown && (late || !plain.has(index))) return shown
    let piece = late ? plainPiece(source.cell, id) : meshedPiece(id, source)
    if (scale !== 1) {
      piece = piece.clone()
      piece.scale(scale, scale, scale)
      const rest = piece.attributes.restPosition.array
      for (let i = 0; i < rest.length; i++) rest[i] *= scale
    }
    shapes[index] = piece
    stalks[index] = undefined
    if (late) plain.add(index)
    else plain.delete(index)
    // The detailed piece takes the place of the bare cell.
    const visible = shown?.[0].batch.getVisibleAt(shown[0].id) ?? false
    if (visible) shown[0].batch.getMatrixAt(shown[0].id, matrix)
    // The detailed piece can lack a material, so deleting would leave a gap in the ids that the clean-up counts through.
    for (const { batch, id } of shown ?? []) batch.setVisibleAt(id, false)
    return slots[index] = batches.flatMap((batch, layer) => {
      const part = layerOf(piece, layer)
      if (!part) return []
      const { position } = part.attributes
      if (batch.unusedVertexCount < position.count || batch.unusedIndexCount < (part.index?.count ?? 0)) {
        batch.setGeometrySize(batch.geometry.attributes.position.count * 2, (batch.geometry.index?.count ?? 0) * 2)
      }
      const instance = batch.addInstance(batch.addGeometry(part))
      batch.setVisibleAt(instance, visible)
      if (visible) batch.setMatrixAt(instance, matrix)
      batch.visible = true
      return [{ batch, id: instance }]
    })
  }

  const transform = new Object3D()
  const turn = new Matrix4()
  const stretch = new Matrix4()
  let previous: readonly RigidFragment[] = []
  const sleeping = new WeakSet<RigidFragment>()
  redraws.add(invalidate)
  request(0)
  let complete = false
  /** Moves meshed pieces to the batch, a few per frame, so they are uploaded before they show. */
  function prepare() {
    // Copying these to the worker can wait for the next frame.
    if (!complete) request(1)
    complete = true
    const deadline = performance.now() + 2
    for (const queue of queues) {
      while (queue.length && pieces.has(sources[queue[0]].cell) && performance.now() < deadline) slot(queue.shift()!)
    }
  }
  // The stalk bends with the rest of its piece standing still, so only its vertices are replaced.
  function bend(index: number, direction: StalkDirection) {
    const stalk = slots[index].find(({ batch }) => batch === batches[1])
    if (!stalk || stalks[index] === direction) return
    stalks[index] = direction
    const part = layerOf(shapes[index], 1)!.clone()
    const { x, y, z } = cells[index].center
    bendStalk(part, definition.dimensions, direction, part.attributes.normal.clone())
    part.translate(-x, -y, -z).scale(fragmentHullScale, fragmentHullScale, fragmentHullScale)
    stalk.batch.setGeometryAt(stalk.batch.getGeometryIdAt(stalk.id), part)
  }
  // Moves a piece to where the squeezed fruit had it.
  function press({ center: { x, y, z } }: FragmentGeometry, share: number, { rotation, wide, tall, shift }: Squeeze) {
    turn.makeRotationFromQuaternion(new Quaternion().fromArray(rotation))
    matrix.makeTranslation(x, y, z).premultiply(stretch.copy(turn).transpose())
      .premultiply(stretch.makeScale(1 + (wide - 1) * share, 1 + (tall - 1) * share, 1 + (wide - 1) * share).setPosition(0, shift * share, 0))
      .premultiply(turn).premultiply(stretch.makeTranslation(-x, -y, -z))
    transform.matrix.multiply(matrix)
  }
  function update(fragments: readonly RigidFragment[], stalk?: StalkDirection, squeezed = 0, squeeze?: Squeeze) {
    const show = (fragment: RigidFragment, visible: boolean) => {
      for (const { batch, id } of slot(indices.get(fragment.geometry)!)) batch.setVisibleAt(id, visible)
    }
    if (previous !== fragments) {
      for (const old of previous) show(old, false)
      for (const fragment of fragments) show(fragment, true)
      previous = fragments
    }
    // Sleeping pieces are skipped below, but still need their rough faces.
    for (const index of plain) slot(index)
    if (stalk && id === 'apple') for (const { geometry } of fragments) bend(indices.get(geometry)!, stalk)
    for (const fragment of fragments) {
      const { body } = fragment
      if (body.isSleeping()) {
        if (sleeping.has(fragment)) continue
        sleeping.add(fragment)
      } else sleeping.delete(fragment)
      transform.position.copy(body.translation())
      transform.quaternion.copy(body.rotation())
      transform.updateMatrix()
      if (fragment.compression) transform.matrix.multiply(fragment.compression)
      if (squeezed && squeeze) press(fragment.geometry, squeezed, squeeze)
      for (const { batch, id } of slot(indices.get(fragment.geometry)!)) batch.setMatrixAt(id, transform.matrix)
    }
    prepare()
  }
  function dispose() {
    redraws.delete(invalidate)
    for (const batch of batches) batch.dispose()
  }
  return { group, update, prepare, dispose }
}
