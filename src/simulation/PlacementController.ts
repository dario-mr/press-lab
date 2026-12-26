import { Quaternion, Vector3, type Box3 } from 'three'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { defaultCatalogueScale, findWorkpiece, scaledWorkpiece, workpieceScaleLimits, type WorkpieceId, type WorkpiecePose } from '../objects/workpieceDefinitions'
import { findPlacement } from './placement'
import {
  createPlacementDraft, createResizeDraft, keepDraftBottom, lowerOntoSupport, placedBounds, supportedBottom,
  translatedPose, validatePlacement, placementIssue, type PlacementDraft, type PlacementIssue,
} from './placementDraft'
import type { PressController } from './PressController'
import { floorY, plateHalfDepth, plateHalfWidth } from './rig.mjs'

/** What placement reads from the simulation. */
interface Bench {
  readonly canSpawn: boolean
  readonly workpieces: ReadonlyMap<number, WorkpieceInstance>
  readonly press: PressController
  readonly bed: readonly Box3[]
}

/**
 * Finds and checks where objects can go. At most one draft is open, and it holds the simulation still
 * until it is applied or cancelled. The simulation adds new objects and records every edit.
 */
export class PlacementController {
  private open?: PlacementDraft

  constructor(private readonly bench: Bench, private readonly onOpen: () => void) {}

  get draft() { return this.open }

  close() {
    this.open = undefined
  }

  private start(draft: PlacementDraft) {
    this.open = draft
    this.onOpen()
    return draft
  }

  beginCatalogue(id: WorkpieceId) {
    if (!this.bench.canSpawn) return
    const definition = findWorkpiece(id)
    if (!definition) return
    const model = scaledWorkpiece(definition, definition.catalogueScale ?? defaultCatalogueScale)
    return this.start(createPlacementDraft(model, model.defaultPose))
  }

  begin(
    target: number | WorkpieceId, at?: { x: number; z: number }, orientation?: WorkpiecePose['orientation'],
  ): PlacementDraft | undefined {
    const { canSpawn, workpieces, press, bed } = this.bench
    if (!canSpawn) return
    const source = typeof target === 'number' ? workpieces.get(target) : undefined
    const definition = typeof target === 'number' ? source?.definition : findWorkpiece(target)
    if (!definition || (source && source.lifecycle !== 'active')) return
    const pose = source?.pose ?? (at ? {
      position: { x: at.x, y: definition.defaultPose.position.y, z: at.z },
      orientation: definition.defaultPose.orientation,
    } : findPlacement(definition, workpieces, press.gap, bed) ?? definition.defaultPose)
    const draft = createPlacementDraft(definition, { position: pose.position, orientation: orientation ?? pose.orientation }, source)
    return this.start(at || orientation ? { ...draft, initialPose: this.align(draft, draft.initialPose) } : draft)
  }

  beginResize(id: number) {
    const { canSpawn, workpieces, bed } = this.bench
    if (!canSpawn) return
    const source = workpieces.get(id)
    const pose = source?.pose
    if (!source?.canResize || !pose) return
    return this.start(createResizeDraft(source, pose, workpieces.values(), bed))
  }

  beginGroupMove(anchor: number, ids: readonly number[]) {
    if (!this.bench.canSpawn || !ids.includes(anchor)) return
    const drafts: PlacementDraft[] = []
    for (const id of ids) {
      const piece = this.bench.workpieces.get(id)
      const pose = piece?.pose
      if (!piece || !pose) return
      drafts.push(createPlacementDraft(piece.definition, pose, piece))
    }
    const first = drafts.find(item => item.source!.id === anchor)!
    return this.start({ ...first, companions: drafts.filter(item => item !== first) })
  }

  /** Opens a draft for a copy of an object, with the nearest pose beside it that fits. */
  beginCopy(source: WorkpieceInstance) {
    const { canSpawn, workpieces, bed } = this.bench
    const pose = source.authoredPose
    if (!canSpawn || !pose || workpieces.get(source.id) !== source) return
    const draft = this.start(createPlacementDraft(source.definition, pose))
    const { width, depth } = source.definition.dimensions
    // Try nearby positions around the source, preferring the closest supported pose.
    const spacing = Math.max(width, depth) / 4
    for (let ring = 1; ring <= 8; ring++) {
      for (let direction = 0; direction < 12; direction++) {
        const angle = direction * Math.PI / 6
        const x = pose.position.x + Math.cos(angle) * spacing * ring
        const z = pose.position.z + Math.sin(angle) * spacing * ring
        const candidate = lowerOntoSupport(draft, { position: { x, y: 0, z }, orientation: pose.orientation }, [], bed)
        if (!this.issue(draft, candidate)) return { draft, pose: candidate }
      }
    }
    return { draft }
  }

