import { Compound, JointData, type RevoluteImpulseJoint, type World } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import model from '../assets/models/laptop.json'
import { CollisionHull } from './CollisionHull'
import type { Collider } from './colliders'
import { flatten, type FragmentGeometry } from './cuboidFracture'
import type { RigidFragment } from './fracturePhysics'
import type { FracturePolicy } from './fracturePolicy'

interface Cell {
  center: number[]
  vertices?: number[]
  volume: number
  laptop: string
  parts?: Omit<Cell, 'laptop'>[]
  children?: Cell[]
}

const [width, height, depth] = model.size
export const laptopSize = Object.freeze({ width, height, depth })

function piece({ center, vertices = [], volume, laptop, parts, children }: Cell): FragmentGeometry {
  return {
    center: new Vector3().fromArray(center), vertices, volume, laptop: laptop as FragmentGeometry['laptop'],
    parts: parts?.map(part => piece({ ...part, laptop: 'part' })), children: children?.map(piece), indices: [], exteriorIndexCount: 0,
  }
}

/** Where a flat plate stops: just clear of the crushed case, so its parts can squeeze out from under it. */
export const laptopFlatGap = 0.047

/** How each kind of part leaves as its half bursts: speed per distance from the middle, rise and turn rate. */
export const laptopBurst = {
  case: [2.9, 0.35, 1.8], key: [2.8, 1.3, 14], part: [0.9, 0, 0.6], screen: [1.5, 0.5, 4], deck: [0, 0, 0],
} as const

/**
 * The keyboard half and the display. The first load on the display cracks its glass and cuts the
 * picture; the next tears its shell apart. Blender numbers the GLB nodes in the order of `laptopPieces`.
 */
export const laptopPattern = model.cells.map(piece)
export const laptopPieces = laptopPattern.flatMap(flatten)

export const laptopCollider: Collider = size => {
  const scale = size.width / width
  return new Compound(
    laptopPattern.map(({ vertices }) => new CollisionHull(Float32Array.from(vertices, value => value * scale))),
    laptopPattern.map(({ center }) => new Vector3().copy(center).multiplyScalar(scale)),
    laptopPattern.map(() => new Quaternion()),
  )
}

/** Both bodies retain the original coordinate axes. Their vertices already include the inclination of the open lid. */
export function hingeLid(world: World, deck: RigidFragment, lid: RigidFragment) {
  lid.collider.setFriction(0.06)
  deck.collider.setFriction(0.85)
  const pivot = new Vector3().copy(deck.geometry.center)
  pivot.z += Math.min(...deck.geometry.vertices.filter((_, i) => i % 3 === 2))
  const hinge = world.createImpulseJoint(JointData.revolute(
    pivot.clone().sub(deck.geometry.center), pivot.clone().sub(lid.geometry.center), { x: 1, y: 0, z: 0 },
  ), deck.body, lid.body, true) as RevoluteImpulseJoint
  hinge.setContactsEnabled(false)
  hinge.setLimits(-0.55, 0.08)
  hinge.configureMotorVelocity(0, 3)
}

export const laptopFracture: FracturePolicy = {
  splitForce({ piece: { geometry, body }, pieces, pattern: [deck, lid], head }, force) {
    const punched = head !== undefined && head !== 'flat'
    if (geometry === deck) {
      if (!punched && pieces.some(({ geometry }) => geometry === lid || geometry === lid.children![0])) return
      return punched ? 600 : 200
    }
    if (geometry.laptop === 'screen') {
      // The hinge takes up travel unless a punch has already broken the deck. Its glass
      // cracks on the way, and the shell tears at the end stop.
      const base = pieces.find(part => part.geometry === deck)
      const travel = geometry === lid ? 0.24 : 0.51
      if (base && new Quaternion().copy(base.body.rotation()).angleTo(new Quaternion().copy(body.rotation())) < travel) return
      return 210
    }
    // A plate flattens the torn case. Only a narrow tool tears it further.
    return punched ? force : undefined
  },
  afterSplit(world, { piece, pieces, pattern }, parts) {
    const [deck, lid] = pattern.map(cell => pieces.find(part => part.geometry === cell))
    // Tearing the board out from under the display cracks it and cuts its power.
    if (piece === deck) return lid
    if (piece === lid && deck) hingeLid(world, deck, parts[0])
  },
}
