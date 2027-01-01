import { advancePour, copyPour, poured, type Landing } from '../objects/lampPour'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { PressController } from './PressController'
import { bedTop } from './rig.mjs'
import { addMark, type Residue } from './trial'

/** Squares along each side of the bed. */
export const liquidCells = 160
export const liquidCell = bedTop / liquidCells
const cells = liquidCells, count = cells ** 2

/** A rectangular pool with its origin and dimensions in whole cells. */
export interface BedLiquid {
  readonly x: number
  readonly z: number
  readonly width: number
  readonly height: number
  /** The depth in each square, in metres. */
  readonly depths: Float32Array
  flowing: boolean
  /** Counts the changes, for the display. */
  revision: number
}

/** Where the liquid ends. Anything thinner leaves the steel bare. */
export const shore = 0.0022
/** How deep it stands before its edge moves on. */
const holds = 0.011
/** The violet of a lava lamp. */
export const lampViolet = 0x2f1290

export const copyLiquid = ({ liquid, floorLiquid, pours }: Residue, lampOf: (piece: number) => number) => ({
  liquid: liquid && { ...liquid, depths: liquid.depths.slice() },
  floorLiquid: floorLiquid?.map(pool => ({ ...pool, depths: pool.depths.slice() })),
  pours: pours.map(pour => ({ ...copyPour(pour), piece: lampOf(pour.piece) })),
})

/** Asked every frame, so it runs without a callback for each square. */
export function liquidShows({ depths }: BedLiquid) {
  for (let i = 0; i < depths.length; i++) if (depths[i] > shore) return true
  return false
}

function pool(x: number, z: number, width: number, height: number): BedLiquid {
  return { x, z, width, height, depths: new Float32Array(width * height), flowing: false, revision: 0 }
}

// Reserve a border for the next few ticks. Join overlapping patches before
// depositing so adjacent lamps share a single depth field, with no seams.
function floorPool(pools: BedLiquid[], left: number, top: number, right: number, bottom: number) {
  for (const p of pools) {
    if (left >= p.x && top >= p.z && right <= p.x + p.width && bottom <= p.z + p.height) return p
  }
  const block = 32
  left = Math.floor(left / block) * block
  top = Math.floor(top / block) * block
  right = Math.ceil(right / block) * block
  bottom = Math.ceil(bottom / block) * block
  const joined: BedLiquid[] = []
  for (let i = 0; i < pools.length;) {
    const p = pools[i]
    if (left >= p.x + p.width || top >= p.z + p.height || right <= p.x || bottom <= p.z) {
      i++
      continue
    }
    left = Math.min(left, p.x)
    top = Math.min(top, p.z)
    right = Math.max(right, p.x + p.width)
    bottom = Math.max(bottom, p.z + p.height)
    joined.push(p)
    pools.splice(i, 1)
    i = 0
  }
  const next = pool(left, top, right - left, bottom - top)
  for (const p of joined) for (let row = 0; row < p.height; row++) {
    next.depths.set(p.depths.subarray(row * p.width, (row + 1) * p.width), (row + p.z - top) * next.width + p.x - left)
  }
  next.flowing = true
  pools.push(next)
  return next
}

/** Adds a round dab. Whatever falls beyond the edge of the bed is lost. */
function wet({ depths, width, height, x: originX, z: originZ }: BedLiquid, x: number, z: number, radius: number, volume: number) {
  const reach = Math.max(1.3, radius / liquidCell)
  const column = x / liquidCell - originX - 0.5, row = z / liquidCell - originZ - 0.5
  const left = Math.ceil(column - reach), right = Math.floor(column + reach)
  const top = Math.ceil(row - reach), bottom = Math.floor(row + reach)
  const weight = (i: number, j: number) => Math.max(0, 1 - ((i - column) ** 2 + (j - row) ** 2) / reach ** 2)
  let sum = 0
  for (let j = top; j <= bottom; j++) for (let i = left; i <= right; i++) sum += weight(i, j)
  const depth = volume / liquidCell ** 2 / sum
  for (let j = Math.max(0, top); j <= Math.min(height - 1, bottom); j++) for (let i = Math.max(0, left); i <= Math.min(width - 1, right); i++) {
    depths[j * width + i] += depth * weight(i, j)
  }
}