  /** Where copies of a group fit together, in the same arrangement. */
  findGroupCopies(ids: readonly number[]) {
    const { canSpawn, workpieces, press } = this.bench
    if (!canSpawn || !ids.length) return
    const drafts: PlacementDraft[] = []
    let bottom = Infinity
    for (const id of ids) {
      const piece = workpieces.get(id)
      const pose = piece?.authoredPose
      if (!piece || !pose) return
      const draft = createPlacementDraft(piece.definition, pose)
      drafts.push(draft)
      bottom = Math.min(bottom, placedBounds(draft, pose).min.y)
    }
    // Search for a common translation, trying the bed before the floor.
    for (const surface of [0, floorY]) {
      for (let ring = 1; ring <= (surface === 0 ? 14 : 40); ring++) {
        for (let direction = 0; direction < 12; direction++) {
          const angle = direction * Math.PI / 6
          const offset = new Vector3(Math.cos(angle) * ring * 0.15, surface + 0.008 - bottom, Math.sin(angle) * ring * 0.15)
          const copies = drafts.map(({ definition, initialPose }) => ({
            definition, pose: { position: offset.clone().add(initialPose.position), orientation: initialPose.orientation },
          }))
          if (drafts.every((draft, i) => {
            const { pose } = copies[i]
            const { min, max } = placedBounds(draft, pose)
            if (surface === 0 && (min.x < -plateHalfWidth || max.x > plateHalfWidth || min.z < -plateHalfDepth || max.z > plateHalfDepth)) return false
            return validatePlacement(draft, pose, press, workpieces.values())
          })) return copies
        }
      }
    }
  }

  issue(draft: PlacementDraft, pose: WorkpiecePose, factor = 1): PlacementIssue | undefined {
    if (this.open !== draft || !Number.isFinite(factor) || (factor !== 1 && !draft.resizeCenter)) return 'invalid'
    const { workpieces, press } = this.bench
    if (draft.companions) {
      const group = [draft, ...draft.companions]
      const others = [...workpieces.values()].filter(item => !group.some(d => d.source === item))
      for (const item of group) {
        const issue = placementIssue(item, translatedPose(draft, pose, item), press, others)
        if (issue) return issue
      }
      return
    }
    const size = (draft.definition.size?.factor ?? 1) * factor
    if (size < workpieceScaleLimits.min || size > workpieceScaleLimits.max) return 'size'
    return placementIssue(draft, pose, press, workpieces.values(), factor)
  }

  align(draft: PlacementDraft, pose: WorkpiecePose) {
    return lowerOntoSupport(draft, pose, this.bench.workpieces.values(), this.bench.bed)
  }

  /** The draft's first pose turned about a world axis, resting at the same height. */
  turn(draft: PlacementDraft, axis: 'x' | 'y' | 'z', degrees: number) {
    const direction = new Vector3()
    direction[axis] = 1
    const rotation = new Quaternion().setFromAxisAngle(direction, (degrees % 360) * Math.PI / 180)
    const orientation = rotation.multiply(new Quaternion().copy(draft.initialPose.orientation))
    const bottom = supportedBottom(draft.source!, this.bench.workpieces.values(), this.bench.bed)
    return keepDraftBottom(draft, { ...draft.initialPose, orientation }, bottom)
  }

  /** Move or resize the object a draft was made from, along with the rest of its group. */
  moveSource(draft: PlacementDraft, source: WorkpieceInstance, pose: WorkpiecePose, factor: number) {
    if (draft.resizeCenter) {
      const definition = scaledWorkpiece(draft.definition, (draft.definition.size?.factor ?? 1) * factor)
      const offset = draft.resizeCenter.clone().multiplyScalar(factor)
        .applyQuaternion(new Quaternion().copy(pose.orientation))
      const origin = new Vector3().copy(pose.position).sub(offset)
      return source.resize(definition, { ...pose, position: origin })
    }
    source.reposition(pose)
    for (const companion of draft.companions ?? []) {
      companion.source!.reposition(translatedPose(draft, pose, companion))
    }
    return true
  }
}
