import { Group, MathUtils, Plane, Raycaster, Vector2, Vector3, type Camera, type Intersection } from 'three'
import type { RefObject } from 'react'
import { workpieceScaleLimits, type WorkpieceId, type WorkpiecePose } from '../objects/workpieceDefinitions'
import type { PressSimulation } from '../simulation/PressSimulation'
import { boundsFor, keepDraftBottom, liftOverSupports, lowerOntoSupport, placedBounds, type PlacementDraft } from '../simulation/placementDraft'
import { floorY, plateHalfWidth } from '../simulation/rig.mjs'
import { disposePreview, materialLayers, previewMesh } from './workpieceVisual'

export type GizmoMode = 'translate' | 'rotate' | 'scale'

type Pointer = { clientX: number; clientY: number }
type Capture = { id: number; element: HTMLElement }
type Grab = { offsetX: number; offsetZ: number; heightAboveBase: number }
type Drag = {
  draft: PlacementDraft
  mesh: ReturnType<typeof previewMesh>
  pose?: WorkpiecePose
  lastValid?: { pose: WorkpiecePose; factor: number }
} & (
  | { kind: 'new'; capture?: Capture }
  | { kind: 'move'; capture: Capture; grab: Grab }
  | { kind: 'gizmo'; capture: Capture; mode: GizmoMode; initialBottom: number }
)
type Press = { pointerId: number; x: number; y: number; source?: number; grab?: Grab }

const up = new Vector3(0, 1, 0)
const threshold = 4

export class SandboxInteraction {
  readonly pivot = new Group()
  private readonly ray = new Raycaster()
  private readonly pointer = new Vector2()
  private readonly plane = new Plane(up)
  private readonly point = new Vector3()
  private pressed?: Press
  private drag?: Drag
  private selectedId?: number

  constructor(
    private readonly simulation: PressSimulation,
    private readonly camera: Camera,
    private readonly canvas: HTMLCanvasElement,
    private readonly previews: RefObject<Group | null>,
    private readonly workpieces: RefObject<Group | null>,
    private readonly press: RefObject<Group | null>,
    private readonly orbit: RefObject<{ enabled: boolean } | null>,
    private readonly onSelect: (id?: number) => void,
    private readonly refresh: () => void,
    readonly invalidate: () => void,
  ) {}

  connect() {
    this.canvas.addEventListener('pointerdown', this.down, true)
    window.addEventListener('pointermove', this.move)
    window.addEventListener('pointerup', this.up)
    window.addEventListener('pointercancel', this.interrupted)
    window.addEventListener('lostpointercapture', this.interrupted)
    window.addEventListener('blur', this.cancel)
    document.addEventListener('visibilitychange', this.visibilityChanged)
    return () => {
      this.pressed = undefined
      this.finish(false, false)
      this.canvas.removeEventListener('pointerdown', this.down, true)
      window.removeEventListener('pointermove', this.move)
      window.removeEventListener('pointerup', this.up)
      window.removeEventListener('pointercancel', this.interrupted)
      window.removeEventListener('lostpointercapture', this.interrupted)
      window.removeEventListener('blur', this.cancel)
      document.removeEventListener('visibilitychange', this.visibilityChanged)
    }
  }

  select(id?: number) {
    if (id === this.selectedId) return
    this.selectedId = id
    this.updatePivot()
    this.onSelect(id)
  }

  get busy() { return Boolean(this.drag) }
  get manipulatingSelection() { return this.drag?.kind === 'move' || this.drag?.kind === 'gizmo' }
  get placingNew() { return this.drag?.kind === 'new' }


  startCatalogue(id: WorkpieceId, event?: Capture) {
    if (this.drag || this.pressed) return
    const draft = this.simulation.beginCataloguePlacement(id)
    if (!draft) return
    const capture = event && this.capture(event.id, event.element)
    this.open({ kind: 'new', draft, mesh: previewMesh(draft, true), capture })
  }

  duplicate() {
    if (this.drag || this.pressed || this.selectedId === undefined) return
    const source = this.simulation.workpieces.get(this.selectedId)
    if (!source) return
    const result = this.simulation.duplicatePlacement(source)
    if (result?.instance) {
      this.select(result.instance.id)
      this.refresh()
    } else if (result?.draft) {
      this.open({ kind: 'new', draft: result.draft, mesh: previewMesh(result.draft, true) })
    }
  }

  cancel = () => {
    const drag = this.drag
    const hadInteraction = Boolean(drag || this.pressed)
    this.pressed = undefined
    if (drag) {
      this.finish(false)
      if (drag.kind === 'gizmo') {
        // TransformControls ends its document-level pointer session on pointerup.
        this.canvas.ownerDocument.dispatchEvent(new PointerEvent('pointerup', { button: 0, pointerId: drag.capture.id }))
      }
    }
    if (hadInteraction) this.enableOrbit(true)
    return hadInteraction
  }

  updatePivot() {
    if (this.drag?.kind === 'gizmo' || this.selectedId === undefined) return
    const pose = this.drag?.kind === 'move' ? this.drag.pose
      : this.simulation.workpieces.get(this.selectedId)?.pose
    if (!pose) return
    this.pivot.scale.setScalar(1)
    this.pivot.position.copy(pose.position)
    this.pivot.quaternion.copy(pose.orientation)
    this.pivot.updateMatrixWorld(true)
  }

