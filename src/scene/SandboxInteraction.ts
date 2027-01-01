import {
  Group, MathUtils, Plane, Raycaster, Vector2, Vector3,
  type InterleavedBufferAttribute, type PerspectiveCamera, type Intersection, type Object3D,
} from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import type { RefObject } from 'react'
import { homePosition, homeTarget } from './pressView'
import { soundEngine } from '../audio/SoundEngine'
import { workpieceScaleLimits, type WorkpieceId, type WorkpiecePose } from '../objects/workpieceDefinitions'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { alignPlacement } from '../simulation/alignment'
import type { PressSimulation } from '../simulation/PressSimulation'
import { boundsFor, keepDraftBottom, liftOverSupports, lowerOntoSupport, placedBounds, supportedBottom, type PlacementDraft, type PlacementIssue } from '../simulation/placementDraft'
import { floorY, plateHalfDepth, plateHalfWidth } from '../simulation/rig.mjs'
import type { ParticleDisplay } from '../rendering/fractureParticles'
import { VacuumVortex, vortexMouth } from '../rendering/vacuumVortex'
import { disposePreview, materialLayers, previewMesh } from '../rendering/workpieceVisual'

export type GizmoMode = 'translate' | 'rotate' | 'scale'

const placementMessages: Record<PlacementIssue, string> = {
  outside: 'Keep the object inside the workshop and above the floor.',
  frame: 'Move clear of the press frame.',
  fixture: 'Move clear of the bed fixture.',
  ram: 'Too little clearance. Raise the press or move the object.',
  occupied: 'Another object is in the way.',
  size: 'Choose a size between 50% and 200%.',
  invalid: 'Choose another position or angle.',
}

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

type Pointer = { clientX: number; clientY: number }
type Capture = { id: number; element: HTMLElement }
type Grab = { offsetX: number; offsetZ: number; heightAboveBase: number }
type Drag = {
  draft: PlacementDraft
  companions?: ReturnType<typeof previewMesh>[]
  mesh: ReturnType<typeof previewMesh>
  pose?: WorkpiecePose
  lastValid?: { pose: WorkpiecePose; factor: number }
} & (
  | { kind: 'new'; capture?: Capture }
  | { kind: 'keyboard'; capture?: never }
  | { kind: 'move'; capture: Capture; grab: Grab }
  | { kind: 'gizmo'; capture: Capture; mode: GizmoMode; initialBottom: number }
)
type Press = { pointerId: number; x: number; y: number; source?: number; grab?: Grab }

// Panning limits, so the orbit centre stays around the press.
const targetMin = new Vector3(-8, 0, -8)
const trackingMin = new Vector3(-8, floorY, -8)
const targetMax = new Vector3(8, 5, 8)
const maxCameraY = 12
const up = new Vector3(0, 1, 0)
const threshold = 4

export class SandboxInteraction {
  readonly pivot = new Group()
  snapping = false
  // Screen-space wide lines: WebGL ignores the width of plain GL lines.
  readonly guides = new LineSegments2(
    new LineSegmentsGeometry().setPositions(new Float32Array(12)),
    new LineMaterial({
      color: '#ffd84a', linewidth: 3.5, dashed: true, dashSize: 0.08, gapSize: 0.035,
      depthTest: false, depthWrite: false, transparent: true, toneMapped: false,
    }),
  ).computeLineDistances()
  private readonly blockedMarker = document.createElement('span')
  private readonly ray = new Raycaster()
  private readonly pointer = new Vector2()
  private readonly plane = new Plane(up)
  private readonly point = new Vector3()
  private tracking?: {
    position: Vector3
    target: Vector3
    fragment: NonNullable<WorkpieceInstance['fragments']>[number]
  }
  private cameraMove?: { from: Vector3; to: Vector3; start: Vector3; end: Vector3; time: number }
  private pressed?: Press
  private drag?: Drag
  private selection: number[] = []
  private get selectedId() { return this.selection.at(-1) }
  readonly vortex = new VacuumVortex()