// It catches on the ground steel more in some places than in others, so a puddle has bays and lobes.
const limits = Float32Array.from({ length: count }, (_, i) => {
  const x = i % cells * liquidCell, z = Math.floor(i / cells) * liquidCell
  const { sin } = Math
  const grip = sin(11 * x + 3.1 * sin(7 * z)) * sin(13 * z + 2.3 * sin(9 * x)) + 0.6 * sin(31 * x + 2 * sin(23 * z)) * sin(27 * z + 1.7 * sin(29 * x))
  return holds * (1 + 0.42 * grip)
})
// Repeat the bed texture in world coordinates so growing a pool never changes its grip.
function gripIndex(pool: BedLiquid, index: number) {
  const x = pool.x + index % pool.width, z = pool.z + Math.floor(index / pool.width)
  return ((z % cells + cells) % cells) * cells + (x % cells + cells) % cells
}
let change = new Float32Array(count)
const passes = 3

/** Levels the liquid. A dry square only takes some once its neighbour stands high enough to run over the edge. */
function level(liquid: BedLiquid, floor?: BedLiquid[]) {
  const { depths, width, height } = liquid
  const count = depths.length
  if (change.length < count) change = new Float32Array(count)
  let minX = width, maxX = -1, minZ = height, maxZ = -1
  for (let i = 0; i < count; i++) {
    if (!depths[i]) continue
    const x = i % width, z = (i - x) / width
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  let most = 0
  for (let pass = 0; pass < passes; pass++) {
    minX = Math.max(0, minX - 1)
    minZ = Math.max(0, minZ - 1)
    maxX = Math.min(width - 1, maxX + 1)
    maxZ = Math.min(height - 1, maxZ + 1)
    most = 0
    const run = (a: number, b: number) => {
      const from = depths[a] > depths[b] ? a : b, to = from === a ? b : a
      const drive = Math.min(depths[from] - depths[to], depths[from] - (depths[to] < shore ? limits[floor ? gripIndex(liquid, to) : to] : 0))
      if (drive <= 0) return
      const moved = 0.2 * drive
      change[from] -= moved
      change[to] += moved
      if (moved > most) most = moved
    }
    for (let z = minZ; z <= maxZ; z++) for (let x = minX, i = z * width + minX; x <= maxX; x++, i++) {
      const here = depths[i]
      if (x < maxX && here !== depths[i + 1]) run(i, i + 1)
      if (z < maxZ && here !== depths[i + width]) run(i, i + width)
    }
    for (let z = minZ; z <= maxZ; z++) for (let i = z * width + minX; i <= z * width + maxX; i++) {
      depths[i] += change[i]
      change[i] = 0
    }
  }
  if (floor) {
    // One cell per pass, plus space for the rounded edge in the shader.
    const pad = passes + 4
    if (minX < pad || minZ < pad || maxX + pad >= width || maxZ + pad >= height) {
      floorPool(floor, liquid.x + minX - pad, liquid.z + minZ - pad, liquid.x + maxX + pad + 1, liquid.z + maxZ + pad + 1)
    }
  } else {
    // Whatever reaches the rim runs over the edge.
    for (let i = 0; i < cells; i++) for (const k of [i, count - 1 - i, i * cells, i * cells + cells - 1]) depths[k] = 0
  }
  liquid.flowing = most > 1.8e-4
  liquid.revision++
}

/** Lets what burst out of a lamp fall and spread, on fixed ticks. */
export function runLiquid(residue: Residue, { gap, head }: Pick<PressController, 'gap' | 'head'>, pieces: ReadonlyMap<number, WorkpieceInstance>) {
  if (residue.pours.length) {
    const splat = (x: number, y: number, z: number, size: number) => ({ x, y, z, size, turn: 13 * x + 17 * z, color: lampViolet })
    const landing: Landing = {
      bed(x, z, radius, volume) {
        const liquid = residue.liquid ??= pool(-cells / 2, -cells / 2, cells, cells)
        wet(liquid, x, z, radius, volume)
        liquid.flowing = true
      },
      floor(x, z, radius, volume) {
        const i = x / liquidCell, j = z / liquidCell, pad = radius / liquidCell + 12
        const liquid = floorPool(residue.floorLiquid ??= [], i - pad, j - pad, i + pad, j + pad)
        wet(liquid, x, z, radius, volume)
        liquid.flowing = true
      },
      head: (x, rise, z, radius) => addMark(residue.marks, { ...splat(x, rise, z, radius), kind: 'juice', head }),
    }
    for (const pour of residue.pours) {
      advancePour(pour, pieces.get(pour.piece)?.fragments?.find(({ geometry }) => geometry.lamp?.kind === 'base'), gap, head, landing)
    }
    residue.pours = residue.pours.filter(pour => !poured(pour))
  }
  if (residue.liquid?.flowing) level(residue.liquid)
  const floor = residue.floorLiquid
  if (floor) for (const p of floor.slice()) if (p.flowing && floor.includes(p)) level(p, floor)
}
