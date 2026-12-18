import { Quaternion, Vector3 } from 'three'
import { EventQueue, type RigidBody, type World } from '@dimforge/rapier3d-compat'
import { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { FractureVariants } from '../objects/fracturePatterns'
import { defaultWorkpiece, findWorkpiece, scaledWorkpiece, workpieceScaleLimits, type WorkpieceDefinition, type WorkpieceId, type WorkpiecePose } from '../objects/workpieceDefinitions'
import { findPlacement, occupiedBounds, type Placement } from './placement'
import {
  boundsFor, createPlacementDraft, createResizeDraft, keepDraftBottom, lowerOntoSupport,
  placedBounds, supportedBottom, translatedPose, validatePlacement, type PlacementDraft,
} from './placementDraft'
import { closedGap, pressSettings, type PressCommand } from './PressController'
import { captureScene, restoreScene, SceneHistory, type SceneState } from './sceneState'
import { stepCompression } from './compression'
import { SoundMonitor, type MachineSound } from './soundEvents'
import { pressHeadIds, pressHeads, type PressHead } from './pressHeads'
import { defaultSolverIterations, fixedStep, floorY, openPlateY, plateHalfHeight, plateHalfWidth } from './rig.mjs'
import { createTrial, disposeTrial, setCrossingRecovery, settleSteps, type Specimen } from './trial'

export const simulationSpeeds = [1, 0.5, 0.25] as const
type SimulationSpeed = typeof simulationSpeeds[number]

export const substepOptions = [1, 2, 3, 4] as const
export const iterationOptions = [4, 5, 6, 7, 8] as const
type Substeps = typeof substepOptions[number]
type SolverIterations = typeof iterationOptions[number]

type Cycle = 'lowering' | 'loaded' | 'raising' | 'recovering' | 'complete'
const holdSteps = 180
const quietSamples = 5
const stallSteps = 16
const experimentOpenGap = 1.98
const solverFrameBudgetMs = 12

export class PressSimulation {
  private trial: ReturnType<typeof createTrial>
  private readonly events: EventQueue
  private experiment = false
  private crossingRecovery?: { world: World; enabled: boolean }
  private draft?: PlacementDraft
  private revision = 0
  private readonly history = new SceneHistory()
  private readonly patterns = new FractureVariants()
  private cycle?: Cycle
  private idleSteps = 0
  private debrisTicks = 0
  private resting = new WeakMap<RigidBody, { position: Vector3; rotation: Quaternion; samples: number }>()
  private stillSteps = 0
  private stillGap = 0
  private cycleTravel = 0
  private accumulator = 0
  private simulationSpeed: SimulationSpeed = 1
  private substeps: Substeps = 1
  private solverIterations: SolverIterations = defaultSolverIterations
  private referenceHeight?: number
  private disposed = false
  private sounds = new SoundMonitor()
  private performance = { frames: 0, steps: 0, solverMs: 0, elapsed: 0 }
  private metrics = { fps: 0, stepRate: 0, solverMs: 0, solverStepMs: undefined as number | undefined }
  plateY = openPlateY
  contactLoad = 0

  constructor(specimen: Specimen = defaultWorkpiece.id) {
    this.trial = createTrial(specimen)
    let events: EventQueue | undefined
    try {
      events = new EventQueue(true)
      this.events = events
      this.refreshGeometry()
      if (specimen === 'empty') this.configureExperiment(true)
    } catch (error) {
      events?.free()
      disposeTrial(this.trial)
      throw error
    }
  }

  saveScene() {
    return captureScene(this.trial)
  }

  private restore(scene: SceneState) {
    const next = restoreScene(scene, this.patterns)
    const previous = this.trial
    this.trial = next
    this.plateY = next.plate.translation().y
    this.experiment = true
    this.sounds = new SoundMonitor()
    this.idleSteps = settleSteps
    this.cycle = undefined
    this.stillSteps = this.accumulator = this.contactLoad = 0
    this.referenceHeight = undefined
    this.revision++
    disposeTrial(previous)
  }

  loadScene(scene: SceneState) {
    if (!this.canSpawn) return false
    const before = this.saveScene()
    this.restore(scene)
    this.history.record(before)
    return true
  }

  travelHistory(direction: 'undo' | 'redo') {
    if (!this.canSpawn) return
    this.history.step(direction, this.trial, scene => this.restore(scene))
  }

  private checkpoint() {
    if (this.experiment) this.history.record(this.saveScene())
  }

  get specimen() { return this.trial.specimen }
  get timeScale() { return this.simulationSpeed }
  get workpieces(): ReadonlyMap<number, WorkpieceInstance> { return this.trial.workpieces }
  get workpiece() { return this.workpieces.size === 1 ? this.workpieces.values().next().value : undefined }
  get sceneRevision() { return this.revision }
  get placement() { return this.draft }
  get surface() { return this.workpiece?.surface }

  get press() {
    return this.trial.controller
  }

  get cycleActive() {
    return this.cycle !== undefined && this.cycle !== 'complete'
  }

  private get stalled() {
    return this.press.command === 'lower' && !this.press.atBottom && this.stillSteps >= stallSteps
  }

  get phase() {
    switch (this.cycle) {
      case 'lowering': return 'Compressing'
      case 'loaded': return 'Under load'
      case 'raising': return 'Releasing'
      case 'recovering': return 'Recovering'
      case 'complete': return 'Complete'
    }
    if (this.press.command === 'lower') return this.stalled ? 'Force limited' : 'Lowering'
    if (this.press.command === 'raise') return 'Raising'
    if (this.press.atBottom) return 'Lower limit'
    return this.press.atTop ? 'Ready' : 'Holding'
  }

  get running() {
    if (this.disposed || this.draft) return false
    if (this.cycleActive || this.idleSteps > 0 || this.press.command !== 'stop') return true
    for (const workpiece of this.workpieces.values()) {
      if (workpiece.fragments) {
        for (const { body } of workpiece.fragments) {
          if (!body.isSleeping() && (this.resting.get(body)?.samples ?? 0) < quietSamples) return true
        }
      } else if (workpiece.awake) return true
    }
    return false
  }

  private get height() { return this.experiment ? undefined : this.workpiece?.height }

  get canSpawn() {
    // Objects can be arranged wherever the press has stopped; placements must fit below its plate.
    return !this.disposed && !this.draft && !this.cycleActive && this.press.command === 'stop' && this.press.stopped
  }

  spawn(id: WorkpieceId, placement?: Placement): WorkpieceInstance | undefined {
    if (!this.canSpawn) return
    const definition = findWorkpiece(id)
    if (!definition) return
    const pose = findPlacement(definition, this.workpieces, this.press.gap, placement)
    if (!pose) return
    this.checkpoint()
    return this.addWorkpiece(definition, pose)
  }

  private addWorkpiece(definition: WorkpieceDefinition, pose: WorkpiecePose) {
    const instance = WorkpieceInstance.spawn(this.trial.world, this.patterns.forPlacement(definition), pose)
    try {
      instance.activate()
      instance.synchronise()
    } catch (error) {
      instance.dispose()
      throw error
    }
    this.trial.workpieces.set(instance.id, instance)
    this.finishEdit(instance)
    return instance
  }

  private finishEdit(instance: WorkpieceInstance) {
    this.configureExperiment(true)
    this.cycle = undefined
    this.idleSteps = settleSteps
    this.revision++
    this.sounds.placed(instance)
  }

  beginCataloguePlacement(id: WorkpieceId) {
    if (!this.canSpawn) return
    const definition = findWorkpiece(id)
    if (!definition) return
    const model = scaledWorkpiece(definition, id === 'can' ? 0.65 : 0.75)
    return this.startDraft(createPlacementDraft(model, model.defaultPose))
  }

  private startDraft(draft: PlacementDraft) {
    this.draft = draft
    this.accumulator = 0
    return draft
  }

  beginPlacement(
    target: number | WorkpieceId, at?: { x: number; z: number }, orientation?: WorkpiecePose['orientation'],
  ): PlacementDraft | undefined {
    if (!this.canSpawn) return
    const source = typeof target === 'number' ? this.workpieces.get(target) : undefined
    const definition = typeof target === 'number' ? source?.definition : findWorkpiece(target)
    if (!definition || (source && source.lifecycle !== 'active')) return
    const pose = source?.pose ?? (at ? {
      position: { x: at.x, y: definition.defaultPose.position.y, z: at.z },
      orientation: definition.defaultPose.orientation,
    } : findPlacement(definition, this.workpieces, this.press.gap) ?? definition.defaultPose)
    const draft = createPlacementDraft(definition, { position: pose.position, orientation: orientation ?? pose.orientation }, source)
    return this.startDraft(at || orientation
      ? { ...draft, initialPose: lowerOntoSupport(draft, draft.initialPose, this.workpieces.values()) }
      : draft)
  }

  beginResize(id: number) {
    if (!this.canSpawn) return
    const source = this.workpieces.get(id)
    const pose = source?.pose
    if (!source?.canResize || !pose) return
    return this.startDraft(createResizeDraft(source, pose, this.workpieces.values()))
  }

  beginGroupMove(anchor: number, ids: readonly number[]) {
    if (!this.canSpawn || !ids.includes(anchor)) return
    const drafts: PlacementDraft[] = []
    for (const id of ids) {
      const piece = this.workpieces.get(id)
      const pose = piece?.pose
      if (!piece || !pose) return
      drafts.push(createPlacementDraft(piece.definition, pose, piece))
    }
    const first = drafts.find(item => item.source!.id === anchor)!
    return this.startDraft({ ...first, companions: drafts.filter(item => item !== first) })
  }

  duplicateGroup(ids: readonly number[]) {
    if (!this.canSpawn || !ids.length) return
    const drafts: PlacementDraft[] = []
    let bottom = Infinity
    for (const id of ids) {
      const piece = this.workpieces.get(id)
      const pose = piece?.pose
      if (!piece || !pose) return
      const draft = createPlacementDraft(piece.definition, pose)
      // Soft bodies report their centre of mass, while new shells are
      // authored from the base. Align the copy with the visible bounds.
      const offset = boundsFor(piece).getCenter(new Vector3()).sub(placedBounds(draft, pose).getCenter(new Vector3()))
      const initialPose = { position: offset.add(pose.position), orientation: pose.orientation }
      drafts.push({ ...draft, initialPose })
      bottom = Math.min(bottom, placedBounds(draft, initialPose).min.y)
    }
    // Search for a common translation, trying the bed before the floor.
    for (const surface of [0, floorY]) {
      for (let ring = 1; ring <= (surface === 0 ? 14 : 40); ring++) {
        for (let direction = 0; direction < 12; direction++) {
          const angle = direction * Math.PI / 6
          const offset = new Vector3(Math.cos(angle) * ring * 0.15, surface + 0.008 - bottom, Math.sin(angle) * ring * 0.15)
          const poses = drafts.map(({ initialPose }) => ({
            position: offset.clone().add(initialPose.position), orientation: initialPose.orientation,
          }))
          if (!drafts.every((draft, i) => {
            const box = placedBounds(draft, poses[i])
            if (surface === 0 && (box.min.x < -plateHalfWidth || box.max.x > plateHalfWidth || box.min.z < -1 || box.max.z > 1)) return false
            return validatePlacement(draft, poses[i], this.press, this.workpieces.values())
          })) continue
          const before = this.saveScene()
          try {
            const copies = drafts.map((draft, i) => this.addWorkpiece(draft.definition, poses[i]).id)
            this.history.record(before)
            return copies
          } catch (error) {
            this.restore(before)
            throw error
          }
        }
      }
    }
  }

  duplicatePlacement(source: WorkpieceInstance) {
    const pose = source.pose
    if (!pose || this.workpieces.get(source.id) !== source) return
    if (!this.canSpawn) return
    const draft = this.startDraft(createPlacementDraft(source.definition, pose))
    const { width, depth } = source.definition.dimensions
    // Try nearby positions around the source, preferring the closest supported pose.
    const spacing = Math.max(width, depth) / 4
    for (let ring = 1; ring <= 8; ring++) {
      for (let direction = 0; direction < 12; direction++) {
        const angle = direction * Math.PI / 6
        const x = pose.position.x + Math.cos(angle) * spacing * ring
        const z = pose.position.z + Math.sin(angle) * spacing * ring
        const candidate = lowerOntoSupport(draft, { position: { x, y: 0, z }, orientation: pose.orientation }, [])
        const instance = this.applyPlacement(draft, candidate)
        if (instance) return { instance }
      }
    }
    return { draft }
  }

  validateDraft(draft: PlacementDraft, pose: WorkpiecePose, factor = 1) {
    if (this.draft !== draft || !Number.isFinite(factor) || (factor !== 1 && !draft.resizeCenter)) return false
    if (draft.companions) {
      const group = [draft, ...draft.companions]
      const others = [...this.workpieces.values()].filter(item => !group.some(d => d.source === item))
      return group.every(item => validatePlacement(item, translatedPose(draft, pose, item), this.press, others))
    }
    const size = (draft.definition.size?.factor ?? 1) * factor
    return size >= workpieceScaleLimits.min && size <= workpieceScaleLimits.max
      && validatePlacement(draft, pose, this.press, this.workpieces.values(), factor)
  }

  alignDraft(draft: PlacementDraft, pose: WorkpiecePose) {
    return lowerOntoSupport(draft, pose, this.workpieces.values())
  }

  applyPlacement(draft: PlacementDraft, pose: WorkpiecePose, factor = 1) {
    if (!this.validateDraft(draft, pose, factor)) return
    const before = this.experiment && this.saveScene()
    let instance = draft.source
    if (instance) {
      if (draft.resizeCenter) {
        if (factor === 1) {
          this.draft = undefined
          return instance
        }
        const definition = scaledWorkpiece(draft.definition, (draft.definition.size?.factor ?? 1) * factor)
        const offset = draft.resizeCenter.clone().multiplyScalar(factor)
          .applyQuaternion(new Quaternion().copy(pose.orientation))
        const origin = new Vector3().copy(pose.position).sub(offset)
        if (!instance.resize(definition, { ...pose, position: origin })) return
      } else {
        instance.reposition(pose)
        for (const companion of draft.companions ?? []) {
          companion.source!.reposition(translatedPose(draft, pose, companion))
        }
      }
      this.trial.world.propagateModifiedBodyPositionsToColliders()
      for (const workpiece of this.workpieces.values()) workpiece.wakeUp()
      this.finishEdit(instance)
    } else {
      instance = this.addWorkpiece(draft.definition, pose)
    }
    if (before) this.history.record(before)
    this.draft = undefined
    return instance
  }

  rotateBy(id: number, axis: 'x' | 'y' | 'z', degrees: number) {
    if (!Number.isFinite(degrees) || degrees % 360 === 0) return false
    const draft = this.beginPlacement(id)
    if (!draft) return false
    const direction = new Vector3()
    direction[axis] = 1
    const rotation = new Quaternion().setFromAxisAngle(direction, (degrees % 360) * Math.PI / 180)
    const orientation = rotation.multiply(new Quaternion().copy(draft.initialPose.orientation))
    const bottom = supportedBottom(draft.source!, this.workpieces.values())
    const pose = keepDraftBottom(draft, { ...draft.initialPose, orientation }, bottom)
    if (this.applyPlacement(draft, pose)) return true
    this.cancelPlacement(draft)
    return false
  }

  cancelPlacement(draft: PlacementDraft) {
    if (this.draft === draft) this.draft = undefined
  }

  restoreDamaged(id: number) {
    const source = this.workpieces.get(id)
    if (!this.canSpawn || !source?.damaged) return
    const pose = source.lastPlacement
    // Validate the fresh geometry, ignoring only the object being replaced.
    const draft = createPlacementDraft(source.definition, pose)
    const others = [...this.workpieces.values()].filter(piece => piece !== source)
    if (!validatePlacement(draft, pose, this.press, others)) return

    const before = this.saveScene()
    const fresh = this.addWorkpiece(source.definition, pose)
    source.dispose()
    this.trial.workpieces.delete(id)
    for (const piece of others) piece.wakeUp()
    this.history.record(before)
    return fresh
  }

  remove(id: number) {
    return this.removeMany([id])
  }

  removeMany(ids: readonly number[]) {
    if (this.disposed || this.draft) return false
    if (!ids.length || ids.some(id => !this.workpieces.has(id))) return false
    this.checkpoint()
    const openForPlacement = this.canSpawn
    for (const id of new Set(ids)) {
      this.workpieces.get(id)!.dispose()
      this.trial.workpieces.delete(id)
    }
    for (const workpiece of this.workpieces.values()) workpiece.wakeUp()
    this.configureExperiment(openForPlacement)
    this.idleSteps = settleSteps
    this.revision++
    return true
  }

  clear() {
    if (this.disposed || this.draft) return
    this.checkpoint()
    this.resetExperiment()
  }

  resetExperiment() {
    this.replaceTrial('empty', true)
  }

  private configureExperiment(openForPlacement: boolean) {
    const entering = !this.experiment
    this.experiment = true
    this.referenceHeight = undefined
    this.contactLoad = 0

    this.press.setTravelLimits(this.cycleActive ? this.strokeLimit() ?? closedGap : closedGap, this.openGap)
    // Only switching into experiment mode opens the press; later edits leave the plate where it is.
    if (openForPlacement && entering && this.plateY < this.openGap + plateHalfHeight) {
      this.plateY = this.openGap + plateHalfHeight
      this.trial.plate.setTranslation({ x: 0, y: this.plateY, z: 0 }, true)
      this.press.move('stop')
    }
  }

  // The ram's end opens just under the gland, so a longer head opens to a lower tip.
  private get openGap() {
    return experimentOpenGap - this.press.headDepth
  }

  // An open press stays open. Mid-stroke a new head keeps the tip where it is and rises only clear
  // of anything beneath it. Undefined when even the fully open position would not clear.
  private headTip(head: PressHead) {
    const { depth, footprint: [halfX, halfZ] } = pressHeads[head]
    const maxGap = this.experiment ? experimentOpenGap - depth : this.press.maxGap
    let tip = this.press.atTop ? maxGap : Math.min(this.press.gap, maxGap)
    for (const piece of this.workpieces.values()) {
      const { min, max } = occupiedBounds(piece)
      if (max.x > -halfX && min.x < halfX && max.z > -halfZ && min.z < halfZ) tip = Math.max(tip, max.y + 0.005)
    }
    return tip <= maxGap ? tip : undefined
  }

  canFitHead(head: PressHead) {
    return !this.disposed && !this.draft && !this.cycleActive && this.headTip(head) !== undefined
  }

  setHead(head: PressHead) {
    if (head === this.press.head || !this.canFitHead(head)) return
    const tip = this.headTip(head)!
    this.checkpoint()
    this.press.fitHead(head)
    if (this.experiment) this.press.setTravelLimits(this.press.minGap, this.openGap)
    this.placePlate(tip)
    this.contactLoad = 0
    for (const piece of this.workpieces.values()) piece.wakeUp()
  }

  // Check at the start of the stroke, after objects have had a chance to roll or settle.
  private strokeLimit() {
    let limit: number | undefined
    let overlaps = false
    for (const piece of this.workpieces.values()) {
      const { min, max } = occupiedBounds(piece)
      if (max.x < -plateHalfWidth || min.x > plateHalfWidth || max.z < -1 || min.z > 1) continue
      overlaps = true
      const clearance = piece.definition.press?.minGap
      if (clearance !== undefined) limit = Math.max(limit ?? clearance, clearance)
    }
    return overlaps ? limit ?? closedGap : undefined
  }

  reset(specimen?: Specimen) {
    if (specimen === undefined && this.experiment) this.resetExperiment()
    else this.replaceTrial(specimen ?? this.specimen, false)
  }

  private replaceTrial(specimen: Specimen, experiment: boolean) {
    if (this.disposed) return

    const next = createTrial(specimen)
    let plateY: number
    try {
      next.controller.setSpeed(this.press.speed)
      next.controller.setMaxForce(this.press.maxForce)
      next.controller.fitHead(this.press.head)
      next.world.timestep = fixedStep / this.substeps
      next.world.numSolverIterations = this.solverIterations
      plateY = next.plate.translation().y
      const instance = next.workpieces.values().next().value
      if (instance && !this.experiment && specimen === this.specimen && this.workpiece) {
        instance.reuseSurfaceFrom(this.workpiece)
      } else {
        instance?.synchronise()
      }
    } catch (error) {
      disposeTrial(next)
      throw error
    }
    const previous = this.trial
    this.trial = next
    this.draft = undefined
    this.plateY = plateY
    disposeTrial(previous)
    this.experiment = false
    if (experiment) this.configureExperiment(true)
    this.revision++
    this.cycle = undefined
    this.idleSteps = 0
    this.stillSteps = 0
    this.cycleTravel = 0
    this.accumulator = 0
    this.referenceHeight = undefined
    this.contactLoad = 0
    this.resetTiming()
  }

  move(command: PressCommand) {
    if (this.draft) return
    if (command !== 'stop' && this.press.command === 'stop') this.checkpoint()
    this.cycle = undefined
    this.stillSteps = 0
    this.idleSteps = holdSteps
    if (command === 'lower') this.referenceHeight ??= this.height
    if (this.experiment && command === 'lower') {
      // Small flat pieces need travel below the standard bottom stop.
      let gap = closedGap
      for (const piece of this.workpieces.values()) {
        const { definition } = piece
        if (definition.representation !== 'rigid' || !definition.material.fracture) continue
        const { min, max } = occupiedBounds(piece)
        if (max.y > closedGap * 1.5 || min.y < -0.01 || min.x > plateHalfWidth || max.x < -plateHalfWidth ||
            min.z > 1 || max.z < -1) continue
        gap = Math.min(gap, definition.press?.minGap ?? closedGap)
      }
      this.press.setTravelLimits(gap, this.press.maxGap)
    }
    this.press.move(command)
  }

  setSpeed(speed: number) {
    this.press.setSpeed(speed)
  }

  setMaxForce(force: number) {
    this.press.setMaxForce(force)
    this.idleSteps = holdSteps
  }

  setSimulationSpeed(speed: SimulationSpeed) {
    if (speed === this.simulationSpeed) return
    this.simulationSpeed = speed
    this.resetTiming()
  }

  setSubsteps(substeps: Substeps) {
    this.substeps = substeps
    this.trial.world.timestep = fixedStep / substeps
    this.resetTiming()
  }

  setSolverIterations(iterations: SolverIterations) {
    this.solverIterations = iterations
    this.trial.world.numSolverIterations = iterations
    this.resetTiming()
  }

  resetPress() {
    if (this.disposed || this.draft) return
    this.checkpoint()
    this.placePlate(this.press.maxGap)
    this.accumulator = 0
    this.contactLoad = 0
    this.referenceHeight = undefined
    for (const piece of this.workpieces.values()) piece.wakeUp()
  }

  private placePlate(gap: number) {
    const { plate, world } = this.trial
    this.plateY = gap + plateHalfHeight
    plate.setTranslation({ x: 0, y: this.plateY, z: 0 }, true)
    plate.setLinvel({ x: 0, y: 0, z: 0 }, true)
    world.propagateModifiedBodyPositionsToColliders()
    this.move('stop')
  }

  // Automatic specimen cycles are used by physics tests only.
  startCycle() {
    if (this.disposed || this.draft || this.cycleActive || this.press.command !== 'stop') return
    if (this.experiment) {
      if (!this.press.atTop) return
      const limit = this.strokeLimit()
      if (limit === undefined) return
      this.press.setTravelLimits(limit, this.press.maxGap)
    } else {
      if (!this.workpiece?.definition.press?.cycle) return
      this.reset()
    }
    this.referenceHeight = this.height
    this.cycleTravel = 0
    this.stillSteps = 0
    this.cycle = 'lowering'
    this.press.move('lower')
  }

  // Recovery untangles a shell while the platen folds or holds it. Elsewhere it can keep fighting
  // a crossing it cannot resolve, which shows as endless vibration, so it only runs under contact.
  private updateCrossingRecovery() {
    const { world } = this.trial
    const loadGap = this.press.gap - 0.03
    let enabled = false
    for (const { definition, surface } of this.workpieces.values()) {
      if (definition.representation !== 'thin-shell' || !definition.crossingRecovery) continue
      if (surface && surface.maxY >= loadGap) enabled = true
    }
    if (this.crossingRecovery?.world === world && this.crossingRecovery.enabled === enabled) return
    setCrossingRecovery(world, enabled)
    this.crossingRecovery = { world, enabled }
  }

  // Contact jitter can keep a pile awake indefinitely. Sample net motion at 10 Hz.
  // Stop demand frames only when every shard has settled for half a second.
  // Leave the bodies untouched so the next stroke or edit resumes the pile.
  private settleDebris() {
    if (this.press.command !== 'stop' || this.cycleActive) {
      if (this.debrisTicks) this.resting = new WeakMap()
      this.debrisTicks = 0
      return
    }
    if (++this.debrisTicks % Math.round(0.1 / fixedStep)) return
    for (const piece of this.workpieces.values()) {
      for (const { body } of piece.fragments ?? []) {
        if (body.isSleeping()) {
          this.resting.delete(body)
          continue
        }
        const position = body.translation()
        const rotation = new Quaternion().copy(body.rotation())
        const anchor = this.resting.get(body)
        if (!anchor || anchor.position.distanceToSquared(position) > 0.012 ** 2 ||
            Math.abs(anchor.rotation.dot(rotation)) < Math.cos(0.15)) {
          this.resting.set(body, { position: new Vector3().copy(position), rotation, samples: 0 })
        } else anchor.samples++
      }
    }
  }

  private step() {
    this.updateCrossingRecovery()
    const { singleLoad, fractured } = stepCompression(this.trial, this.events, this.substeps)
    this.settleDebris()
    this.contactLoad = singleLoad
    this.revision += fractured
    for (const workpiece of this.workpieces.values()) workpiece.updateBuckling()
    this.sounds.observeMotion(this.workpieces.values(), fixedStep)

    const press = this.press
    // A soft stack can vibrate around a fixed height. Measure net travel over
    // the stall window instead of requiring perfectly quiet consecutive ticks.
    const gap = press.gap
    if (!this.stillSteps || Math.abs(gap - this.stillGap) > 0.012 * stallSteps * fixedStep) {
      this.stillGap = gap
      this.stillSteps = 1
    } else {
      this.stillSteps++
    }
    if (this.idleSteps > 0) this.idleSteps--
    // Measure the requested stroke so a slowly yielding specimen cannot delay the test indefinitely.
    if (this.cycle === 'lowering') this.cycleTravel += press.speed * fixedStep

    if (this.cycle === 'lowering' && (
      press.atBottom || this.stalled || this.cycleTravel >= press.maxGap - press.minGap + 0.05
    )) {
      this.cycle = 'loaded'
      this.idleSteps = holdSteps
    } else if (this.cycle === 'loaded' && this.idleSteps === 0) {
      this.cycle = 'raising'
      press.move('raise')
    } else if (this.cycle === 'raising' && press.atTop) {
      this.cycle = 'recovering'
      this.idleSteps = holdSteps
      press.move('stop')
    } else if (this.cycle === 'recovering' && this.idleSteps === 0) {
      this.cycle = 'complete'
    } else if (!this.cycleActive && (
      (press.command === 'lower' && press.atBottom) || (press.command === 'raise' && press.atTop)
    )) {
      press.move('stop')
      this.idleSteps = settleSteps
    }
  }

  advance(delta: number) {
    if (this.disposed || !Number.isFinite(delta) || delta <= 0) return 0

    const sample = this.performance
    sample.frames++
    sample.elapsed += delta
    if (!this.running) {
      this.accumulator = 0
      return 0
    }

    this.accumulator += Math.min(delta, 0.05) * this.simulationSpeed
    if (this.accumulator < fixedStep) return 0
    const started = performance.now()
    let elapsed = 0
    let simulated = 0

    while (this.accumulator >= fixedStep && this.running) {
      this.step()
      this.accumulator -= fixedStep
      simulated += fixedStep
      sample.steps++
      const total = performance.now() - started
      const lastTickMs = total - elapsed
      elapsed = total
      if (elapsed + lastTickMs > solverFrameBudgetMs) {
        // Drop overdue ticks so a slow frame can't trigger an even longer catch-up frame.
        this.accumulator %= fixedStep
        break
      }
    }

    sample.solverMs += elapsed
    this.refreshGeometry()
    this.sounds.observeSurfaces(this.workpieces.values(), simulated)
    return simulated
  }

  /** Sound events produced since the last call, in simulation order. */
  drainSoundEvents() {
    return this.sounds.drain()
  }

  /** Continuous machine sound levels; silent whenever the simulation is not stepping. */
  get machineSound(): MachineSound {
    if (this.disposed || !this.running || this.press.command === 'stop') return { motor: 0, strain: 0 }
    const velocity = Math.abs(this.trial.plate.linvel().y)
    const press = this.press
    const resisted = press.command === 'lower' && this.plateY - plateHalfHeight > press.minGap + 0.002
    return {
      motor: Math.min(1, velocity / pressSettings.speed.max),
      strain: resisted ? Math.max(0, Math.min(1, 1 - velocity / press.speed)) : 0,
    }
  }

  private refreshGeometry() {
    this.plateY = this.trial.plate.translation().y
    for (const workpiece of this.workpieces.values()) workpiece.synchronise()
  }

  private resetTiming() {
    const sample = this.performance
    sample.frames = sample.steps = sample.solverMs = sample.elapsed = 0
    this.metrics.stepRate = this.metrics.solverMs = 0
    this.metrics.solverStepMs = undefined
  }

  snapshot() {
    const sample = this.performance
    if (sample.elapsed >= 0.45) {
      this.metrics = {
        fps: Math.round(sample.frames / sample.elapsed),
        stepRate: Math.round(sample.steps / sample.elapsed),
        solverMs: sample.solverMs / sample.frames,
        solverStepMs: sample.steps > 0 ? sample.solverMs / sample.steps : undefined,
      }
      sample.frames = sample.steps = sample.solverMs = sample.elapsed = 0
    }

    const height = this.height
    const reference = this.referenceHeight ?? height
    const compression = height !== undefined && reference !== undefined && reference > 0
      ? 100 * Math.max(0, 1 - height / reference)
      : undefined
    return {
      ...this.metrics,
      stepRate: this.running ? this.metrics.stepRate : 0,
      solverMs: this.running ? this.metrics.solverMs : 0,
      solverStepMs: this.running ? this.metrics.solverStepMs : undefined,
      phase: this.phase,
      simulationSpeed: this.simulationSpeed,
      substeps: this.substeps,
      solverIterations: this.solverIterations,
      height,
      compression,
      gap: this.plateY - plateHalfHeight,
      contactLoad: !this.experiment && this.workpiece?.loadCollider ? this.contactLoad : undefined,
      fragmentCount: Array.from(this.workpieces.values()).reduce((count, item) => count + (item.fragments?.length ?? 0), 0),
      workpieceCount: this.workpieces.size,
      experiment: this.experiment,
      canSpawn: this.canSpawn,
      canUndo: this.history.canUndo, canRedo: this.history.canRedo,
      placing: Boolean(this.draft),
      specimen: this.specimen,
      cycleActive: this.cycleActive,
      canStartCycle: this.experiment
        ? this.press.atTop && this.strokeLimit() !== undefined
        : Boolean(this.workpiece?.definition.press?.cycle),
      command: this.press.command,
      speed: this.press.speed,
      maxForce: this.press.maxForce,
      head: this.press.head,
      fittableHeads: pressHeadIds.filter(head => this.canFitHead(head)),
      atTop: this.press.atTop,
      atBottom: this.press.atBottom,
    }
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.draft = undefined
    this.events.free()
    disposeTrial(this.trial)
  }
}
