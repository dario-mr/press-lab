import { isPaint, paintFold, paintHang, paintIndex, paintLead, paintUnit } from '../objects/paintTubes'
import { tubeMouth } from '../objects/toothpaste'
import { defaultCatalogueScale } from '../objects/workpieceDefinitions'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { PressController } from './PressController'
import { headRise } from './pressHeads'
import { bedTop, fixedStep, floorY } from './rig.mjs'
import type { Residue } from './trial'

/** Squares along each side of the bed. */
export const paintCells = 160
export const paintCell = bedTop / paintCells
/** A centimetre of the studio model at its catalogue size, which sets the scale of the ridges and streaks. */
export const paintGrain = paintUnit * defaultCatalogueScale
const cells = paintCells, count = cells ** 2
/** The middle of a column or a row. */
export const paintAt = (index: number) => (index + 0.5 - cells / 2) * paintCell

/** What a tube squeezes out in one tick. It lands in folds ahead of the mouth. */
interface Squeeze {
  channel: number
  /** A centimetre of the tube, in metres. */
  unit: number
  /** The mouth, and the level direction it points in. */
  x: number
  z: number
  wayX: number
  wayZ: number
  /** The shares of the filling that were out before and after it. */
  from: number
  to: number
}

/** Paint in the air below a raised tube. */
export interface FallingPaint extends Squeeze {
  /** Where it lets go of the mouth, and the bed or the floor below. */
  top: number
  ground: number
  /** Seconds since it let go. */
  age: number
}

/** Oil paint lying on the bed or falling onto it. Kept in a scene's residue, so it outlives the tubes. */
export interface BedPaint {
  /** The depth of blue, yellow and red in each square, in metres. */
  readonly amounts: Float32Array
  /** The lowest that the flat plate has pressed it since it last lifted. */
  pressedTo?: number
  /** Pigment depths on the flat plate. Replace on lift so snapshots can share them. */
  plate?: Float32Array
  pickedUp?: boolean
  flowing: boolean
  falling?: FallingPaint[]
  /** Counts the changes, for the display. */
  revision: number
}

const freshPaint = (): BedPaint => ({ amounts: new Float32Array(3 * count), flowing: false, revision: 0 })
export const copyPaint = (paint: BedPaint): BedPaint => ({
  ...paint, amounts: paint.amounts.slice(), falling: paint.falling?.map(drop => ({ ...drop })),
})

/** Paint thinner than this leaves the steel bare, which also rounds off the edge. */
export const paintFilm = 0.004
/** Asked every frame, so it runs without a callback for each square. */
export function paintShows({ amounts, plate, falling }: BedPaint) {
  if (plate || falling?.length) return true
  for (let i = 0; i < amounts.length; i += 3) if (amounts[i] + amounts[i + 1] + amounts[i + 2] > paintFilm) return true
  return false
}

/** Paint holds a slope that gets gentler with its depth, so a pile settles into a dome with a steep edge. */
const stiffness = 0.025
/** No pile that three of the largest tubes leave is as high as this. */
const highest = 0.25
/** What a tube squeezes out in all, in cubic centimetres at its normal size. */
export const paintFilling = 14.5
const bead = 0.42

/** Takes what a tube has just squeezed out. It lands at once from a mouth near the bed, and falls from a higher one. */
export function squeezePaint(residue: Residue, { definition, surface, physics }: WorkpieceInstance, from: number) {
  const to = surface?.paste ?? 0
  if (physics?.kind !== 'deformable' || to <= Math.max(from, paintLead)) return
  // The display's copy of the points is only as fresh as the last frame, which a replay would not repeat.
  const { at, way } = tubeMouth(physics.body.meshVertices(physics.mesh))
  // shortcut: paint squeezed out beside the bed is not kept, add floor stains if tubes are ever crushed there.
  if (at.y < 0) return
  const unit = paintUnit * (definition.size?.factor ?? 1)
  const flat = Math.hypot(way.x, way.z) || 1
  const paint = residue.paint ??= freshPaint()
  const squeeze = { channel: paintIndex(definition.id), unit, x: at.x, z: at.z, wayX: way.x / flat, wayZ: way.z / flat, from: Math.max(from, paintLead), to }
  const top = at.y - paintHang * unit
  if (top <= 0) return lay(paint, squeeze)
  const drop = { ...squeeze, top, ground: 0, age: 0 }
  const { x, z } = fallingAt({ ...drop, age: Infinity })
  if (Math.max(Math.abs(x), Math.abs(z)) > bedTop / 2) drop.ground = floorY
  ;(paint.falling ??= []).push(drop)
}

