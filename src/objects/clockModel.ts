import { MathUtils, Vector3 } from 'three'
import model from '../assets/models/alarm-clock.json'
import type { Dent } from './dent'

export interface ClockPart {
  /** Its mesh in the model. */
  readonly piece: number
  /** For the case: how many layers have come off it. First the bells, then the glass, the front and back, and the movement. */
  readonly shed?: number
}

const { drum, bezel, opening, handle, loose } = model
const [width, height, depth] = model.size
export const alarmClockSize = Object.freeze({ width, height, depth })

/** The sheet metal, in the order of the model's meshes. The bells and the movement follow, then the splinters of the glass. */
const { index } = model
export const { case: caseSkin, bezel: bezelSkin, glass: glassSkin, lid: lidSkin, dial: dialSkin, handle: handleSkin } = index
const bells = [index['bell left'], index['bell right']]
const feet = [index['foot left'], index['foot right']]
export const hands = [index['hour hand'], index['minute hand'], index['second hand']]
const pillars = [index['pillar 0'], index['pillar 1'], index['pillar 2'], index['pillar 3']]
export const firstRigid = index['bell left']
export const firstSplinter = Object.keys(index).length
export const backPlate = index['back plate']
const isBell = (piece: number) => bells.includes(piece)

/** How many layers are off once this part is loose. */
function layerOf(piece: number) {
  if (piece >= firstSplinter || piece === glassSkin) return 2
  if (piece === handleSkin || isBell(piece) || piece === index.hammer) return 1
  if (piece < firstRigid || feet.includes(piece) || hands.includes(piece) || piece === backPlate) return 3
  return 4
}

function kindOf(piece: number) {
  if (piece >= firstSplinter) return 'splinter'
  if (piece < firstRigid) return 'sheet'
  return isBell(piece) ? 'bell' : 'fitting'
}

/** Shared consumers use the part's role without knowing the mesh order. */
export const clockParts = model.weights.map((_, piece) => {
  const layer = layerOf(piece)
  const kind = kindOf(piece)
  const exterior = layer < 4 && piece !== backPlate && kind !== 'splinter'
  return { kind, layer, exterior, bends: kind !== 'splinter' } as const
})

const middle = new Vector3().fromArray(model.middle)
export const [, ty, tz] = model.top
export const [, fy, fz] = model.front

/** The clock leans back, so its case has directions of its own. */
export const toClock = (p: Vector3) => {
  const [y, z] = [p.y - middle.y, p.z - middle.z]
  return p.set(p.x - middle.x, y * ty + z * tz, y * fy + z * fz)
}
export const fromClock = (p: Vector3) => p.set(p.x + middle.x, p.y * ty + p.z * fy + middle.y, p.y * tz + p.z * fz + middle.z)

type Hull = readonly Vector3[]

/** Slices of the round case, or its wall alone. A flat side lies at the bottom. */
function slices(rows: readonly (readonly number[])[], inner = 0, sides = 16): Hull[] {
  const at = (radius: number, turn: number, z: number) => {
    const angle = turn * 2 * Math.PI / sides - Math.PI / 2
    return fromClock(new Vector3(radius * Math.cos(angle), radius * Math.sin(angle), z))
  }
  const round = 1 / Math.cos(Math.PI / sides)
  const ends = [rows[0], rows.at(-1)!]
  return Array.from({ length: sides }, (_, i) => {
    const corners = [i - 0.5, i + 0.5].flatMap(turn => rows.map(([radius, z]) => at(radius * round, turn, z)))
    const inside = inner ? [i - 0.5, i + 0.5].flatMap(turn => ends.map(([, z]) => at(inner, turn, z))) : ends.map(([, z]) => at(0, 0, z))
    return [...corners, ...inside]
  })
}

const disc = (radius: number, from: number, to: number, supports: number[][] = []): Hull => {
  const points = slices([[radius, from], [radius, to]]).flatMap(points => points.slice(0, 2))
  for (const point of supports) points.push(new Vector3().fromArray(point))
  return points
}

