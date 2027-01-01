import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { paintAt, paintCell, paintCells, paintFilm, type BedPaint } from './bedPaint'
import type { Mark } from './trial'

/** Horizontal distance from the original bottle centre, in centimetres. */
export function shardDistance(bottles: WorkpieceInstance[]) {
  let farthest = 0
  for (const bottle of bottles) {
    const origin = bottle.lastPlacement.position
    for (const shard of bottle.fragments ?? []) {
      const { x, z } = shard.body.worldCom()
      farthest = Math.max(farthest, (x - origin.x) ** 2 + (z - origin.z) ** 2)
    }
  }
  return Math.floor(Math.sqrt(farthest) * 100)
}

/** Bed area in cm² with both blue and yellow present, and little red. */
export function greenArea({ amounts }: BedPaint) {
  let green = 0
  for (let i = 0; i < amounts.length; i += 3) {
    const blue = amounts[i], yellow = amounts[i + 1], red = amounts[i + 2]
    const depth = blue + yellow + red
    if (depth > paintFilm && blue >= depth / 4 && yellow >= depth / 4 && red < depth / 10) green++
  }
  return Math.floor(green * (100 * paintCell) ** 2)
}

/** Count each patch of steel once. Only physics contact prints are repeatable
 * across frame rates. Airborne juice particles are cosmetic. */
export function fruitCoverage() {
  const covered = new Uint8Array(paintCells ** 2)
  const seen = new WeakSet<Mark>()
  let count = 0
  return (marks: Mark[]) => {
    for (const mark of marks) {
      if (mark.head || (mark.kind !== 'pulp' && mark.kind !== 'juice') || seen.has(mark)) continue
      seen.add(mark)
      const wet = mark.kind === 'juice'
      const a = mark.size * (wet ? 2.2 : mark.stretch ?? 1)
      const b = mark.size * (wet ? 1.45 : 0.85)
      const cos = Math.cos(mark.turn), sin = Math.sin(mark.turn)
      const radius = Math.max(a, b)
      const start = (p: number) => Math.max(0, Math.floor((p - radius) / paintCell + paintCells / 2))
      for (let row = start(mark.z); row < paintCells && paintAt(row) <= mark.z + radius; row++) {
        const z = paintAt(row) - mark.z
        for (let col = start(mark.x); col < paintCells && paintAt(col) <= mark.x + radius; col++) {
          const index = row * paintCells + col
          if (covered[index]) continue
          const x = paintAt(col) - mark.x
          if (((cos * x - sin * z) / a) ** 2 + ((sin * x + cos * z) / b) ** 2 <= 1) {
            covered[index] = 1
            count++
          }
        }
      }
    }
    return Math.floor(100 * count / covered.length)
  }
}