const gravity = 9.81
/** Paint falls as fast as anything else. */
export const fallSpeed = ({ age }: FallingPaint) => gravity * age
const fallen = ({ age, top, ground }: FallingPaint) => gravity * age ** 2 / 2 / (top - ground)

/** It drifts from the end of the hanging paint to the middle of the folds. */
export function fallingAt(drop: FallingPaint) {
  const { x, z, wayX, wayZ, unit, top, ground, to } = drop
  const share = Math.min(1, fallen(drop))
  const ahead = (1 + (paintFold(to).middle - 1) * share) * unit
  return { x: x + wayX * ahead, y: top + (ground - top) * share, z: z + wayZ * ahead }
}

function land(paint: BedPaint) {
  if (!paint.falling?.length) return
  paint.falling = paint.falling.filter(drop => {
    drop.age += fixedStep
    if (fallen(drop) < 1) return true
    if (!drop.ground) lay(paint, drop)
    return false
  })
}

function lay(paint: BedPaint, { channel, unit, x, z, wayX, wayZ, from, to }: Squeeze) {
  // About 26 cm of folds for a whole tube. Two stamps to a square leave no beads.
  const stamps = Math.ceil((to - from) * 26 * unit * 2 / paintCell)
  const depth = paintFilling * unit ** 3 * (to - from) / stamps / paintCell ** 2
  for (let i = 1; i <= stamps; i++) {
    const { ahead, aside } = paintFold(from + (to - from) * i / stamps)
    stamp(paint.amounts, channel, x + (wayX * ahead - wayZ * aside) * unit, z + (wayZ * ahead + wayX * aside) * unit, bead * unit, depth)
  }
  paint.flowing = true
  paint.revision++
}

const weights = new Float64Array(400)

/** Adds a round dab. Whatever falls beyond the edge of the bed is lost. */
function stamp(amounts: Float32Array, channel: number, x: number, z: number, radius: number, depth: number) {
  const reach = Math.max(1.2, radius / paintCell)
  const column = x / paintCell + cells / 2 - 0.5, row = z / paintCell + cells / 2 - 0.5
  const left = Math.ceil(column - reach), top = Math.ceil(row - reach)
  const right = Math.floor(column + reach), bottom = Math.floor(row + reach)
  let sum = 0, k = 0
  for (let j = top; j <= bottom; j++) for (let i = left; i <= right; i++) {
    sum += weights[k++] = Math.sqrt(Math.max(0, 1 - ((i - column) ** 2 + (j - row) ** 2) / reach ** 2))
  }
  k = 0
  for (let j = top; j <= bottom; j++) for (let i = left; i <= right; i++) {
    const added = depth * weights[k++] / sum
    if (i >= 0 && j >= 0 && i < cells && j < cells) amounts[3 * (j * cells + i) + channel] += added
  }
}

const totals = new Float32Array(count), over = new Float32Array(count), limits = new Float32Array(count)
const walls = new Uint8Array(count)
const passes = 6, leap = 6

