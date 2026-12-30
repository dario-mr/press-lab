import type { World } from '@dimforge/rapier3d-compat'
import type { Vector3 } from 'three'
import type { PressHead } from '../simulation/pressHeads'
import type { FragmentGeometry } from './cuboidFracture'
import type { RigidFragment } from './fracturePhysics'
import type { LampPour } from './lampPour'

/** A broken object, seen from one of its pieces that can split again. */
export interface BrokenPiece {
  readonly piece: RigidFragment
  /** Everything the object is in now, this piece included. */
  readonly pieces: readonly RigidFragment[]
  /** The pieces of the first break, at the object's size. */
  readonly pattern: readonly FragmentGeometry[]
  readonly scale: number
}

/**
 * How an object's pieces break again, where its material alone doesn't say. Each policy lives in its
 * object's own module. An object that only needs numbers has none: they go in its material.
 */
export interface FracturePolicy {
  /** Liquid that bursts out when the whole object first breaks. */
  spill?(pieces: readonly RigidFragment[], scale: number): Omit<LampPour, 'piece'>
  /** Bends a piece that yields before it breaks. Runs on every tick for the pieces that can carry a load, even without one. */
  give?(broken: BrokenPiece & { readonly head?: PressHead; readonly tip?: Vector3 }, force: number): void
  /**
   * The force that splits a piece at the object's normal size, or undefined while it cannot split.
   * `head` is the press head touching it, if any, with its `tip` in the world, and `force` is the material's `secondaryForce`.
   */
  splitForce?(broken: BrokenPiece & { readonly head?: PressHead; readonly tip?: Vector3 }, force: number | undefined): number | undefined
  /** Runs once the piece has split into `parts`, with `pieces` from before. Returns another piece that breaks along with it. */
  afterSplit?(world: World, broken: BrokenPiece, parts: readonly RigidFragment[]): RigidFragment | undefined
  /** Whether a narrow tool, with its tip here in the world, breaks a piece it went past without touching. */
  collapsesAround?(piece: RigidFragment, tip: Vector3): boolean
}
