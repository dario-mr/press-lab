import type { Box3 } from 'three'
import { EventQueue } from '@dimforge/rapier3d-compat'
import { SimulationClock, type SimulationSpeed } from './SimulationClock'
import { ContactPolicy, type SolverIterations, type Substeps } from './ContactPolicy'
import { DebrisMonitor } from './DebrisMonitor'
import { PlacementController } from './PlacementController'
import { ChallengeAttempt } from './ChallengeAttempt'
import { PressCycle } from './PressCycle'
import { ReplayController } from './ReplayController'
import { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { defaultWorkpiece, findWorkpiece, scaledWorkpiece, smallClay, workpieceDefinitions, type WorkpieceDefinition, type WorkpieceId, type WorkpiecePose } from '../objects/workpieceDefinitions'
import { contactSkin, findPlacement, occupiedBounds, overBed, type Placement } from './placement'
import { isPaint } from '../objects/paintTubes'
import { liquidShows, runLiquid } from './bedLiquid'
import { paintShows, spreadPaint, squeezePaint } from './bedPaint'
import { bedFixtureIds, fixtureBounds, fixtureFloor, type BedFixture } from './bedFixtures'
import { boundsFor, createPlacementDraft, liftOverSupports, lowerOntoSupport, validatePlacement, type PlacementDraft } from './placementDraft'
import { closedGap, pressSettings, toolClearance, type PressCommand, type PressController } from './PressController'
import { captureScene, restoreScene, SceneHistory, type SceneState } from './sceneState'
import { stepCompression } from './compression'
import { SoundMonitor, type MachineSound } from './soundEvents'
import { pressHeadIds, pressHeads, type PressHead } from './pressHeads'
import { fixedStep, openPlateY, plateHalfHeight } from './rig.mjs'
import { cleanResidue, createTrial, disposeTrial, settleSteps, spawnStack, type Specimen } from './trial'
import type { SharedScene } from './sharedScene'

const experimentOpenGap = 1.98

export class PressSimulation {
  private challenge?: {
    sandbox: SceneState
    speed: SimulationSpeed
    recording: ReplayController['recording']
    initial: SceneState
    attempt: ChallengeAttempt
  }
  private trial: ReturnType<typeof createTrial>
  private readonly events: EventQueue
  private experiment = false
  private revision = 0
  private edits = 0
  private readonly history = new SceneHistory()
  private readonly stroke = new PressCycle()
  private readonly clock = new SimulationClock()
  private readonly debris = new DebrisMonitor()
  private readonly contacts = new ContactPolicy()
  private readonly replay = new ReplayController()
  private readonly placements: PlacementController = new PlacementController(this, () => this.clock.discardPendingTime())
  private simulationSpeed: SimulationSpeed = 1
  private referenceHeight?: number
  private disposed = false
  private sounds = new SoundMonitor()
  private steps = 0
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
    this.contacts.configure(next.world)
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

  loadScene(scene: SceneState, { settled = false, preset }: { settled?: boolean; preset?: string } = {}) {
    if (!this.canSpawn) return false
    const before = this.saveScene()
    this.restore(scene)
    this.trial.preset = preset
    if (settled) this.stroke.reset()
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
  loadSharedScene(scene: SharedScene, { settle = false, preset }: { settle?: boolean; preset?: string } = {}) {
    if (!this.canSpawn) return false
    const before = this.saveScene()
    const recording = this.replay.recording
    try {
      this.buildSetup(scene, settle, preset)
    } catch (error) {
      this.restore(before)
      this.replay.reinstate(recording)
      throw error
    }
    this.remember(before, recording)
    return true
  }

  private buildSetup(scene: SharedScene, settle: boolean, preset?: string) {
    this.replaceTrial('empty', true, { ...scene, maxForce: scene.force })
    this.trial.preset = preset
    for (const { id, scale, pose } of scene.pieces) {
      this.addWorkpiece(scaledWorkpiece(workpieceDefinitions[id], scale), pose)
    }
    if (settle) {
      // Settle the meshes the first stroke will use. Swapping them later wakes the stack.
      this.prepareMeshes()
      // Resolve contacts before the first preset frame, without advancing the display clock.
      // Bound the work in case a future stack never comes to rest.
      for (let i = 0; i < settleSteps * 3 && this.running; i++) this.step()
      this.refreshGeometry()
      this.sounds.drain()
    }
  }

  startChallenge(id: string, scene: SharedScene, baked?: SceneState) {
    if (!this.canSpawn) return false
    const sandbox = this.saveScene()
    const recording = this.replay.recording
    try {
      if (baked) {
        this.restore(baked)
        this.trial.preset = id
      } else {
        this.buildSetup(scene, true, id)
      }
      const initial = this.saveScene()
      const attempt = new ChallengeAttempt(id, this)
      this.challenge = { sandbox, recording, speed: this.simulationSpeed, initial, attempt }
      this.replay.recording = undefined
      this.stroke.reset()
      this.edits++
      return true
    } catch (error) {
      this.restore(sandbox)
      this.replay.reinstate(recording)
      throw error
    }
  }

  retryChallenge() {
    const challenge = this.challenge
    if (!challenge) return
    this.stopReplay()
    this.restore(challenge.initial)
    this.stroke.reset()
    this.replay.recording = undefined
    challenge.attempt = new ChallengeAttempt(challenge.attempt.id, this)
    this.edits++
  }

  exitChallenge() {
    const challenge = this.challenge
    if (!challenge) return
    this.stopReplay()
    this.restore(challenge.sandbox)
    this.setSimulationSpeed(challenge.speed)
    this.replay.reinstate(challenge.recording)
    this.challenge = undefined
    this.edits++
  }

  travelHistory(direction: 'undo' | 'redo') {
    if (!this.canSpawn) return
    this.history.step(direction, this.trial, this.replay.recording, ({ scene, recording }) => {
      this.restore(scene)
      this.replay.reinstate(recording)
      this.edits++
    })
  }

  private remember(before: SceneState, recording?: ReplayController['recording']) {
    this.edits++
    this.history.record(before, recording)
    this.replay.recording = undefined
    this.revision++
  }

  private checkpoint() {
    if (!this.experiment) return
    const scene = this.saveScene()
    if (!this.challenge) this.remember(scene)
    return scene
  }

  predictFracture(index: number) {
    this.challenge?.attempt.predict(index)
  }

  get challengeProgress() {
    const attempt = this.challenge?.attempt
    return attempt && { ...attempt.progress, result: attempt.result, score: attempt.score, checking: attempt.checking }
  }

  /** The object that lost the challenge. A replay names it only once it reaches that moment. */
  get failedPiece() {
    const failure = this.challenge?.attempt.progress.failure
    const { position = 0, decisive = 0 } = this.replay.timeline ?? {}
    return failure?.index !== undefined && position >= decisive ? [...this.workpieces.values()][failure.index] : undefined
  }

  get canReplay() {
    // Residual motion after release can block placement, but a replay saves the whole moving world.
    return (!this.challenge || !!this.challenge.attempt.result) && !!this.replay.recording && !this.disposed && !this.placement && !this.replaying &&
      !this.cycleActive && this.press.command === 'stop'
  }
  get replaying() { return this.replay.playing }

  /** Keep the last frame available until the user explicitly exits replay. */
  startReplay(rate: SimulationSpeed | 'auto' = 'auto', follow = false) {
    const { recording } = this.replay
    if (!recording || !this.canReplay) return
    const end = this.saveScene()
    this.restore(recording.scene)
    this.replay.play(recording, end, this.simulationSpeed, rate === 'auto', follow && recording.fracture !== undefined)
    if (rate !== 'auto') this.setSimulationSpeed(rate)
  }

  stopReplay() {
    const replay = this.replay.stop()
    if (!replay) return
    this.restore(replay.end)
    this.setSimulationSpeed(replay.speed)
  }

  get replayPaused() { return this.replay.paused }
  get seeking() { return this.replay.seeking }
  get followingFragment() { return this.replay.following }

  configureReplay(options: Parameters<ReplayController['configure']>[0]) {
    if (options.paused === false && this.replay.finished && !this.seeking) this.seekReplay(0)
    this.replay.configure(options)
  }

  seekReplay(step: number) {
    if (!this.replaying) return
    this.clock.discardPendingTime()
    this.replay.seek(step)
  }

  get specimen() { return this.trial.specimen }
  /** Fixed-step time for mechanical motion, including slow playback. */
  get elapsedSeconds() { return (this.replay.tick ?? this.steps) * fixedStep }

  get timeScale() { return this.replay.rate(this.simulationSpeed) }
  get workpieces(): ReadonlyMap<number, WorkpieceInstance> { return this.trial.workpieces }
  get residue() { return this.trial.residue }
  get workpiece() { return this.workpieces.size === 1 ? this.workpieces.values().next().value : undefined }
  // A pending link must yield to edits, including press settings that leave meshes unchanged.
  get editRevision() { return this.edits }
  get sceneRevision() { return this.revision }
  get placement() { return this.placements.draft }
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
    if (this.disposed || this.placement) return false
    if (this.replaying) return !this.replay.paused && !this.replay.finished
    if (this.challenge?.attempt.result) return false
    return this.residue.pours.length > 0 || this.residue.liquid?.flowing || this.residue.floorLiquid?.some(p => p.flowing) || this.residue.paint?.flowing || !!this.residue.paint?.falling?.length || this.cycleActive || this.stroke.settling || this.press.command !== 'stop' ||
      this.debris.hasMotion(this.workpieces.values())
  }

  private get height() { return this.experiment ? undefined : this.workpiece?.height }

  get canSpawn() {
    // Objects can be arranged wherever the press has stopped; placements must fit below its plate.
    return !this.challenge && !this.disposed && !this.placement && !this.replaying && !this.cycleActive && this.press.command === 'stop' && this.press.stopped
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

  private finishEdit(instance: WorkpieceInstance, setDown = true) {
    this.configureExperiment(true)
    this.stroke.reset()
    this.stroke.settle()
    this.revision++
    this.sounds.placed(instance, setDown)
  }

  beginCataloguePlacement(id: WorkpieceId) {
    return this.placements.beginCatalogue(id)
  }

  beginPlacement(target: number | WorkpieceId, at?: { x: number; z: number }, orientation?: WorkpiecePose['orientation']) {
    return this.placements.begin(target, at, orientation)
  }

  beginResize(id: number) {
    return this.placements.beginResize(id)
  }

  beginGroupMove(anchor: number, ids: readonly number[]) {
    return this.placements.beginGroupMove(anchor, ids)
  }

  duplicateGroup(ids: readonly number[]) {
    const copies = this.placements.findGroupCopies(ids)
    if (!copies) return
    const before = this.saveScene()
    try {
      const added = copies.map(({ definition, pose }) => this.addWorkpiece(definition, pose).id)
      this.remember(before)
      return added
    } catch (error) {
      this.restore(before)
      throw error
    }
  }

  /** Copy an object beside itself, or open a draft for the user to place where nothing nearby fits. */
  duplicatePlacement(source: WorkpieceInstance) {
    const copy = this.placements.beginCopy(source)
    if (!copy) return
    const instance = copy.pose && this.applyPlacement(copy.draft, copy.pose)
    return instance ? { instance } : { draft: copy.draft }
  }

  validateDraft(draft: PlacementDraft, pose: WorkpiecePose, factor = 1) {
    return !this.placementIssue(draft, pose, factor)
  }

  placementIssue(draft: PlacementDraft, pose: WorkpiecePose, factor = 1) {
    return this.placements.issue(draft, pose, factor)
  }

  alignDraft(draft: PlacementDraft, pose: WorkpiecePose) {
    return this.placements.align(draft, pose)
  }

  applyPlacement(draft: PlacementDraft, pose: WorkpiecePose, factor = 1) {
    if (!this.validateDraft(draft, pose, factor)) return
    let instance = draft.source
    if (instance && draft.resizeCenter && factor === 1) {
      this.placements.close()
      return instance
    }
    const before = this.experiment && this.saveScene()
    if (instance) {
      // Let go in the air, an object only sounds when it lands. A valid pose with something just below it is set down.
      const below = { ...pose, position: { ...pose.position, y: pose.position.y - 0.03 } }
      const setDown = !this.validateDraft(draft, below, factor)
      if (!this.placements.moveSource(draft, instance, pose, factor)) return
      this.trial.world.propagateModifiedBodyPositionsToColliders()
      for (const workpiece of this.workpieces.values()) workpiece.wakeUp()
      this.finishEdit(instance, setDown)
    } else {
      instance = this.addWorkpiece(draft.definition, pose)
    }
    if (before) this.remember(before)
    this.placements.close()
    return instance
  }

  rotateBy(id: number, axis: 'x' | 'y' | 'z', degrees: number) {
    if (!Number.isFinite(degrees) || degrees % 360 === 0) return false
    const draft = this.beginPlacement(id)
    if (!draft) return false
    if (this.applyPlacement(draft, this.placements.turn(draft, axis, degrees))) return true
    this.placements.close()
    return false
  }

  cancelPlacement(draft: PlacementDraft) {
    if (this.placement === draft) this.placements.close()
  }

  restoreDamaged(id: number) {
    const source = this.workpieces.get(id)
    if (!this.canSpawn || !source?.damaged) return
    const placed = source.lastPlacement
    // Validate the fresh geometry, ignoring only the object being replaced.
    const draft = createPlacementDraft(source.definition, placed)
    const others = [...this.workpieces.values()].filter(piece => piece !== source)
    // It may have been let go in the air, or have lost its support since. Set it down instead of dropping it again.
    const landed = liftOverSupports(draft, lowerOntoSupport(draft, placed, others, this.bed), others, this.bed)
    const pose = [landed, placed].find(candidate =>
      candidate.position.y <= placed.position.y && validatePlacement(draft, candidate, this.press, others))
    if (!pose) return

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
    if (this.challenge || this.disposed || this.placement || this.replaying) return false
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

  get soiled() {
    const { juice, dust, marks, paint, pours, liquid } = this.residue
    if (juice.length || dust.length || marks.length || pours.length || paint && paintShows(paint) || liquid && liquidShows(liquid) || this.residue.floorLiquid?.some(liquidShows)) return true
    for (const piece of this.workpieces.values()) if (piece.yolk || piece.fragments?.some(f => f.pickup)) return true
    return false
  }

  clean() {
    if (!this.canSpawn || !this.soiled) return
    this.checkpoint()
    this.trial.residue = cleanResidue()
    for (const piece of this.workpieces.values()) {
      piece.yolk = undefined
      for (const shard of piece.fragments ?? []) {
        shard.rub = undefined
        if (shard.pickup?.wet && piece.definition.representation === 'rigid') {
          const { material } = piece.definition
          shard.collider.setFriction(material.fracture?.fragmentFriction ?? material.friction)
        }
        shard.pickup = undefined
      }
    }
  }

  clear() {
    if (this.challenge || this.disposed || this.placement || this.replaying) return
    const { gap } = this.press
    this.checkpoint()
    this.resetExperiment()
    // The fresh bench starts with the ram where it was, so it can be seen returning.
    this.placePlate(gap)
    this.returnPress()
  }

  resetExperiment() {
    if (this.challenge) return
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
      if (max.x > -halfX && min.x < halfX && max.z > -halfZ && min.z < halfZ) tip = Math.max(tip, max.y + toolClearance)
    }
    tip = Math.max(tip, fixtureFloor(this.press.fixture, halfX, halfZ) + toolClearance)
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
      if (!overBed(measure(piece))) continue
      overlaps = true
      const clearance = piece.definition.press?.minGap
      if (clearance !== undefined) limit = Math.max(limit ?? clearance, clearance)
    }
    return overlaps ? limit ?? closedGap : undefined
  }

  reset(specimen?: Specimen) {
    if (this.challenge) return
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
      this.contacts.configure(next.world)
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
    this.placements.close()
    this.simulationSpeed = this.replay.stop()?.speed ?? this.simulationSpeed
    this.replay.recording = undefined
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
    if (this.challenge?.attempt.result || this.placement || this.replaying) return
    const prediction = this.challenge?.attempt.progress.prediction
    if (prediction && prediction.selected === undefined && command !== 'stop') return
    if (command !== 'stop' && this.press.command === 'stop') {
      // A challenge records the whole attempt, even if the ram returns to the top.
      const { recording } = this.replay
      const scene = this.checkpoint()
      if (scene && command === 'lower' && (!recording || (!this.challenge && this.press.atTop))) this.replay.record(scene, this.steps)
      else {
        this.replay.recording = recording
        if (recording && scene) {
          const restoreIdle = WorkpieceInstance.captureIdle(scene.pieces)
          if (restoreIdle) this.replay.recordInput(() => restoreIdle(this.workpieces.values()))
        }
      }
    }
    // Count live transitions only. Replay applies recorded drive calls directly.
    if (this.challenge && command === 'lower' && this.press.command !== 'lower') this.challenge.attempt.downstrokes++
    this.replay.input(() => this.drive(command))
  }

  // Choose meshes before contact so replay makes the same choice at any playback speed.
  // Count shells and clay separately. They have different costs under the flat head.
  private prepareMeshes() {
    if (!this.press.atTop) return
    const shells: WorkpieceInstance[] = []
    const clay: WorkpieceInstance[] = []
    for (const piece of this.workpieces.values()) {
      const { definition, surface } = piece
      if (!surface || surface.maxY >= this.press.gap - 0.03) continue
      if (definition.representation === 'thin-shell' && definition.compact) {
        if (overBed(occupiedBounds(piece))) shells.push(piece)
      } else if (smallClay(definition)) {
        if (overBed(occupiedBounds(piece))) clay.push(piece)
      }
    }
    for (const group of [shells, clay]) {
      const compact = this.press.head === 'flat' && group.length >= 3
      for (const piece of group) if (piece.prepareMesh(compact)) this.revision++
    }
  }

  private drive(command: PressCommand) {
    this.stroke.manual()
    if (command === 'lower') this.referenceHeight ??= this.height
    if (this.experiment && command === 'lower') {
      this.prepareMeshes()
      // Small flat pieces need travel below the standard bottom stop.
      let gap = closedGap
      for (const piece of this.workpieces.values()) {
        const { definition } = piece
        if (definition.representation === 'rigid' ? !definition.material.fracture : !definition.press?.hollowFor) continue
        const box = occupiedBounds(piece)
        const { minGap = closedGap, flatMinGap = minGap, hollowFor } = definition.press ?? {}
        const flat = this.press.head === 'flat'
        const reachesFloor = hollowFor === 'any head' || (hollowFor === 'narrow heads' && !flat)
        // Shards of a thin plate lie flat, even if another stands on edge or fell to the floor.
        const flatShards = piece.fragments && definition.dimensions.height < closedGap * 1.5
        if (box.max.y < 0 || !overBed(box)) continue
        if (!reachesFloor && !flatShards && (box.max.y > closedGap * 1.5 || box.min.y < -0.01)) continue
        gap = Math.min(gap, flat ? flatMinGap : minGap)
      }
      this.press.setTravelLimits(gap, this.press.maxGap)
    }
    this.press.move(command)
  }

  setSpeed(speed: number) {
    if (this.challenge) return
    const previous = this.press.speed
    this.replay.input(() => this.press.setSpeed(speed))
    if (previous !== this.press.speed) this.edits++
  }

  setMaxForce(force: number) {
    if (this.challenge) return
    const previous = this.press.maxForce
    this.replay.input(() => {
      this.press.setMaxForce(force)
      this.stroke.hold()
    })
    if (previous !== this.press.maxForce) this.edits++
  }

  setSimulationSpeed(speed: SimulationSpeed) {
    if (speed === this.simulationSpeed) return
    this.simulationSpeed = speed
    this.clock.resetMetrics()
  }

  setSubsteps(substeps: Substeps) {
    this.contacts.substeps = substeps
    this.contacts.configure(this.trial.world)
    this.clock.resetMetrics()
  }

  setSolverIterations(iterations: SolverIterations) {
    this.contacts.solverIterations = iterations
    this.contacts.configure(this.trial.world)
    this.clock.resetMetrics()
  }

  resetPress() {
    if (this.challenge || this.disposed || this.placement || this.replaying) return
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
    if (this.challenge || this.disposed || this.placement || this.cycleActive || this.press.command !== 'stop') return
    if (this.experiment) {
      if (!this.press.atTop) return
      this.prepareMeshes()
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

  private step() {
    const tick = (this.replay.tick ?? this.steps) + 1
    if (!this.replaying) this.steps = tick
    const recording = this.replay.recording
    const detectContact = !this.replaying && !!recording && recording.contact === undefined && this.press.command === 'lower'
    this.contacts.update(this.trial.world, this.workpieces, this.press)
    const { singleLoad, changed, contact } = stepCompression(this.trial, this.events, this.contacts.substeps, detectContact)
    const pressing = this.press.command !== 'stop' || this.cycleActive
    this.debris.observe(this.workpieces.values(), pressing)
    this.contactLoad = singleLoad
    this.revision += changed
    // One crack a frame, or objects touched together would stall it.
    if (tick % 2 && [...this.workpieces.values()].some(workpiece => workpiece.crackAhead())) this.revision++
    for (const workpiece of this.workpieces.values()) {
      const squeezed = workpiece.surface?.paste ?? 0
      workpiece.update(this.press.command !== 'stop')
      if (isPaint(workpiece.definition.id)) squeezePaint(this.residue, workpiece, squeezed)
    }
    spreadPaint(this.residue, this.press, this.workpieces.values())
    runLiquid(this.residue, this.press, this.workpieces)
    this.sounds.observeMotion(this.workpieces.values(), fixedStep, pressing, this.trial.world)

    this.stroke.step(this.press)
    this.press.measureThrust()
    let decisive = false
    if (this.challenge && !this.replaying) {
      // The soft surface normally refreshes only once per rendered frame.
      for (const piece of this.workpieces.values()) if (piece.surface) piece.synchronise()
      decisive = this.challenge.attempt.step(this)
    }
    if (recording) this.replay.afterStep(detectContact && (contact || this.softContact()), changed > 0, decisive)
  }

  // Rapier exposes no force events for soft bodies. Estimate touch from the skin under the tool.
  private softContact() {
    for (const piece of this.workpieces.values()) if (this.touchesSoftPiece(piece)) return true
    return false
  }

  touchesSoftPiece({ surface, definition }: WorkpieceInstance) {
    if (!surface) return false
    const gap = this.press.gap
    const skin = contactSkin(definition)
    if (surface.maxY + skin < gap) return false
    const [x, z] = pressHeads[this.press.head].footprint
    const points = surface.positions
    for (let i = 0; i < points.length; i += 3) {
      if (points[i + 1] + skin >= gap && Math.abs(points[i]) <= x + skin && Math.abs(points[i + 2]) <= z + skin) return true
    }
    return false
  }

  /** Lets lamps move their wax while everything else rests. Returns whether there are any. */
  flow(seconds: number) {
    let flowing = false
    for (const piece of this.workpieces.values()) flowing = piece.flow(seconds) || flowing
    return flowing
  }

  advance(delta: number) {
    if (this.disposed) return 0
    if (this.seeking) {
      this.replay.prepareSeek(scene => this.restore(scene))
      // Give expensive crushes several display frames to reach the requested tick.
      const deadline = performance.now() + 12
      while (this.seeking && performance.now() < deadline) this.step()
      this.refreshGeometry()
      this.sounds.drain()
      return 0
    }
    const simulated = this.clock.advance(delta, this.timeScale, () => this.running, () => this.step())
    if (!simulated) return 0
    this.refreshGeometry()
    this.sounds.observeSurfaces(this.workpieces.values(), simulated, this.press.command === 'lower')
    return simulated
  }

  /** Sound events produced since the last call, in simulation order. */
  drainSoundEvents() {
    return this.sounds.drain()
  }

  /** Continuous machine sound levels; silent whenever the simulation is not stepping. */
  get machineSound(): MachineSound {
    if (this.disposed || this.seeking || !this.running) return { motor: 0, strain: 0 }
    const velocity = Math.abs(this.trial.plate.linvel().y)
    const press = this.press
    const resisted = press.command === 'lower' && this.plateY - plateHalfHeight > press.minGap + 0.002
    return {
      motor: press.command === 'stop' ? 0 : Math.min(1, velocity / pressSettings.speed.max),
      returning: press.command === 'raise',
      scrape: this.sounds.scrape,
      stress: resisted ? this.sounds.stress : 0,
      timeScale: this.timeScale,
      strain: resisted ? Math.max(0, Math.min(1, press.thrust / press.maxForce)) : 0,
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
      simulationSpeed: this.timeScale,
      timeline: this.replay.timeline,
      substeps: this.contacts.substeps,
      solverIterations: this.contacts.solverIterations,
      height,
      compression,
      gap: this.plateY - plateHalfHeight,
      contactLoad: !this.experiment && this.workpiece?.loadCollider ? this.contactLoad : undefined,
      fragmentCount: Array.from(this.workpieces.values()).reduce((count, item) => count + (item.fragments?.length ?? 0), 0),
      workpieceCount: this.workpieces.size,
      soiled: this.soiled,
      experiment: this.experiment,
      canSpawn: this.canSpawn,
      challenge: this.challengeProgress,
      canUndo: !this.challenge && this.history.canUndo, canRedo: !this.challenge && this.history.canRedo,
      canReplay: this.canReplay, replaying: this.replaying,
      placing: Boolean(this.placement),
      specimen: this.specimen,
      preset: this.trial.preset,
      cycleActive: this.cycleActive,
      canStartCycle: !this.challenge && (this.experiment
        ? this.press.atTop && this.strokeLimit(measure) !== undefined
        : Boolean(this.workpiece?.definition.press?.cycle)),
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
    this.placements.close()
    this.events.free()
    disposeTrial(this.trial)
  }
}