/** Lands what was falling and pushes the paint out from under the tool and the tubes, on fixed ticks. Colours that meet run into each other. */
export function spreadPaint({ paint }: Residue, press: PressController, pieces: Iterable<WorkpieceInstance>) {
  if (!paint) return
  land(paint)
  const { amounts } = paint
  const { head } = press
  // The ridges rise by up to a half, so any sooner the plate would flatten them again.
  const lifted = paint.pressedTo !== undefined && press.gap > paint.pressedTo * 1.5
  // Paint can keep spreading after the plate is already in the air.
  if (lifted && !paint.pickedUp) {
    pickUp(paint, paint.pressedTo!)
    paint.pickedUp = true
    paint.revision++
  }
  if (lifted && !paint.flowing) {
    ripple(amounts, paint.pressedTo!)
    paint.pressedTo = undefined
    paint.revision++
  }
  // It does not spring back up if the plate lifts before it has all been pushed aside.
  const gap = paint.pressedTo ?? press.gap
  if (!paint.flowing && gap > highest) return
  let deepest = 0, minX = cells, maxX = -1, minZ = cells, maxZ = -1
  for (let i = 0, k = 0; i < count; i++, k += 3) {
    const total = totals[i] = amounts[k] + amounts[k + 1] + amounts[k + 2]
    if (!total) continue
    deepest = Math.max(deepest, total)
    const x = i % cells, z = (i - x) / cells
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  const touched = gap < deepest
  if (!touched && !paint.flowing) return
  if (!lifted && press.gap < deepest && head === 'flat') {
    paint.pressedTo = Math.min(gap, press.gap)
    paint.pickedUp = false
  }
  walls.fill(0)
  for (const { definition, physics, surface } of pieces) {
    if (isPaint(definition.id) && physics?.kind === 'deformable' && surface) stand(physics.body.meshVertices(physics.mesh), surface.indices)
  }

  const rise = headRise[head]
  let most = 0
  for (let pass = 0; pass < passes; pass++) {
    minX = Math.max(0, minX - 1)
    minZ = Math.max(0, minZ - 1)
    maxX = Math.min(cells - 1, maxX + 1)
    maxZ = Math.min(cells - 1, maxZ + 1)
    for (let z = minZ; z <= maxZ; z++) for (let x = minX; x <= maxX; x++) {
      const i = z * cells + x
      limits[i] = walls[i] ? 0 : Math.max(0.002, gap + (head === 'flat' ? 0 : rise(paintAt(x), paintAt(z))))
      over[i] = Math.max(0, totals[i] - limits[i])
    }
    most = 0
    for (let z = minZ; z <= maxZ; z++) for (let x = minX; x <= maxX; x++) {
      const i = z * cells + x
      if (x < maxX) most = Math.max(most, run(amounts, i, i + 1))
      if (z < maxZ) {
        most = Math.max(most, run(amounts, i, i + cells))
        // The corners keep a round pile round.
        if (x < maxX) run(amounts, i, i + cells + 1, Math.SQRT2)
        if (x > minX) run(amounts, i, i + cells - 1, Math.SQRT2)
      }
      // Pressure carries through paint that is already squeezed, much further than one square a pass.
      if (!over[i]) continue
      if (x + leap <= maxX && over[i + leap]) run(amounts, i, i + leap)
      if (z + leap <= maxZ && over[i + leap * cells]) run(amounts, i, i + leap * cells)
    }
  }
  // Whatever reaches the rim runs over the edge.
  for (let i = 0; i < cells; i++) {
    for (const k of [i, count - 1 - i, i * cells, i * cells + cells - 1]) amounts.fill(0, 3 * k, 3 * k + 3)
  }
  paint.flowing = most > 2e-5
  if (most) paint.revision++
}

function run(amounts: Float32Array, a: number, b: number, distance = 1) {
  const pushed = over[a] - over[b]
  if (pushed) return move(amounts, pushed > 0 ? a : b, pushed > 0 ? b : a, 0.12 / distance * Math.abs(pushed))
  if (totals[a] === totals[b]) return 0
  const high = totals[a] > totals[b] ? a : b, low = high === a ? b : a
  const steep = totals[high] - totals[low] - stiffness * paintCell * distance / totals[high]
  // It does not slide in under a tool that has pushed it out.
  return steep > 0 ? move(amounts, high, low, Math.min(0.1 / distance * steep, limits[low] - totals[low])) : 0
}

function move(amounts: Float32Array, from: number, to: number, wanted: number) {
  const moved = Math.min(totals[from], wanted)
  if (walls[to] || !(moved > 0)) return 0
  const share = moved / totals[from]
  for (let c = 0; c < 3; c++) {
    const part = amounts[3 * from + c] * share
    amounts[3 * from + c] -= part
    amounts[3 * to + c] += part
  }
  totals[from] -= moved
  totals[to] += moved
  return moved
}

/** Marks the squares that a tube stands over, so the paint goes round it. */
function stand(points: ArrayLike<number>, faces: ArrayLike<number>) {
  const at = (value: number) => value / paintCell + cells / 2 - 0.5
  for (let f = 0; f < faces.length; f += 3) {
    const a = 3 * faces[f], b = 3 * faces[f + 1], c = 3 * faces[f + 2]
    if (Math.min(points[a + 1], points[b + 1], points[c + 1]) > 0.03) continue
    const ax = at(points[a]), az = at(points[a + 2]), bx = at(points[b]), bz = at(points[b + 2]), cx = at(points[c]), cz = at(points[c + 2])
    const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax)
    if (Math.abs(area) < 1e-6) continue
    const left = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), right = Math.min(cells - 1, Math.floor(Math.max(ax, bx, cx)))
    const top = Math.max(0, Math.ceil(Math.min(az, bz, cz))), bottom = Math.min(cells - 1, Math.floor(Math.max(az, bz, cz)))
    for (let z = top; z <= bottom; z++) for (let x = left; x <= right; x++) {
      const u = ((bx - x) * (cz - z) - (bz - z) * (cx - x)) / area, v = ((cx - x) * (az - z) - (cz - z) * (ax - x)) / area
      if (u >= 0 && v >= 0 && u + v <= 1) walls[z * cells + x] = 1
    }
  }
}

