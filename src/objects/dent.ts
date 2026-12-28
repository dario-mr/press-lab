import { pressHeads, type PressHead } from '../simulation/pressHeads'

type Triple = [number, number, number]

/** Where a tool has pushed the bodywork in. Everything is in the part's unscaled frame. */
export interface Dent {
  readonly head: PressHead
  /** The tip of the tool where it first touched, the way up from it, and one side of it. */
  readonly tip: Triple
  readonly up: Triple
  readonly side: Triple
  /** The heights along `up` that the dent started at and that it cannot pass. */
  readonly top: number
  readonly base: number
  readonly depth: number
}

/** How close a point is to a narrow tool: 1 right under it, falling to 0 away from it. */
export function nearness(dent: Dent, x: number, y: number, z: number, scale: number, width = 0.11) {
  if (dent.head === 'flat') return 1
  const { tip, up, side } = dent
  const [dx, dy, dz] = [x - tip[0], y - tip[1], z - tip[2]]
  const rise = dx * up[0] + dy * up[1] + dz * up[2]
  const across = dx * side[0] + dy * side[1] + dz * side[2]
  const away2 = Math.max(0, dx * dx + dy * dy + dz * dz - rise * rise - across * across)
  const distance = dent.head === 'wedge' ? Math.hypot(across, Math.max(0, Math.sqrt(away2) - pressHeads.wedge.halfLength / scale))
    : Math.max(0, Math.hypot(across, Math.sqrt(away2)) - (dent.head === 'cylinder' ? pressHeads.cylinder.radius / scale : 0))
  return Math.exp(-((distance / width) ** 2))
}