// The dial sits inside the wall. Allow for the flat chords of the inner surface.
const inner = 0.96 * drum[0][0]
const discRadius = 0.92 * drum[0][0]
const closed = slices([bezel[0], bezel[1], drum[2], drum[3]].map(([r, z], i) => [r, i ? z : z - 0.004]))
const open = slices(drum, inner)
// A convex hull spanning the entire depth bridges a local dent. Use short bands for
// narrow tools, with a separate band for the rolled rear rim.
const bands = [0, 0.25, 0.5, 0.75, 1].map(t => [drum[0][0], MathUtils.lerp(drum[0][1], drum[1][1], t)])
const dentedWall = bands.flatMap((row, i) => {
  const next = bands[i + 1]
  return slices(next ? [row, next] : [row, ...drum.slice(2)], inner, 24)
})

export const handleHull = handle.line.flatMap(([x, y], i) => (i % 2 ? [] : [-1, 1]).flatMap(side => [-1, 1].map(end =>
  fromClock(new Vector3(side * x, y + (y > handle.foot ? 1 : -1) * handle.radius * 0.7, handle.y + end * handle.radius)))))

const centers = loose.map(({ center }) => new Vector3().fromArray(center))
export const rigidHulls = loose.map(({ vertices }, piece) =>
  Array.from({ length: vertices.length / 3 }, (_, i) => new Vector3().fromArray(vertices, 3 * i).add(centers[piece])))
/** Around their own middle. */
const looseHulls = rigidHulls.map((points, i): Hull => {
  const local = points.map(p => p.clone().sub(centers[i]))
  const piece = i + firstRigid
  // On a bowed plate the middle can stick out much farther than either end.
  if (piece === index['front plate'] || piece === backPlate) {
    local.push(...local.map(p => p.clone().multiplyScalar(0.5)), new Vector3())
  }
  if (pillars.includes(piece)) {
    // Sample all twelve edges of the exported box. A bent end cap can reach past its corners.
    for (let i = 0; i < 8; i++) {
      for (const edge of [1, 2, 4]) if (!(i & edge)) local.push(local[i].clone().lerp(local[i + edge], 0.5))
    }
  }
  return local
})
/** Where a rigid part was in the whole clock. */
export const centerOf = (piece: number) => centers[piece - firstRigid]

const bell = new Vector3().fromArray(model.bell)
const [right, forward] = [new Vector3(1, 0, 0), new Vector3(0, fy, fz)]
/** The bells and the springs are round. The rest of the movement is thin: this is its thinnest direction. */
export const isRound = (piece: number) => isBell(piece) || piece === index.mainspring || piece === index['alarm spring']
const leftBell = bell.clone().setX(-bell.x)
export function axisOf(piece: number) {
  if (piece === index['bell left']) return leftBell
  if (piece === index['bell right']) return bell
  return pillars.includes(piece) ? right : forward
}

// These outlines never change. A dent always starts from the original hulls.
const [flangeRadius, flangeDepth] = model.flange
// The flange seats against the dial. Leave room for both to come free without locking together.
const flangeClearance = 0.012
const rim = [bezel[0], [bezel[0][0], drum[0][1] + 0.001], [flangeRadius, flangeDepth + flangeClearance]]
const sheets = new Map<number, Hull[]>([
  [bezelSkin, slices(rim, opening, 12)],
  [lidSkin, [disc(discRadius, drum[3][1] - 0.001, model.lid[2], model.lidSupports)]],
  [dialSkin, [disc(discRadius - 0.004, model.dial[1], model.dial[2])]],
  [handleSkin, [handleHull]],
])

/** The hulls that bend, and the parts that still move with them. */
export function hullsOf({ piece, shed }: ClockPart, dents: readonly Dent[]): { bending: readonly Hull[]; carried: readonly number[] } {
  if (shed === 0) return { bending: [...closed, handleHull], carried: [...bells, ...feet] }
  if (shed !== undefined && shed < 3) return { bending: closed, carried: feet }
  if (shed !== undefined) return { bending: dents.some(d => d.head !== 'flat') ? dentedWall : open, carried: [] }
  if (piece >= firstRigid) return { bending: [looseHulls[piece - firstRigid]], carried: [] }
  return { bending: sheets.get(piece) ?? [], carried: [] }
}