const smooth = (t: number) => {
  t = Math.min(1, Math.max(0, t))
  return t * t * (3 - 2 * t)
}

function adhesion(x: number, z: number) {
  return smooth(0.5 + 0.9 * Math.sin(1.4 * x + 1.1 * z) * Math.sin(1.2 * z - 0.8 * x + 2))
}

/** Split the wet film at separation. A coated spot can only hold a thin layer. */
function pickUp(paint: BedPaint, gap: number) {
  const { amounts } = paint
  let plate: Float32Array | undefined
  for (let i = 0, k = 0; i < count; i++, k += 3) {
    const depth = amounts[k] + amounts[k + 1] + amounts[k + 2]
    if (depth < gap || depth <= paintFilm) continue
    const grip = adhesion(paintAt(i % cells) / paintGrain, paintAt(Math.floor(i / cells)) / paintGrain)
    if (!grip) continue
    plate ??= paint.plate?.slice() ?? new Float32Array(amounts.length)
    // A new wet patch takes back some of the previous colour at contact.
    const giveBack = 0.2
    const room = 0.002 - (1 - giveBack) * (plate[k] + plate[k + 1] + plate[k + 2])
    const share = grip * Math.max(0, Math.min(0.06, room / depth))
    for (let c = k; c < k + 3; c++) {
      const transfer = amounts[c] * share - plate[c] * giveBack
      amounts[c] -= transfer
      plate[c] += transfer
    }
  }
  if (plate) paint.plate = plate
}

/** Paint clings to a lifting plate, which draws up soft ridges that branch and fade. */
function ripple(amounts: Float32Array, gap: number) {
  const { sin } = Math
  const hash = (i: number, j: number) => {
    const value = sin(i * 127.1 + j * 311.7) * 43758.5453
    return value - Math.floor(value)
  }
  const before = [0, 0, 0], after = [0, 0, 0]
  const factors = new Map<number, number>()
  for (let i = 0; i < count; i++) {
    const total = amounts[3 * i] + amounts[3 * i + 1] + amounts[3 * i + 2]
    const full = smooth((total / gap - 0.6) / 0.35)
    if (!full) continue
    const x = paintAt(i % cells) / paintGrain, z = paintAt(Math.floor(i / cells)) / paintGrain
    const u = (x + 0.3 * sin(1.9 * z) + 0.1 * sin(4.7 * z + x)) / 1.35, v = (z + 0.3 * sin(1.7 * x + 1) + 0.1 * sin(4.3 * x - z)) / 1.35
    let first = 9, second = 9
    for (let j = Math.floor(v) - 1; j <= Math.floor(v) + 1; j++) for (let k = Math.floor(u) - 1; k <= Math.floor(u) + 1; k++) {
      const away = Math.hypot(k + hash(k, j) - u, j + hash(j + 37, k) - v)
      if (away < first) [first, second] = [away, first]
      else if (away < second) second = away
    }
    const drawn = adhesion(x, z)
    const factor = 1 + full * (0.5 * Math.exp(-(((second - first) * 1.35 / 0.42) ** 2)) * drawn - 0.16)
    factors.set(i, factor)
    for (let c = 0; c < 3; c++) {
      before[c] += amounts[3 * i + c]
      after[c] += amounts[3 * i + c] * factor
    }
  }
  // Raising a ridge redistributes each pigment without changing its total.
  for (const [i, factor] of factors) for (let c = 0; c < 3; c++) {
    if (after[c]) amounts[3 * i + c] *= factor * before[c] / after[c]
  }
}