  constructor(
    private readonly simulation: PressSimulation,
    private readonly camera: PerspectiveCamera,
    private readonly canvas: HTMLCanvasElement,
    private readonly previews: RefObject<Group | null>,
    private readonly workpieces: RefObject<Object3D | null>,
    private readonly particles: ParticleDisplay,
    private readonly press: RefObject<Group | null>,
    private readonly orbit: RefObject<{ enabled: boolean; target: Vector3; update(): void } | null>,
    private readonly onSelect: (ids: number[]) => void,
    private readonly refresh: () => void,
    readonly invalidate: () => void,
  ) {}

  connect() {
    this.blockedMarker.className = 'blocked-marker'
    this.blockedMarker.setAttribute('role', 'status')
    this.canvas.after(this.blockedMarker)
    this.guides.visible = false
    this.guides.frustumCulled = false
    this.guides.renderOrder = 100
    this.canvas.addEventListener('dblclick', this.focus)
    this.canvas.addEventListener('wheel', this.stopCamera)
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
      this.vortex.cancel()
      this.guides.geometry.dispose()
      this.guides.material.dispose()
      this.blockedMarker.remove()
      this.canvas.removeEventListener('dblclick', this.focus)
      this.canvas.removeEventListener('wheel', this.stopCamera)
      this.canvas.removeEventListener('pointerdown', this.down, true)
      window.removeEventListener('pointermove', this.move)
      window.removeEventListener('pointerup', this.up)
      window.removeEventListener('pointercancel', this.interrupted)
      window.removeEventListener('lostpointercapture', this.interrupted)
      window.removeEventListener('blur', this.cancel)
      document.removeEventListener('visibilitychange', this.visibilityChanged)
    }
  }

  private stopCamera = () => { this.cameraMove = undefined }

  private focus = (event: MouseEvent) => {
    const orbit = this.orbit.current
    if (!orbit || this.busy || !this.aim(event)) return
    const picked = this.hitWorkpiece()
    if (!picked || picked.hit.distance >= (this.hitPress()?.distance ?? Infinity)) return
    const piece = this.simulation.workpieces.get(picked.id)
    if (!piece) return
    const box = boundsFor(piece)
    const center = piece.fragments ? picked.hit.point : box.getCenter(new Vector3())
    const radius = piece.fragments ? 0.3 : box.getSize(new Vector3()).length() / 2
    const halfAngle = MathUtils.degToRad(this.camera.getEffectiveFOV()) / 2
    const distance = MathUtils.clamp(radius * 1.35 / (Math.sin(halfAngle) * Math.min(1, this.camera.aspect)), 1.8, 20)
    const offset = this.camera.position.clone().sub(orbit.target).setLength(distance)
    // Look into the closing gap while retaining the side the player chose.
    if (!piece.fragments && offset.y > distance * 0.045 && Math.hypot(offset.x, offset.z) > 0.001) {
      offset.setY(0).setLength(distance)
      offset.y = distance * 0.045
      offset.setLength(distance)
    }
    this.moveCamera(center.clone().add(offset), center)
  }

  clean() {
    const { simulation, particles } = this
    const before = simulation.residue
    simulation.clean()
    if (before === simulation.residue) return
    const animate = !reducedMotion()
    if (animate) particles.clean(simulation.residue, this.camera, before.dust)
    soundEngine.broom(animate ? particles.sweep.direction : undefined)
    this.refresh()
  }

  clearScene() {
    this.cancel()
    this.select()
    if (this.simulation.replaying) return
    const source = this.workpieces.current
    // Copy the pieces before the simulation lets them go.
    const seconds = source && !reducedMotion() ? this.vortex.start(source, this.particles.spills()) : 0
    this.simulation.clear()
    if (seconds) soundEngine.vacuum(seconds, vortexMouth)
    this.invalidate()
  }

  resetCamera() {
    if (!this.busy) this.moveCamera(new Vector3(...homePosition), new Vector3(...homeTarget))
  }

  private moveCamera(to: Vector3, end: Vector3) {
    const orbit = this.orbit.current
    if (!orbit) return
    this.cameraMove = { from: this.camera.position.clone(), to, start: orbit.target.clone(), end, time: performance.now() }
    this.invalidate()
  }

  // The camera shifts with the target, so hitting a limit never turns or zooms the view.
  limitCamera() {
    const target = this.orbit.current?.target
    if (!target) return
    const offset = this.camera.position.sub(target)
    target.clamp(this.tracking ? trackingMin : targetMin, targetMax)
    // Stay below the lamps that hang from the roof.
    if (offset.y > maxCameraY - target.y) offset.multiplyScalar((maxCameraY - target.y) / offset.y)
    this.camera.position.add(target)
  }

  // Lock onto one piece, even if another overtakes it. A split or rewind replaces the bodies.
  private followFragment(delta: number) {
    const orbit = this.orbit.current
    if (!orbit) return false
    const pieces = this.simulation.workpieces
    const shards = this.simulation.followingFragment
      ? Array.from(pieces.values()).flatMap(piece => piece.fragments ?? []) : []
    if (!shards.length) {
      if (this.tracking) {
        this.camera.position.copy(this.tracking.position)
        orbit.target.copy(this.tracking.target)
        this.tracking = undefined
        orbit.update()
      }
      return false
    }
    if (!this.tracking || !shards.includes(this.tracking.fragment)) {
      const speed = (shard: typeof shards[number]) => {
        const { x, y, z } = shard.body.linvel()
        return x * x + y * y + z * z
      }
      const fragment = shards.reduce((best, shard) => speed(shard) > speed(best) ? shard : best)
      this.tracking = {
        position: this.tracking?.position ?? this.camera.position.clone(),
        target: this.tracking?.target ?? orbit.target.clone(),
        fragment,
      }
      this.stopCamera()
    }
    const center = new Vector3().copy(this.tracking.fragment.body.translation()).clamp(trackingMin, targetMax)
    const offset = this.camera.position.clone().sub(orbit.target)
    const t = reducedMotion() ? 1 : 1 - Math.exp(-12 * delta)
    orbit.target.lerp(center, t)
    // Look through the gap instead of down at the top of the plate.
    const distance = MathUtils.lerp(offset.length(), 2.4, t)
    const rise = center.y < 0 ? 0.45 : 0.035
    offset.y = MathUtils.lerp(offset.y, rise, t)
    offset.setLength(distance)
    this.camera.position.copy(orbit.target).add(offset)
    orbit.update()
    if (orbit.target.distanceToSquared(center) > 0.00001 || Math.abs(distance - 2.4) > 0.001 || Math.abs(offset.y - rise) > 0.001) this.invalidate()
    return true
  }

  updateCamera(delta: number) {
    if (this.followFragment(delta)) return
    const move = this.cameraMove
    const orbit = this.orbit.current
    if (!move || !orbit) return
    const t = reducedMotion() ? 1 : MathUtils.smoothstep(performance.now() - move.time, 0, 320)
    orbit.target.lerpVectors(move.start, move.end, t)
    this.camera.position.lerpVectors(move.from, move.to, t)
    orbit.update()
    if (t === 1) this.stopCamera()
    else this.invalidate()
  }

  select(id?: number, toggle = false) {
    if (toggle && id !== undefined) {
      this.selectMany(this.selection.includes(id) ? this.selection.filter(current => current !== id) : [...this.selection, id])
    } else {
      this.selectMany(id === undefined ? [] : [id])
    }
  }

  cycleSelection(direction: 1 | -1) {
    const ids = [...this.simulation.workpieces.keys()]
    if (!ids.length || this.busy) return
    const index = this.selectedId === undefined ? -1 : ids.indexOf(this.selectedId)
    this.select(index < 0 ? ids.at(direction > 0 ? 0 : -1) : ids[(index + direction + ids.length) % ids.length])
  }

  private selectMany(ids: number[]) {
    this.selection = ids
    this.updatePivot()
    this.onSelect(ids)
    this.invalidate()
  }

  private beginMove(id: number) {
    return this.selection.length > 1 && this.selection.includes(id)
      ? this.simulation.beginGroupMove(id, this.selection)
      : this.simulation.beginPlacement(id)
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
    if (this.selection.length > 1) {
      const copies = this.simulation.duplicateGroup(this.selection)
      if (copies) this.selectMany(copies)
      this.refresh()
      return
    }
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
      : this.beginMove(this.selectedId)
    if (!draft) return
    this.pressed = undefined
    const initialBottom = mode === 'rotate'
      ? supportedBottom(draft.source!, this.obstacles(draft), this.simulation.bed)
      : placedBounds(draft, draft.initialPose).min.y
    this.open({
      kind: 'gizmo', draft, mesh: previewMesh(draft), capture: this.capture(press.pointerId, this.canvas), mode,
      initialBottom,
    })
    this.show(mode === 'rotate' ? keepDraftBottom(draft, draft.initialPose, initialBottom, 1) : draft.initialPose)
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
    if (movingHorizontally) this.place(drag, pose)
    else {
      this.guides.visible = false
      this.show(pose)
    }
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
    drag.companions = drag.draft.companions?.map(other => {
      const original = this.objectGroup(other.source!.id)
      if (original) original.visible = false
      const mesh = previewMesh(other)
      const origin = drag.draft.initialPose
      const inverse = drag.mesh.quaternion.clone().copy(origin.orientation).invert()
      mesh.position.copy(other.initialPose.position).sub(origin.position).applyQuaternion(inverse)
      mesh.quaternion.copy(other.initialPose.orientation).premultiply(inverse)
      drag.mesh.add(mesh)
      return mesh
    })
    this.enableOrbit(false)
    if (drag.kind === 'new' && !drag.capture) this.nudge(drag, 0, 0)
    this.refresh()
  }

  // Shift starts an edit without taking the unmodified arrow keys away from the press.
  placementKey(event: KeyboardEvent, mode: GizmoMode) {
    const key = event.key
    const dx = Number(key === 'ArrowRight') - Number(key === 'ArrowLeft')
    const dz = Number(key === 'ArrowDown') - Number(key === 'ArrowUp')
    if (!this.drag && !this.pressed && event.shiftKey && this.selection.length === 1 && this.selectedId !== undefined) {
      const draft = mode === 'scale' && dz ? this.simulation.beginResize(this.selectedId)
        : mode === 'translate' && (dx || dz) ? this.simulation.beginPlacement(this.selectedId) : undefined
      if (draft) this.open({ kind: 'keyboard', draft, mesh: previewMesh(draft) })
    }

    const drag = this.drag
    if (!drag || drag.capture) return false
    if (key === 'Tab') {
      this.cancel()
      return false
    }
    if (key === 'Enter' || key === ' ') {
      if (!event.repeat && drag.lastValid) this.finish(true)
    } else if (dx || dz) {
      if (drag.draft.resizeCenter) {
        if (dz) this.resizeByKey(drag, -dz)
      } else {
        const step = event.shiftKey ? 0.01 : 0.1
        this.nudge(drag, dx * step, dz * step)
      }
    } else return false
    event.preventDefault()
    return true
  }

  private resizeByKey(drag: Drag, direction: number) {
    const { draft, mesh } = drag
    const base = draft.definition.size?.factor ?? 1
    const size = MathUtils.clamp(base * mesh.scale.x + direction * 0.05, workpieceScaleLimits.min, workpieceScaleLimits.max)
    const factor = size / base
    const bottom = placedBounds(draft, draft.initialPose).min.y
    const pose = keepDraftBottom(draft, draft.initialPose, bottom, factor)
    this.show(pose, true, factor, `Size ${Math.round(size * 100)}% · ↑ ↓ to resize`)
  }

  private nudge(drag: Drag, dx: number, dz: number) {
    const { position, orientation } = drag.pose ?? drag.draft.initialPose
    const x = position.x + dx
    const z = position.z + dz
    const pose = this.simulation.alignDraft(drag.draft, { position: { x, y: 0, z }, orientation })
    this.guides.visible = false
    this.show(pose, true, 1, `X ${x.toFixed(2)}  Z ${z.toFixed(2)} m · Arrows to move`)
  }

  private place(drag: Drag, pose: WorkpiecePose, support?: WorkpieceInstance, allowed = true) {
    this.guides.visible = false
    const items = this.obstacles(drag.draft)
    const lift = (candidate: WorkpiecePose) => liftOverSupports(drag.draft, candidate, items, this.simulation.bed)
    if (!this.snapping || !allowed) {
      this.show(lift(pose), allowed)
      return
    }

    const snapped = alignPlacement(drag.draft, pose, items, support, drag.kind === 'gizmo')
    const target = lift(snapped.pose)
    // A guide must never force an otherwise legal placement into an obstacle.
    if (!snapped.guides.length || !this.simulation.validateDraft(drag.draft, target)) {
      this.show(lift(pose))
      return
    }
    const { geometry } = this.guides
    const positions = (geometry.attributes.instanceStart as InterleavedBufferAttribute).data
    const distances = (geometry.attributes.instanceDistanceStart as InterleavedBufferAttribute).data
    for (const [i, point] of snapped.guides.entries()) {
      positions.array.set([point.x, point.y + target.position.y - pose.position.y, point.z], i * 3)
      if (i % 2) distances.array[i] = point.distanceTo(snapped.guides[i - 1])
    }
    positions.needsUpdate = distances.needsUpdate = true
    geometry.instanceCount = snapped.guides.length / 2
    this.guides.visible = true
    this.show(target)
  }

  private show(pose: WorkpiecePose, allowed = true, factor = 1, keyboardHint?: string) {
    const drag = this.drag
    if (!drag) return
    const issue = this.simulation.placementIssue(drag.draft, pose, factor)
    const valid = allowed && !issue
    drag.pose = pose
    if (valid) drag.lastValid = { pose, factor }
    else if (keyboardHint) drag.lastValid = undefined
    const { mesh } = drag
    this.invalidate()
    mesh.visible = true
    mesh.scale.setScalar(factor)
    mesh.position.copy(pose.position)
    mesh.quaternion.copy(pose.orientation)
    for (const part of [mesh, ...drag.companions ?? []]) for (const material of materialLayers(part.material)) {
      material.emissive.set(valid ? '#ffc74d' : '#ff2929')
      material.emissiveIntensity = valid ? 0.13 : 0.88
    }
    const reason = issue ? placementMessages[issue] : allowed ? '' : 'Aim at the bed or floor, away from the press.'
    const message = keyboardHint ? `${reason || 'Enter to apply'} · ${keyboardHint} · Esc to cancel` : reason
    this.blockedMarker.toggleAttribute('data-keyboard', Boolean(keyboardHint))
    if (this.blockedMarker.textContent !== message) this.blockedMarker.textContent = message
    if (!valid && !keyboardHint) {
      const centre = mesh.position.clone().project(this.camera)
      this.blockedMarker.style.setProperty('--x', `${(1 + centre.x) * 50}%`)
      this.blockedMarker.style.setProperty('--y', `${(1 - centre.y) * 50}%`)
    }
    this.canvas.dataset.placement = valid ? 'valid' : 'invalid'
    this.updatePivot()
  }

  private finish(commit: boolean, notify = true) {
    const drag = this.drag
    if (!drag) return
    this.drag = undefined
    this.guides.visible = false
    const source = drag.draft.source
    const group = source && this.objectGroup(source.id)
    if (group) group.visible = true
    drag.draft.companions?.forEach((other, index) => {
      const original = this.objectGroup(other.source!.id)
      if (original) original.visible = true
      disposePreview(drag.companions![index])
    })
    drag.mesh.removeFromParent()
    disposePreview(drag.mesh)
    this.clearMarker()

    if (drag.capture?.element.hasPointerCapture(drag.capture.id)) {
      drag.capture.element.releasePointerCapture(drag.capture.id)
    }
    this.enableOrbit(true)
    const candidate = drag.lastValid
    const result = commit && candidate && this.simulation.applyPlacement(drag.draft, candidate.pose, candidate.factor)
    if (result) {
      const count = drag.draft.definition.stackCount
      if (count) this.selectMany([...this.simulation.workpieces.keys()].slice(-count))
      else if (!drag.draft.companions) this.select(result.id)
    } else this.simulation.cancelPlacement(drag.draft)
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
    if (!this.press.current) return
    // The raycaster hits hidden meshes too, such as the flat plate while another head is fitted.
    return this.ray.intersectObject(this.press.current).find(({ object }) => {
      for (let part: Object3D | null = object; part; part = part.parent) if (!part.visible) return false
      return true
    })
  }

  private obstacles(draft: PlacementDraft) {
    return [...this.simulation.workpieces.values()].filter(piece => !draft.companions?.some(item => item.source === piece))
  }

  private updatePlacement(event: Pointer) {
    const drag = this.drag
    if (!drag || drag.kind === 'gizmo' || drag.kind === 'keyboard') return
    if (!this.aim(event)) {
      if (drag.kind === 'new') this.hideNewPreview(drag)
      return
    }
    const hit = this.hitWorkpiece(drag.draft.source?.id)
    const rig = this.hitPress()
    const grab = drag.kind === 'move' ? drag.grab : undefined
    // Whether a surface lies under the pointer or, for a piece held above its base, under the middle of the piece.
    const over = (surface: number, halfX: number, halfZ: number, held?: Grab) => {
      const point = this.onPlane(surface + (held?.heightAboveBase ?? 0))
      return point && Math.abs(point.x + (held?.offsetX ?? 0)) <= halfX && Math.abs(point.z + (held?.offsetZ ?? 0)) <= halfZ
        ? point : undefined
    }
    // Aim at a fixture's top where the ray crosses it, so pieces land on it where the pointer is.
    const [fixture] = this.simulation.bed
    const bedHeight = fixture && over(fixture.max.y, fixture.max.x, fixture.max.z, grab) ? fixture.max.y : 0
    const bed = over(bedHeight, plateHalfWidth, plateHalfDepth)
    const bedDistance = bed ? this.ray.ray.origin.distanceTo(bed) : Infinity
    const floor = this.onPlane(floorY)
    const distance = Math.min(bedDistance, floor ? this.ray.ray.origin.distanceTo(floor) : Infinity)
    const supportHit = hit && hit.hit.distance < Math.min(distance, rig?.distance ?? Infinity) ? hit : undefined
    const support = supportHit && this.simulation.workpieces.get(supportHit.id)
    const height = support ? boundsFor(support).max.y : over(bedHeight, plateHalfWidth, plateHalfDepth, grab) ? bedHeight : floorY
    const point = supportHit?.hit.point ?? this.onPlane(height + (grab?.heightAboveBase ?? 0))
    const obstructed = !support && rig && rig.distance < distance - 0.025
    if (!point) {
      if (drag.kind === 'new') this.hideNewPreview(drag)
      return
    }
    let pose = lowerOntoSupport(drag.draft, {
      position: { x: point.x + (grab?.offsetX ?? 0), y: height, z: point.z + (grab?.offsetZ ?? 0) },
      orientation: drag.draft.initialPose.orientation,
    }, [], [], height)
    if (drag.kind === 'move') {
      if (drag.draft.companions) {
        const bottom = Math.min(...[drag.draft, ...drag.draft.companions].map(item => placedBounds(item, item.initialPose).min.y))
        const y = pose.position.y + placedBounds(drag.draft, drag.draft.initialPose).min.y - bottom
        pose = { ...pose, position: { ...pose.position, y } }
      }
      this.place(drag, pose, support)
    } else {
      drag.lastValid = undefined
      this.place(drag, pose, support, !obstructed)
    }
  }

  private clearMarker() {
    this.blockedMarker.textContent = ''
    delete this.blockedMarker.dataset.keyboard
    delete this.canvas.dataset.placement
  }

  private hideNewPreview(drag: Extract<Drag, { kind: 'new' }>) {
    this.invalidate()
    this.guides.visible = false
    drag.mesh.visible = false
    drag.lastValid = undefined
    this.clearMarker()
  }

  private down = (event: PointerEvent) => {
    this.stopCamera()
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
      const draft = this.beginMove(press.source)
      if (!draft) {
        this.enableOrbit(true)
        return
      }
      if (!draft.companions) this.select(press.source)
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
    if (drag?.kind === 'keyboard') {
      this.cancel()
      return
    }
    if (drag && (drag.capture?.id === event.pointerId || (!drag.capture && event.button === 0))) {
      this.updatePlacement(event)
      this.finish(true)
    } else if (press?.pointerId === event.pointerId) {
      this.pressed = undefined
      if (press.grab) this.enableOrbit(true)
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) <= threshold && this.aim(event)) {
        this.select(press.source, event.shiftKey)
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
