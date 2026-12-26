import { Quaternion, Vector3, type Box3 } from 'three'
import { EventQueue, type World } from '@dimforge/rapier3d-compat'
import { SimulationClock } from './SimulationClock'
import { DebrisMonitor } from './DebrisMonitor'
import { PressCycle } from './PressCycle'
import { laptopFlatGap } from '../objects/laptop'
import { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { defaultWorkpiece, findWorkpiece, scaledWorkpiece, workpieceDefinitions, workpieceScaleLimits, type WorkpieceDefinition, type WorkpieceId, type WorkpiecePose } from '../objects/workpieceDefinitions'
import { findPlacement, occupiedBounds, type Placement } from './placement'
import { bedFixtureIds, fixtureBounds, fixtureFloor, type BedFixture } from './bedFixtures'
import {
  boundsFor, createPlacementDraft, createResizeDraft, keepDraftBottom, lowerOntoSupport,
  placedBounds, supportedBottom, translatedPose, validatePlacement, type PlacementDraft,
} from './placementDraft'
import { closedGap, pressSettings, type PressCommand, type PressController } from './PressController'
import { captureScene, restoreScene, SceneHistory, type SceneState } from './sceneState'
import { stepCompression } from './compression'
import { SoundMonitor, type MachineSound } from './soundEvents'
import { pressHeadIds, pressHeads, type PressHead } from './pressHeads'
import { defaultSolverIterations, fixedStep, floorY, openPlateY, plateHalfHeight, plateHalfWidth } from './rig.mjs'
import { createTrial, disposeTrial, setCrossingRecovery, spawnStack, type Specimen } from './trial'
import type { SharedScene } from './sharedScene'

export const simulationSpeeds = [0.25, 0.5, 1] as const
type SimulationSpeed = typeof simulationSpeeds[number]
const replaySpeed: SimulationSpeed = 0.25

// Press inputs since a crush began, timed in simulation steps, so the crush can be run again from its start.
type Recording = { scene: SceneState; start: number; inputs: { step: number; apply: () => void }[] }

export const substepOptions = [1, 2, 3, 4] as const
export const iterationOptions = [4, 5, 6, 7, 8] as const
type Substeps = typeof substepOptions[number]
type SolverIterations = typeof iterationOptions[number]

const experimentOpenGap = 1.98

export class PressSimulation {
  private trial: ReturnType<typeof createTrial>
  private readonly events: EventQueue
  private experiment = false
  private rigidContacts?: { world: World; stiff: boolean }
  private shellContacts?: { world: World; mode: 'idle' | 'single' | 'crowded' }
  private draft?: PlacementDraft
  private revision = 0
  private readonly history = new SceneHistory()
  private readonly stroke = new PressCycle()
  private readonly clock = new SimulationClock()
  private readonly debris = new DebrisMonitor()
  private simulationSpeed: SimulationSpeed = 1
  private substeps: Substeps = 1
  private solverIterations: SolverIterations = defaultSolverIterations
  private referenceHeight?: number
  private disposed = false
  private sounds = new SoundMonitor()
  private steps = 0
  private recording?: Recording
  private replay?: { recording: Recording; start: number; next: number; end: SceneState; speed: SimulationSpeed }
  plateY = openPlateY
  contactLoad = 0

  constructor(specimen: Specimen = defaultWorkpiece.id) {
    this.trial = createTrial(specimen)
    let events: EventQueue | undefined
    try {
      events = new EventQueue(true)
      this.events = events
      this.refreshGeometry()
      if (specimen === 'empty' || this.workpieces.size > 1) this.configureExperiment(true)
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
    const next = restoreScene(scene)
    this.configureSolver(next.world)
    const previous = this.trial
    this.trial = next
    this.plateY = next.plate.translation().y
    this.experiment = true
    this.sounds = new SoundMonitor()
    this.stroke.reset()
    this.stroke.settle()
    this.clock.discardPendingTime()
    this.contactLoad = 0
    this.referenceHeight = undefined
    this.revision++
    disposeTrial(previous)
  }

  loadScene(scene: SceneState) {
    if (!this.canSpawn) return false
    const before = this.saveScene()
    this.restore(scene)
    this.remember(before)
    return true
  }

  shareScene(): SharedScene {
    const { head, fixture, speed, maxForce } = this.press
    return {
      head, fixture, speed, force: maxForce,
      pieces: Array.from(this.workpieces.values(), ({ definition, lastPlacement }) => ({
        id: definition.id, scale: definition.size?.factor ?? 1,
        pose: lastPlacement,
      })),
    }
  }

  /** Rebuild a shared setup on a fresh bench, as one undoable edit. */
  loadSharedScene(scene: SharedScene) {
    if (!this.canSpawn) return false
    const before = this.saveScene()
    try {
      this.replaceTrial('empty', true, { ...scene, maxForce: scene.force })
      for (const { id, scale, pose } of scene.pieces) {
        this.addWorkpiece(scaledWorkpiece(workpieceDefinitions[id], scale), pose)
      }
    } catch (error) {
      this.restore(before)
      throw error
    }
    this.remember(before)
    return true
  }

  travelHistory(direction: 'undo' | 'redo') {
    if (!this.canSpawn) return
    this.history.step(direction, this.trial, scene => this.restore(scene))
    this.recording = undefined
  }

  private remember(before: SceneState) {
    this.history.record(before)
    this.recording = undefined
    this.revision++
  }

  private checkpoint() {
    if (!this.experiment) return
    const scene = this.saveScene()
    this.remember(scene)
    return scene
  }

  get canReplay() { return this.canSpawn && Boolean(this.recording) }
  get replaying() { return Boolean(this.replay) }

  /** Run the last crush again in slow motion, then put back the scene as it was before the replay. */
  startReplay() {
    const recording = this.recording
    if (!recording || !this.canReplay) return
    const end = this.saveScene()
    this.restore(recording.scene)
    this.replay = { recording, start: this.steps, next: 0, end, speed: this.simulationSpeed }
    this.setSimulationSpeed(replaySpeed)
    this.updateReplay()
  }

  stopReplay() {
    const replay = this.replay
    if (!replay) return
    this.replay = undefined
    this.restore(replay.end)
    this.setSimulationSpeed(replay.speed)
  }

  private updateReplay() {
    const replay = this.replay
    if (!replay) return
    const { inputs } = replay.recording
    // Idle time before an input took no steps, so an input is also due once everything has come to rest.
    while (replay.next < inputs.length && (inputs[replay.next].step <= this.steps - replay.start || !this.running)) {
      inputs[replay.next++].apply()
    }
    if (replay.next === inputs.length && !this.running) this.stopReplay()
  }

  // Inputs are ignored during a replay and recorded during a crush.
  private input(apply: () => void) {
    if (this.replay) return
    const recording = this.recording
    recording?.inputs.push({ step: this.steps - recording.start, apply })
    apply()
  }

  get specimen() { return this.trial.specimen }
  /** Fixed-step time for mechanical motion, including slow playback. */
  get elapsedSeconds() { return this.steps * fixedStep }

  get timeScale() { return this.simulationSpeed }
  get workpieces(): ReadonlyMap<number, WorkpieceInstance> { return this.trial.workpieces }
  get residue() { return this.trial.residue }
  get workpiece() { return this.workpieces.size === 1 ? this.workpieces.values().next().value : undefined }
  get sceneRevision() { return this.revision }
  get placement() { return this.draft }
  get surface() { return this.workpiece?.surface }

  get press() {
    return this.trial.controller
  }

  /** The space the fitted fixture fills on the bed. */
  get bed() {
    return fixtureBounds(this.press.fixture)
  }

  get cycleActive() { return this.stroke.active }
  get phase() { return this.stroke.phase(this.press) }

  get running() {
    if (this.disposed || this.draft) return false
    return this.cycleActive || this.stroke.settling || this.press.command !== 'stop' ||
      this.debris.hasMotion(this.workpieces.values())
  }

  private get height() { return this.experiment ? undefined : this.workpiece?.height }

  get canSpawn() {
    // Objects can be arranged wherever the press has stopped; placements must fit below its plate.
    return !this.disposed && !this.draft && !this.replay && !this.cycleActive && this.press.command === 'stop' && this.press.stopped
  }

  spawn(id: WorkpieceId, placement?: Placement): WorkpieceInstance | undefined {
    if (!this.canSpawn) return
    const definition = findWorkpiece(id)
    if (!definition) return
    const pose = findPlacement(definition, this.workpieces, this.press.gap, this.bed, placement)
    if (!pose) return
    this.checkpoint()
    return this.addWorkpiece(definition, pose)
  }

  private addWorkpiece(definition: WorkpieceDefinition, pose: WorkpiecePose): WorkpieceInstance {
    if (definition.stackCount) {
      const top = spawnStack(this.trial, definition, pose).at(-1)!
      this.finishEdit(top)
      return top
    }
    const instance = WorkpieceInstance.spawn(this.trial.world, definition, pose)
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
    this.stroke.reset()
    this.stroke.settle()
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
    this.clock.discardPendingTime()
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
    } : findPlacement(definition, this.workpieces, this.press.gap, this.bed) ?? definition.defaultPose)
    const draft = createPlacementDraft(definition, { position: pose.position, orientation: orientation ?? pose.orientation }, source)
    return this.startDraft(at || orientation
      ? { ...draft, initialPose: lowerOntoSupport(draft, draft.initialPose, this.workpieces.values(), this.bed) }
      : draft)
  }

  beginResize(id: number) {
    if (!this.canSpawn) return
    const source = this.workpieces.get(id)
    const pose = source?.pose
    if (!source?.canResize || !pose) return
    return this.startDraft(createResizeDraft(source, pose, this.workpieces.values(), this.bed))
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
            this.remember(before)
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
    const pose = source.authoredPose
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
        const candidate = lowerOntoSupport(draft, { position: { x, y: 0, z }, orientation: pose.orientation }, [], this.bed)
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
    return lowerOntoSupport(draft, pose, this.workpieces.values(), this.bed)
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
    if (before) this.remember(before)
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
    const bottom = supportedBottom(draft.source!, this.workpieces.values(), this.bed)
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
    this.remember(before)
    return fresh
  }

  remove(id: number) {
    return this.removeMany([id])
  }

  removeMany(ids: readonly number[]) {
    if (this.disposed || this.draft || this.replay) return false
    if (!ids.length || ids.some(id => !this.workpieces.has(id))) return false
    this.checkpoint()
    const openForPlacement = this.canSpawn
    for (const id of new Set(ids)) {
      this.workpieces.get(id)!.dispose()
      this.trial.workpieces.delete(id)
    }
    for (const workpiece of this.workpieces.values()) workpiece.wakeUp()
    this.configureExperiment(openForPlacement)
    this.stroke.settle()
    this.revision++
    return true
  }

  clear() {
    if (this.disposed || this.draft || this.replay) return
    const { gap } = this.press
    this.checkpoint()
    this.resetExperiment()
    // The fresh bench starts with the ram where it was, so it can be seen returning.
    this.placePlate(gap)
    this.returnPress()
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

  // An open press stays open. Part way down a new head keeps the tip where it is and rises only clear
  // of anything beneath it. Undefined when even the fully open position would not clear.
  private headTip(head: PressHead, measure = occupiedBounds) {
    const { depth, footprint: [halfX, halfZ] } = pressHeads[head]
    const maxGap = this.experiment ? experimentOpenGap - depth : this.press.maxGap
    let tip = this.press.atTop ? maxGap : Math.min(this.press.gap, maxGap)
    for (const piece of this.workpieces.values()) {
      const { min, max } = boundsFor(piece, measure)
      if (max.x > -halfX && min.x < halfX && max.z > -halfZ && min.z < halfZ) tip = Math.max(tip, max.y + 0.005)
    }
    tip = Math.max(tip, fixtureFloor(this.press.fixture, halfX, halfZ) + 0.005)
    return tip <= maxGap ? tip : undefined
  }

  canFitFixture(fixture: BedFixture, measure = occupiedBounds) {
    if (!this.canSpawn) return false
    // Only a clear bed takes a fixture; anything in its way would be trapped inside it.
    return fixtureBounds(fixture).every(box => [...this.workpieces.values()].every(piece => !boundsFor(piece, measure).intersectsBox(box)))
  }

  setFixture(fixture: BedFixture) {
    if (fixture === this.press.fixture || !this.canFitFixture(fixture)) return
    this.checkpoint()
    this.press.fitFixture(fixture)
    if (this.press.gap < this.press.minGap) this.placePlate(this.press.minGap)
    for (const piece of this.workpieces.values()) piece.wakeUp()
  }

  canFitHead(head: PressHead, measure = occupiedBounds) {
    return this.canSpawn && this.headTip(head, measure) !== undefined
  }

  setHead(head: PressHead) {
    if (head === this.press.head || !this.canFitHead(head)) return
    const tip = this.headTip(head)!
    this.checkpoint()
    this.press.fitHead(head)
    if (this.experiment) this.press.setTravelLimits(this.press.requestedMinGap, this.openGap)
    this.placePlate(tip)
    this.contactLoad = 0
    for (const piece of this.workpieces.values()) piece.wakeUp()
  }

  // Check at the start of the stroke, after objects have had a chance to roll or settle.
  private strokeLimit(measure = occupiedBounds) {
    let limit: number | undefined
    let overlaps = false
    for (const piece of this.workpieces.values()) {
      const { min, max } = measure(piece)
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

  private replaceTrial(specimen: Specimen, experiment: boolean, settings: Pick<PressController, 'speed' | 'maxForce' | 'head' | 'fixture'> = this.press) {
    if (this.disposed) return

    const next = createTrial(specimen)
    let plateY: number
    try {
      next.controller.setSpeed(settings.speed)
      next.controller.setMaxForce(settings.maxForce)
      next.controller.fitHead(settings.head)
      // A specimen test settles on the plain bed.
      if (experiment) next.controller.fitFixture(settings.fixture)
      this.configureSolver(next.world)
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
    if (this.replay) this.simulationSpeed = this.replay.speed
    this.replay = this.recording = undefined
    this.plateY = plateY
    disposeTrial(previous)
    this.experiment = false
    if (experiment || next.workpieces.size > 1) this.configureExperiment(true)
    this.revision++
    this.stroke.reset()
    this.clock.discardPendingTime()
    this.referenceHeight = undefined
    this.contactLoad = 0
    this.clock.resetMetrics()
  }

  move(command: PressCommand) {
    if (this.draft || this.replay) return
    if (command !== 'stop' && this.press.command === 'stop') {
      // A crush starts when the press leaves the top; lowering again part way down continues it.
      const recording = this.recording
      const scene = this.checkpoint()
      this.recording = scene && command === 'lower' && (!recording || this.press.atTop)
        ? { scene, start: this.steps, inputs: [] }
        : recording
    }
    this.input(() => this.drive(command))
  }

  private drive(command: PressCommand) {
    this.stroke.manual()
    if (command === 'lower') this.referenceHeight ??= this.height
    if (this.experiment && command === 'lower') {
      // Small flat pieces need travel below the standard bottom stop.
      let gap = closedGap
      for (const piece of this.workpieces.values()) {
        const { definition } = piece
        if (definition.representation !== 'rigid' || !definition.material.fracture) continue
        const { min, max } = occupiedBounds(piece)
        // A narrow tool can reach a low surface inside the object's bounds,
        // such as the floor of a cup. A laptop's display gives way to its low deck under any head.
        const reachesFloor = definition.geometry === 'laptop' || (definition.geometry === 'mug' && this.press.head !== 'flat')
        // Shards of a thin plate lie flat, even if another stands on edge or fell to the floor.
        const flatShards = piece.fragments && definition.dimensions.height < closedGap * 1.5
        if ((!reachesFloor && !flatShards && (max.y > closedGap * 1.5 || min.y < -0.01)) || max.y < 0 || min.x > plateHalfWidth || max.x < -plateHalfWidth ||
            min.z > 1 || max.z < -1) continue
        const lowest = definition.geometry === 'laptop' && this.press.head === 'flat'
          ? laptopFlatGap * (definition.size?.factor ?? 1) : definition.press?.minGap
        gap = Math.min(gap, lowest ?? closedGap)
      }
      this.press.setTravelLimits(gap, this.press.maxGap)
    }
    this.press.move(command)
  }

  setSpeed(speed: number) {
    this.input(() => this.press.setSpeed(speed))
  }

  setMaxForce(force: number) {
    this.input(() => {
      this.press.setMaxForce(force)
      this.stroke.hold()
    })
  }

  setSimulationSpeed(speed: SimulationSpeed) {
    if (speed === this.simulationSpeed) return
    this.simulationSpeed = speed
    this.clock.resetMetrics()
  }

  // The session owns these settings; a replaced world starts with its own.
  private configureSolver(world: World) {
    world.timestep = fixedStep / this.substeps
    world.numSolverIterations = this.solverIterations
  }

  setSubsteps(substeps: Substeps) {
    this.substeps = substeps
    this.configureSolver(this.trial.world)
    this.clock.resetMetrics()
  }

  setSolverIterations(iterations: SolverIterations) {
    this.solverIterations = iterations
    this.configureSolver(this.trial.world)
    this.clock.resetMetrics()
  }

  resetPress() {
    if (this.disposed || this.draft || this.replay) return
    this.checkpoint()
    this.returnPress()
    this.clock.discardPendingTime()
    this.contactLoad = 0
    this.referenceHeight = undefined
    for (const piece of this.workpieces.values()) piece.wakeUp()
  }

  private returnPress() {
    this.move('stop')
    if (!this.press.atTop) this.press.home()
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
    this.stroke.start(this.press)
  }

  // Recovery untangles a shell while the platen folds or holds it. Elsewhere it can keep fighting
  // a crossing it cannot resolve, which shows as endless vibration, so it only runs under contact.
  private updateShellContacts() {
    const { world } = this.trial
    const loadGap = this.press.gap - 0.03
    let shells = 0
    let loaded = false
    for (const { definition, surface } of this.workpieces.values()) {
      if (definition.representation !== 'thin-shell' || !definition.crossingRecovery) continue
      if (!surface) continue
      shells++
      if (surface.maxY >= loadGap) loaded = true
    }
    const mode = !loaded ? 'idle' : shells > 1 ? 'crowded' : 'single'
    const previous = this.shellContacts
    if (previous?.world === world && previous.mode === mode) return
    // Predict one tick of nominal platen travel when several shells can fold together.
    // The usual 20 mm margin generates many speculative contacts between nearby folds.
    world.integrationParameters.normalizedPredictionDistance = mode === 'crowded'
      ? pressSettings.speed.initial * fixedStep
      : 0.02
    setCrossingRecovery(world, loaded)
    this.shellContacts = { world, mode }
  }

  // Contacts give in proportion to a body's weight. A thin plate is too light for the ram: loaded
  // plates sink into each other instead of breaking.
  private updateRigidContacts() {
    const { world } = this.trial
    const stiff = [...this.workpieces.values()].some(({ definition }) => definition.id === 'tile')
    if (this.rigidContacts?.world === world && this.rigidContacts.stiff === stiff) return
    world.integrationParameters.contact_natural_frequency = stiff ? 120 : 30
    // Soft bodies multiply the same frequency. Keep theirs.
    world.integrationParameters.softBodiesContactStiffening = stiff ? 1 : 4
    this.rigidContacts = { world, stiff }
  }

  private step() {
    this.updateReplay()
    this.steps++
    this.updateRigidContacts()
    this.updateShellContacts()
    const { singleLoad, changed } = stepCompression(this.trial, this.events, this.substeps)
    this.debris.observe(this.workpieces.values(), this.press.command !== 'stop' || this.cycleActive)
    this.contactLoad = singleLoad
    this.revision += changed
    // One crack a frame, or objects touched together would stall it.
    if (this.steps % 2 && [...this.workpieces.values()].some(workpiece => workpiece.crackAhead())) this.revision++
    for (const workpiece of this.workpieces.values()) {
      workpiece.updateBuckling()
      if (this.press.command !== 'stop' || workpiece.awake) workpiece.updateApple()
    }
    this.sounds.observeMotion(this.workpieces.values(), fixedStep)

    this.stroke.step(this.press)
    this.press.measureThrust()
  }

  advance(delta: number) {
    if (this.disposed) return 0
    const replaying = this.replaying
    this.updateReplay()
    // The last playback tick belongs to the replay, not the restored pile.
    if (replaying && !this.replaying) return 0
    const simulated = this.clock.advance(delta, this.simulationSpeed, () => this.running, () => this.step())
    if (!simulated) return 0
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

  snapshot() {
    // Every head and fixture is checked against every piece, and a broken piece has thousands of points to measure.
    const measured = new Map<WorkpieceInstance, Box3>()
    const measure = (piece: WorkpieceInstance) => {
      let box = measured.get(piece)
      if (!box) measured.set(piece, box = occupiedBounds(piece))
      return box
    }
    const height = this.height
    const reference = this.referenceHeight ?? height
    const compression = height !== undefined && reference !== undefined && reference > 0
      ? 100 * Math.max(0, 1 - height / reference)
      : undefined
    return {
      ...this.clock.snapshot(this.running),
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
      soiled: this.residue.juice.length + this.residue.dust.length > 0,
      experiment: this.experiment,
      canSpawn: this.canSpawn,
      canUndo: this.history.canUndo, canRedo: this.history.canRedo,
      canReplay: this.canReplay, replaying: this.replaying,
      placing: Boolean(this.draft),
      specimen: this.specimen,
      cycleActive: this.cycleActive,
      canStartCycle: this.experiment
        ? this.press.atTop && this.strokeLimit(measure) !== undefined
        : Boolean(this.workpiece?.definition.press?.cycle),
      command: this.press.command,
      speed: this.press.speed,
      maxForce: this.press.maxForce,
      head: this.press.head,
      fittableHeads: pressHeadIds.filter(head => this.canFitHead(head, measure)),
      fixture: this.press.fixture,
      fittableFixtures: bedFixtureIds.filter(fixture => this.canFitFixture(fixture, measure)),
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