  gizmoStart(mode: GizmoMode) {
    const press = this.pressed
    if (!press || this.selectedId === undefined || this.drag) return
    const draft = mode === 'scale'
      ? this.simulation.beginResize(this.selectedId)
      : this.simulation.beginPlacement(this.selectedId)
    if (!draft) return
    this.pressed = undefined
    this.open({
      kind: 'gizmo', draft, mesh: previewMesh(draft), capture: this.capture(press.pointerId, this.canvas), mode,
      initialBottom: placedBounds(draft, draft.initialPose).min.y,
    })
    this.show(draft.initialPose)
  }

  gizmoChange() {
    const drag = this.drag
    if (drag?.kind !== 'gizmo') return
    if (drag.mode === 'scale') {
      const { x, y, z } = this.pivot.scale
      const requested = [x, y, z].reduce((farthest, value) =>
        Math.abs(value - 1) > Math.abs(farthest - 1) ? value : farthest, 1)
      const size = drag.draft.definition.size?.factor ?? 1
      const factor = MathUtils.clamp(requested, workpieceScaleLimits.min / size, workpieceScaleLimits.max / size)
      this.pivot.scale.setScalar(factor)
      const pose = keepDraftBottom(drag.draft, drag.draft.initialPose, drag.initialBottom, factor)
      this.show(pose, true, factor)
      return
    }

    const pose = { position: this.pivot.position.clone(), orientation: this.pivot.quaternion.clone() }
    if (drag.mode === 'rotate') {
      // Lift a resting piece as it rotates so its corners clear the original support.
      const bottom = placedBounds(drag.draft, pose).min.y
      if (bottom < drag.initialBottom) pose.position.y += drag.initialBottom - bottom
    }
    const start = drag.draft.initialPose.position
    const movingHorizontally = drag.mode === 'translate' && Math.abs(pose.position.y - start.y) < 1e-6
      && (pose.position.x !== start.x || pose.position.z !== start.z)
    this.show(movingHorizontally ? liftOverSupports(drag.draft, pose, this.simulation.workpieces.values()) : pose)
  }

  gizmoEnd() {
    if (this.drag?.kind === 'gizmo') this.finish(true)
  }

  private capture(id: number, element: HTMLElement): Capture {
    element.setPointerCapture(id)
    return { id, element }
  }

  private enableOrbit(enabled: boolean) {
    if (this.orbit.current) this.orbit.current.enabled = enabled
  }

  private open(drag: Drag) {
    this.drag = drag
    drag.mesh.visible = false
    this.previews.current?.add(drag.mesh)
    const source = drag.draft.source
    const group = source && this.objectGroup(source.id)
    if (group) group.visible = false
    this.enableOrbit(false)
    this.refresh()
  }

  private show(pose: WorkpiecePose, allowed = true, factor = 1) {
    const drag = this.drag
    if (!drag) return
    const valid = allowed && this.simulation.validateDraft(drag.draft, pose, factor)
    drag.pose = pose
    if (valid) drag.lastValid = { pose, factor }
    const { mesh } = drag
    this.invalidate()
    mesh.visible = true
    mesh.scale.setScalar(factor)
    mesh.position.copy(pose.position)
    mesh.quaternion.copy(pose.orientation)
    for (const material of materialLayers(mesh.material)) {
      material.emissive.set(valid ? '#ffc74d' : '#ff2929')
      material.emissiveIntensity = valid ? 0.13 : 0.88
    }
    this.canvas.dataset.placement = valid ? 'valid' : 'invalid'
    this.updatePivot()
  }

  private finish(commit: boolean, notify = true) {
    const drag = this.drag
    if (!drag) return
    this.drag = undefined
    const source = drag.draft.source
    const group = source && this.objectGroup(source.id)
    if (group) group.visible = true
    drag.mesh.removeFromParent()
    disposePreview(drag.mesh)
    delete this.canvas.dataset.placement

    if (drag.capture?.element.hasPointerCapture(drag.capture.id)) {
      drag.capture.element.releasePointerCapture(drag.capture.id)
    }
    this.enableOrbit(true)
    const candidate = drag.lastValid
    const result = commit && candidate && this.simulation.applyPlacement(drag.draft, candidate.pose, candidate.factor)
    if (result) this.select(result.id)
    else this.simulation.cancelPlacement(drag.draft)
    if (notify) {
      this.updatePivot()
      this.refresh()
    }
  }

  private objectGroup(id: number) {
    return this.workpieces.current?.children.find((group) => group.userData.workpieceId === id)
  }

