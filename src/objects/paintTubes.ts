import { Quaternion, Vector3 } from 'three'
import { shoulder, sleeveHalfWidth, squeezableTube } from './toothpaste'
import type { WorkpieceId } from './workpieceDefinitions'

// Centimetres in the Blender generator, enlarged to fill the press bed.
export const paintUnit = 0.09
const radius = 1.4, length = 9.6
const crimp = -10.17, lipEnd = 1.708
const middle = (crimp + lipEnd) / 2
const up = new Vector3(0, 1, 0)

/** From right to left. The one model holds their labels in this order. */
const paintIds: readonly WorkpieceId[] = ['paint', 'yellowpaint', 'redpaint']
export const paintIndex = (id: WorkpieceId) => paintIds.indexOf(id)
export const isPaint = (id: WorkpieceId) => paintIndex(id) >= 0

/** Linear colours, as deep as the inks in the model because the workshop lamps wash them out. */
export const pigments = [[0.004, 0.085, 0.38], [0.9, 0.4, 0.001], [0.5, 0.006, 0.012]] as const

// The round shoulder lies on a flat sleeve, so it leans back and points the mouth up a little.
export const paintTube = squeezableTube(1.25 / (lipEnd - crimp), (i, angle) => {
  const spout = i > shoulder
  const x = i >= shoulder ? 0 : crimp * (1 - i / shoulder)
  const t = Math.max(0, 1 + x / length)
  // The folded end is thicker than in the model. Any thinner, and it bends for good as the tube lands.
  const half = spout ? 0.6 : Math.max(0.12, radius * (0.03 + 0.97 * (1 - (1 - t) ** 1.5)))
  const lean = Math.PI / 36 * t * t
  const along = !spout ? 0 : i === shoulder + 1 ? 0.7 : 1.783
  const y = (spout ? radius : half) - half * Math.cos(angle)
  const z = (i < shoulder ? sleeveHalfWidth(half, radius) : half) * Math.sin(angle)
  const { sin, cos } = Math
  return [
    (x + along * cos(lean) - y * sin(lean) - middle) * paintUnit,
    (y * cos(lean) + along * sin(lean) - 1.395) * paintUnit,
    z * paintUnit,
  ]
})

function extent(vertices: readonly number[]) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  vertices.forEach((value, i) => {
    min[i % 3] = Math.min(min[i % 3], value)
    max[i % 3] = Math.max(max[i % 3], value)
  })
  return { middle: min.map((value, i) => (value + max[i]) / 2), size: { width: max[0] - min[0], height: max[1] - min[1], depth: max[2] - min[2] } }
}

export const paintTubeSize = Object.freeze(extent(paintTube.surface().vertices).size)

// They fan out with their mouths towards one spot in front, so that the paints meet there.
const tilt = 27 * Math.PI / 180, reach = 6.3, spread = 0.9
const places = paintIds.map((id, i) => {
  const orientation = new Quaternion().setFromAxisAngle(up, (i - 1) * tilt - Math.PI / 2)
  const position = new Vector3(middle - reach, 0, (i - 1) * spread).multiplyScalar(paintUnit).applyQuaternion(orientation)
  return { id, position, orientation }
})

function joined(tubes: typeof places) {
  const vertices: number[] = [], faces: number[] = []
  const point = new Vector3()
  for (const { position, orientation } of tubes) {
    const tube = paintTube.surface()
    const start = vertices.length / 3
    for (let i = 0; i < tube.vertices.length; i += 3) {
      vertices.push(...point.fromArray(tube.vertices, i).applyQuaternion(orientation).add(position).toArray())
    }
    faces.push(...tube.faces.map(index => index + start))
  }
  return { vertices, faces }
}

const { middle: centre, size } = extent(joined(places).vertices)
export const paintFanSize = Object.freeze(size)
/** Each tube's pose about the middle of the set, at its normal size. */
export const paintFan = places.map(place => ({ ...place, position: place.position.clone().sub(new Vector3(centre[0], 0, centre[2])) }))
/** The three shells as one, for the ghost and the thumbnail. */
export const fanSurface = () => joined(paintFan)

/** How far ahead of the mouth the paint reaches the bed. */
export const paintDrop = 1.1
/** How far below the mouth the bed can be for the hanging paint to reach it. From any higher, the paint falls the rest. */
export const paintHang = 1.7
/** The share of the filling that it takes to get there. */
export const paintLead = 0.05
/** Centimetres ahead of and beside the mouth where the paint lands, folding from side to side as more pushes it on. */
export function paintFold(amount: number) {
  const t = Math.max(0, amount - paintLead) / 0.57
  const folds = 2.5
  const turn = 2 * Math.PI * folds * t + 0.7 * (Math.sin(5 * t + folds) - Math.sin(folds))
  const swing = 0.8 * Math.min(1, 5 * t) * (1 + 0.25 * Math.sin(7 * t + 1))
  const middle = paintDrop + 3 * t
  return { middle, ahead: middle + 0.12 * Math.sin(2 * turn), aside: swing * Math.sin(turn) }
}