  private aim(event: Pointer) {
    const rect = this.canvas.getBoundingClientRect()
    this.pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2)
    this.ray.setFromCamera(this.pointer, this.camera)
    return Math.abs(this.pointer.x) <= 1 && Math.abs(this.pointer.y) <= 1
  }

  private onPlane(height: number) {
    return this.ray.ray.intersectPlane(this.plane.set(up, -height), this.point)
  }

  private hitWorkpiece(exclude?: number) {
    const groups = this.workpieces.current?.children.filter((group) => group.visible && group.userData.workpieceId !== exclude)
    const hit = groups && this.ray.intersectObjects(groups).find(({ object }) => object.visible)
    if (!hit) return
    let group = hit.object
    while (group.parent && group.parent !== this.workpieces.current) group = group.parent
    const id = group.userData.workpieceId as number
    return { id, hit }
  }

  private hitPress(): Intersection | undefined {
    return this.press.current && this.ray.intersectObject(this.press.current)[0] || undefined
  }

  private updatePlacement(event: Pointer) {
    const drag = this.drag
    if (!drag || drag.kind === 'gizmo') return
    if (!this.aim(event)) {
      if (drag.kind === 'new') this.hideNewPreview(drag)
      return
    }
    const hit = this.hitWorkpiece(drag.draft.source?.id)
    const rig = this.hitPress()
    const bed = this.onPlane(0)
    const bedDistance = bed && Math.abs(bed.x) <= plateHalfWidth && Math.abs(bed.z) <= 1
      ? this.ray.ray.origin.distanceTo(bed) : Infinity
    const floor = this.onPlane(floorY)
    const distance = Math.min(bedDistance, floor ? this.ray.ray.origin.distanceTo(floor) : Infinity)
    const supportHit = hit && hit.hit.distance < Math.min(distance, rig?.distance ?? Infinity) ? hit : undefined
    const support = supportHit && this.simulation.workpieces.get(supportHit.id)
    const height = support ? boundsFor(support).max.y : bedDistance !== Infinity ? 0 : floorY
    const grab = drag.kind === 'move' ? drag.grab : undefined
    const point = supportHit?.hit.point ?? this.onPlane(height + (grab?.heightAboveBase ?? 0))
    const obstructed = !support && rig && rig.distance < distance - 0.025
    if (!point) {
      if (drag.kind === 'new') this.hideNewPreview(drag)
      return
    }
    const pose = lowerOntoSupport(drag.draft, {
      position: { x: point.x + (grab?.offsetX ?? 0), y: height, z: point.z + (grab?.offsetZ ?? 0) },
      orientation: drag.draft.initialPose.orientation,
    }, [], height)
    if (drag.kind === 'move') {
      this.show(liftOverSupports(drag.draft, pose, this.simulation.workpieces.values()))
    } else {
      drag.lastValid = undefined
      this.show(pose, !obstructed)
    }
  }

  private hideNewPreview(drag: Extract<Drag, { kind: 'new' }>) {
    this.invalidate()
    drag.mesh.visible = false
    drag.lastValid = undefined
    delete this.canvas.dataset.placement
  }

  private down = (event: PointerEvent) => {
    if (this.drag || !event.isPrimary || event.button !== 0 || !this.aim(event)) return
    const picked = this.hitWorkpiece()
    const rig = this.hitPress()
    const source = picked && picked.hit.distance < (rig?.distance ?? Infinity)
      ? this.simulation.workpieces.get(picked.id) : undefined
    this.pressed = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, source: source?.id }
    const pose = source?.pose
    if (!picked || !source || !pose || source.lifecycle !== 'active' || !this.simulation.canSpawn) return
    const point = picked.hit.point
    this.pressed.grab = {
      offsetX: pose.position.x - point.x,
      offsetZ: pose.position.z - point.z,
      heightAboveBase: point.y - boundsFor(source).min.y,
    }
    this.enableOrbit(false)
  }

  private move = (event: PointerEvent) => {
    const press = this.pressed
    if (press?.pointerId === event.pointerId && press.grab && press.source !== undefined
      && Math.hypot(event.clientX - press.x, event.clientY - press.y) > threshold) {
      this.pressed = undefined
      const draft = this.simulation.beginPlacement(press.source)
      if (!draft) {
        this.enableOrbit(true)
        return
      }
      this.select(press.source)
      this.open({
        kind: 'move', draft, grab: press.grab, lastValid: { pose: draft.initialPose, factor: 1 },
        mesh: previewMesh(draft), capture: this.capture(press.pointerId, this.canvas),
      })
    }
    const drag = this.drag
    if (drag && drag.kind !== 'gizmo' && (!drag.capture || drag.capture.id === event.pointerId)) {
      this.updatePlacement(event)
    }
  }

  private up = (event: PointerEvent) => {
    const press = this.pressed
    const drag = this.drag
    if (drag?.kind === 'gizmo') return
    if (drag && (drag.capture?.id === event.pointerId || (!drag.capture && event.button === 0))) {
      this.updatePlacement(event)
      this.finish(true)
    } else if (press?.pointerId === event.pointerId) {
      this.pressed = undefined
      if (press.grab) this.enableOrbit(true)
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) <= threshold && this.aim(event)) {
        this.select(press.source)
      }
    }
  }

  private interrupted = (event: PointerEvent) => {
    const drag = this.drag
    if (this.pressed?.pointerId === event.pointerId
      || drag?.capture?.id === event.pointerId) this.cancel()
  }

  private visibilityChanged = () => { if (document.hidden) this.cancel() }
}
