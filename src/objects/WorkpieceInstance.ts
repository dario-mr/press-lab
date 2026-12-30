import { Apple, deepestContact } from './apple'
import { foldDamage } from './foldDamage'
import type { Collider, World } from '@dimforge/rapier3d-compat'
import { Box3, Matrix4, Quaternion, Vector3 } from 'three'
import { contactFracture, type ToolContact } from './contactFracture'
import { breakCrayon, crayonCell, waxFlow, waxFlowSeconds } from './crayons'
import { flatten } from './cuboidFracture'
import { compressFragment, createFragments, inheritPickup, type RigidFragment } from './fracturePhysics'
import { bendClock } from './alarmClock'
import { clockParts } from './clockModel'
import { cupLevel, squashLamp } from './lavaLamp'
import { LavaWax, looseWax, type WaxState } from './lavaWax'
import { isPulp, melonSqueeze } from './melon'
import { crushToyCar } from './toyCar'
import { Soap, soapCollider, soapFlow, soapFlowSeconds, strays } from './soap'
import { compactWorkpiece, meshesAhead, showsCracks, type WorkpieceDefinition, type WorkpiecePose } from './workpieceDefinitions'
import { createWorkpiecePhysics, rigidCollider, type WorkpiecePhysics } from './workpiecePhysics'
import { pressHeads, type PressHead } from '../simulation/pressHeads'
import { fixedStep } from '../simulation/rig.mjs'

export interface DeformableSurface {
  readonly id: number
  positions: Float32Array
  readonly restPositions: Float32Array
  indices: Uint32Array
  /** Coordinates of the collision skin; particles after it lie inside the body. */
  readonly skin: number
  paste?: number
  folds?: ReturnType<typeof foldDamage>
  revision: number
  minY: number
  maxY: number
}

export type WorkpieceHandles =
  | { readonly kind: 'rigid'; readonly body: number; readonly collider: number }
  | { readonly kind: 'deformable'; readonly body: number; readonly mesh: number }

type Lifecycle = 'spawned' | 'active' | 'fractured' | 'removed' | 'disposed'

type PlasticDefinition = Extract<WorkpieceDefinition, { representation: 'thin-shell' | 'volumetric' }>
const resizeReferences = new WeakMap<PlasticDefinition | Float32Array, { vertices: ArrayLike<number>; anchors: number[]; tolerance: number }>()

function nearRestShape(definition: PlasticDefinition, { positions, restPositions }: DeformableSurface) {
  // Volume skins can have a different vertex order for each generated lattice.
  const key = definition.representation === 'thin-shell' ? definition : restPositions
  let reference = resizeReferences.get(key)
  if (!reference) {
    const vertices = definition.representation === 'thin-shell' ? definition.geometry().vertices : restPositions
    const anchors = [0, 0, 0, 0, 0, 0]
    for (let i = 3; i < vertices.length; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        if (vertices[i + axis] < vertices[anchors[axis] + axis]) anchors[axis] = i
        if (vertices[i + axis] > vertices[anchors[axis + 3] + axis]) anchors[axis + 3] = i
      }
    }
    const { width, height, depth } = definition.dimensions
    reference = { vertices, anchors, tolerance: 0.1 * Math.max(width, height, depth) }
    resizeReferences.set(key, reference)
  }

  const { vertices, anchors, tolerance } = reference
  if (positions.length !== vertices.length) return false
  // Distances to rest-shape extrema detect distortion independent of the object's pose.
  // Local edge strain can be substantial even when a fresh shell has only settled under gravity.
  for (const anchor of anchors) {
    for (let i = 0; i < vertices.length; i += 3) {
      const current = Math.hypot(
        positions[i] - positions[anchor],
        positions[i + 1] - positions[anchor + 1],
        positions[i + 2] - positions[anchor + 2],
      )
      const rest = Math.hypot(
        vertices[i] - vertices[anchor],
        vertices[i + 1] - vertices[anchor + 1],
        vertices[i + 2] - vertices[anchor + 2],
      )
      if (!Number.isFinite(current) || Math.abs(current - rest) > tolerance) return false
    }
  }
  return true
}

let nextInstanceId = 0

function copyPose({ position, orientation }: WorkpiecePose): WorkpiecePose {
  const { x, y, z, w } = orientation
  return { position: { x: position.x, y: position.y, z: position.z }, orientation: { x, y, z, w } }
}

export class WorkpieceInstance {
  readonly id = ++nextInstanceId
  private renderSurface?: DeformableSurface
  private impact?: ToolContact
  private cutDefinition?: WorkpieceDefinition
  get fractureDefinition() { return this.cutDefinition ?? this.definition }

  private readonly shardSeconds = new WeakMap<RigidFragment, number>()
  private rigidFragments?: readonly RigidFragment[]
  private secondsAboveThreshold = 0
  private crackExtent = 0
  private shellBuckled = false
  private compactDefinition?: WorkpieceDefinition
  private placedOrientation?: WorkpiecePose['orientation']

  private constructor(
    private readonly world: World,
    private currentDefinition: WorkpieceDefinition,
    private spawnPose: WorkpiecePose,
    private binding: WorkpiecePhysics | undefined,
    private state: Lifecycle,
    // Manual edits move the replacement point without changing the solver's rest frame.
    // Like the spawn pose, it is an authored pose, never the live one.
    private placement = spawnPose,
  ) {
    if (currentDefinition.id === 'apple') this.apple = new Apple()
    if (currentDefinition.id === 'soap') this.soap = new Soap()
    if (binding && currentDefinition.id === 'lavalamp') this.wax = LavaWax.warm(spawnPose.position)
  }

  static spawn(world: World, definition: WorkpieceDefinition, pose = definition.defaultPose) {
    const placement = copyPose(pose)
    const physics = createWorkpiecePhysics(world, definition, placement)
    const instance = new WorkpieceInstance(world, definition, placement, physics, 'spawned')
    try {
      physics.body.setEnabled(false)
      return instance
    } catch (error) {
      instance.dispose()
      throw error
    }
  }

  static restore(world: World, definition: WorkpieceDefinition, handles: WorkpieceHandles) {
    const physics: WorkpiecePhysics = handles.kind === 'deformable'
      ? { kind: handles.kind, body: world.getSoftBody(handles.body), mesh: handles.mesh }
      : { kind: handles.kind, body: world.getRigidBody(handles.body), collider: world.getCollider(handles.collider) }
    return new WorkpieceInstance(world, definition, definition.defaultPose, physics, 'active')
  }

  // Rapier stores the bodies. Keep the rendering and damage state that
  // lives outside the solver, using stable indices into the fracture tree.
  saveState() {
    const definition = this.fractureDefinition
    const cells = this.rigidFragments && definition.representation === 'rigid'
      ? definition.fracturePattern?.flatMap(flatten) : undefined
    return {
      id: definition.id, scale: definition.size?.factor ?? 1,
      compactLattice: this.compactDefinition?.representation === 'volumetric' ? true : undefined,
      paste: this.surface?.paste,
      folds: this.surface?.folds?.weights.slice(),
      handles: this.handles, rest: this.surface?.restPositions,
      spawnPose: copyPose(this.spawnPose), placement: copyPose(this.placement),
      impact: this.impact, buckled: this.shellBuckled, cracking: this.crackExtent, loadedFor: this.secondsAboveThreshold,
      yolk: this.yolk && { ...this.yolk }, stalk: this.apple?.stalk, brokenFor: this.apple?.brokenFor ?? 0,
      dents: this.soap?.dents,
      wax: this.wax?.save(),
      fragments: this.rigidFragments?.map(shard => ({
        body: shard.body.handle, collider: shard.collider.handle, index: cells!.indexOf(shard.geometry),
        crayon: shard.geometry.crayon,
        rub: shard.rub, pickup: shard.pickup,
        pulp: this.isFruit && shard.compression ? shard.compression.toArray() : undefined,
        crush: shard.crush,
        squash: shard.squash,
        bent: shard.bent, trappedBy: shard.trappedBy?.handle,
        loadedFor: this.shardSeconds.get(shard) || undefined,
      })),
    }
  }

  static fromState(world: World, definition: WorkpieceDefinition, state: ReturnType<WorkpieceInstance['saveState']>) {
    const instance = state.handles ? WorkpieceInstance.restore(world, definition, state.handles)
      : new WorkpieceInstance(world, definition, state.spawnPose, undefined, 'fractured')
    instance.spawnPose = state.spawnPose
    instance.placement = state.placement
    instance.shellBuckled = state.buckled
    // A compact clay lattice has the same surface vertex count as the full one.
    if (state.compactLattice || (definition.representation === 'thin-shell' && definition.compact &&
        state.rest?.length === 3 * definition.compact.vertexCount)) {
      instance.compactDefinition = compactWorkpiece(definition)
    }
    instance.crackExtent = state.cracking
    instance.secondsAboveThreshold = state.loadedFor
    instance.yolk = state.yolk
    if (instance.apple) {
      instance.apple.stalk = state.stalk
      instance.apple.brokenFor = state.brokenFor
    }
    if (instance.soap && state.dents) instance.soap.dents = state.dents
    if (state.wax) instance.wax = new LavaWax(state.wax)
    instance.impact = state.impact
    if (state.fragments) {
      if (!state.impact) throw new Error('Missing fracture contact')
      const cut = contactFracture(definition, state.impact)
      instance.cutDefinition = cut
      const cells = cut.representation === 'rigid' && cut.fracturePattern?.flatMap(flatten)
      instance.rigidFragments = state.fragments.map(({ body, collider, index, crayon, rub, pickup, pulp, crush, squash, bent, trappedBy, loadedFor }) => {
        const geometry = crayon ? crayonCell(crayon, state.scale) : cells && cells[index]
        if (!geometry) throw new Error('Unknown fragment in scene')
        const shard: RigidFragment = { body: world.getRigidBody(body), collider: world.getCollider(collider), geometry, rub, pickup }
        if (pulp) shard.compression = new Matrix4().fromArray(pulp)
        if (crush) crushToyCar(shard, crush, state.scale, true)
        if (squash) squashLamp(shard, squash, state.scale, true)
        if (trappedBy !== undefined) shard.trappedBy = world.getCollider(trappedBy)
        if (bent) bendClock(shard, bent, state.scale, true)
        if (loadedFor) {
          instance.shardSeconds.set(shard, loadedFor)
          if (crayon?.pressed) shard.compression = waxFlow(crayon, loadedFor)
          if (shard.geometry.soap?.dents.at(-1)?.head === 'flat') shard.compression = soapFlow(shard.geometry, state.scale, loadedFor)
        }
        return shard
      })
      instance.restoredFragments = instance.rigidFragments
    }
    if (!state.fragments && instance.crackExtent > 0 && showsCracks(definition)) instance.crackAhead()
    instance.synchronise()
    if (instance.surface) instance.surface.paste = state.paste
    if (instance.surface && state.rest) instance.surface.restPositions.set(state.rest)
    const surface = instance.surface
    if (surface?.folds) {
      surface.folds = foldDamage(surface.restPositions, surface.indices)
      if (state.folds) surface.folds.weights.set(state.folds)
      surface.folds.update(surface.positions)
    }
    return instance
  }

  // Restoring existing debris must not replay its fracture effects.
  restoredFragments?: readonly RigidFragment[]
  // Where a broken egg's yolk settled, so it survives undo and saved scenes.
  yolk?: { x: number; y: number; z: number; flattening: number }
  /** The stalk and the squeezed flesh of an apple. */
  readonly apple?: Apple
  private readonly soap?: Soap
  /** The wax that drifts in a lava lamp while its bottle is whole. */
  wax?: LavaWax

  /** How hard it was squeezed in the last tick, all its pieces together. In newtons. */
  load = 0

  get lastPlacement() { return this.placement }
  get damaged() {
    return this.state === 'fractured' || this.crackExtent > 0 || this.shellBuckled || this.distortedPlastic
  }
  get definition() { return this.currentDefinition }
  get lifecycle() { return this.state }
  get physics() { return this.binding }
  get surface() { return this.renderSurface }
  get crackContact() { return showsCracks(this.definition) ? this.impact : undefined }
  get rindContact() {
    const { definition } = this
    const yields = definition.representation === 'rigid' && definition.material.fracture?.compressionBeforeSplit
    return yields && !this.fragments ? this.impact : undefined
  }
  /** The marks on a bar of soap, or on the bar that its pieces come from. */
  get dents() { return this.fragments ? this.impact?.dents : this.soap?.dents }
  get cracking() { return this.crackExtent }
  get fracturePolicy() {
    return this.definition.representation === 'rigid' ? this.definition.fracturePolicy : undefined
  }
  get fragments() { return this.rigidFragments }

  get awake() {
    if (this.rigidFragments) return this.rigidFragments.some(({ body }) => !body.isSleeping())
    return this.state === 'active' && this.binding !== undefined && !this.binding.body.isSleeping()
  }

  wakeUp() {
    this.binding?.body.wakeUp()
    for (const { body } of this.rigidFragments ?? []) body.wakeUp()
  }

  get loadCollider() {
    const physics = this.binding
    const definition = this.definition
    if (physics?.kind !== 'rigid' || definition.representation !== 'rigid') return
    if (definition.press?.measureContactLoad || definition.material.fracture) return physics.collider
  }

  get handles(): WorkpieceHandles | undefined {
    const physics = this.binding
    if (physics?.kind === 'deformable') return { kind: physics.kind, body: physics.body.handle, mesh: physics.mesh }
    if (physics) return { kind: physics.kind, body: physics.body.handle, collider: physics.collider.handle }
  }

  get pose(): WorkpiecePose | undefined {
    const physics = this.binding
    if (physics?.kind === 'rigid') return { position: physics.body.translation(), orientation: physics.body.rotation() }
    if (physics) {
      const proxy = physics.body.clusterProxy(0)?.rotation()
      const orientation = this.placedOrientation ?? (proxy
        ? new Quaternion().copy(proxy).multiply(new Quaternion().copy(this.spawnPose.orientation)).normalize()
        : this.spawnPose.orientation)
      return { position: physics.body.centerOfMass(), orientation }
    }
  }

  /**
   * The pose that authors a fresh copy where this object stands. The live pose of a soft body is
   * its centre of mass, while new ones are authored about the origin of their geometry.
   */
  get authoredPose(): WorkpiecePose | undefined {
    const { pose, surface } = this
    if (!pose || !surface) return pose
    const { positions, restPositions } = surface
    const turn = new Quaternion().copy(pose.orientation)
    const point = new Vector3()
    const fresh = new Box3()
    for (let i = 0; i < restPositions.length; i += 3) {
      fresh.expandByPoint(point.fromArray(restPositions, i).applyQuaternion(turn))
    }
    const now = new Box3().setFromArray(positions)
    const position = now.getCenter(new Vector3()).sub(fresh.getCenter(point))
    // A crushed object has lost height, but its replacement stands on the same support.
    position.y = now.min.y - fresh.min.y
    return { position, orientation: pose.orientation }
  }

  private get compressedHeight() {
    const definition = this.definition
    const limit = definition.representation === 'rigid' ? definition.material.fracture?.compressionBeforeSplit : undefined
    return definition.dimensions.height * (1 - (limit ?? 0) * this.crackExtent)
  }

  private compressFruit(collider: Collider) {
    const definition = this.definition
    if (definition.representation !== 'rigid') return
    const height = this.compressedHeight
    if (definition.geometry === 'sphere') collider.setRadius(height / 2)
    // Keep the apple's shaped shoulders and circular foot as it shortens.
    else collider.setShape(definition.collider({ ...definition.dimensions, height }))
  }

  get height() {
    const surface = this.renderSurface
    if (surface) return surface.maxY - surface.minY
    if (this.binding?.kind === 'rigid') {
      return this.compressedHeight
    }
  }

  get canResize() {
    return this.state === 'active' && !this.distortedPlastic
  }

  private get distortedPlastic() {
    const definition = this.compactDefinition ?? this.definition
    const { surface } = this
    return (definition.representation === 'thin-shell' || definition.representation === 'volumetric')
      && Boolean(definition.material.plasticity)
      && (!surface || !nearRestShape(definition, surface))
  }

  /** Change the collision mesh only before loading an intact, stationary piece. */
  prepareMesh(compact: boolean) {
    const physics = this.binding
    if (Boolean(this.compactDefinition) === compact || physics?.kind !== 'deformable') return false
    if (this.shellBuckled || !this.canResize || this.damage?.maxPlasticStrain) return false
    if (physics.body.particleVelocities().some(v => Math.abs(v) > 0.02)) return false
    const definition = compact ? compactWorkpiece(this.definition) : this.definition
    const pose = this.authoredPose
    if (!definition || !pose || !this.replaceSoftBody(definition, pose)) return false
    // Keep the catalogue definition and the user's last placement for copies and sharing.
    this.compactDefinition = compact ? definition : undefined
    return true
  }

  resize(definition: WorkpieceDefinition, pose: WorkpiecePose) {
    const physics = this.binding
    if (!physics || !this.canResize) return false
    if (physics.kind === 'rigid') {
      if (definition.representation !== 'rigid') return false
      physics.collider.setShape(this.soap ? soapCollider(definition.dimensions, this.soap.dents) : definition.collider(definition.dimensions))
      physics.collider.setMass(definition.mass)
      physics.body.recomputeMassPropertiesFromColliders()
      this.currentDefinition = definition
      this.cutDefinition = undefined
      if (this.crackExtent > 0 && showsCracks(definition)) this.crackAhead()
      if (this.rindContact) this.compressFruit(physics.collider)
      this.reposition(pose)
      return true
    }

    if (!this.replaceSoftBody(definition, pose)) return false
    this.currentDefinition = definition
    this.compactDefinition = undefined
    this.placement = this.spawnPose
    return true
  }

  // Rapier requires rebuilding the rest shape when changing size or mesh density.
  private replaceSoftBody(definition: WorkpieceDefinition, pose: WorkpiecePose) {
    const physics = this.binding
    if (physics?.kind !== 'deformable') return false
    let replacement: WorkpieceInstance | undefined
    try {
      replacement = WorkpieceInstance.spawn(this.world, definition, pose)
      replacement.activate()
      replacement.synchronise()
    } catch {
      replacement?.dispose()
      return false
    }
    const surface = replacement.renderSurface
    this.world.removeSoftBody(physics.body)
    this.binding = replacement.binding
    this.renderSurface = surface
    this.spawnPose = copyPose(pose)
    this.placedOrientation = undefined
    this.shellBuckled = false
    replacement.binding = undefined
    replacement.renderSurface = undefined
    return true
  }

  get damage() {
    const physics = this.binding
    if (this.rigidFragments) return { maxPlasticStrain: 0, totalPlasticStrain: 0, fractured: true }
    if (!physics) return
    let maxPlasticStrain = 0
    // The total keeps growing as new edges yield after the peak has stopped changing.
    let totalPlasticStrain = 0
    if (physics.kind === 'deformable' && this.definition.behaviours.includes('plastic')) {
      for (let i = 0; i < physics.body.numEdges(); i++) {
        const strain = Math.abs(physics.body.edgePlasticStrain(i))
        maxPlasticStrain = Math.max(maxPlasticStrain, strain)
        totalPlasticStrain += strain
      }
    }
    return { maxPlasticStrain, totalPlasticStrain, fractured: false }
  }

  private updateBuckling() {
    const { definition, binding } = this
    if (this.shellBuckled || definition.representation !== 'thin-shell' || binding?.kind !== 'deformable') return
    const buckling = definition.material.buckling
    if (!buckling || binding.body.isSleeping()) return

    const { body } = binding
    const edges = body.numEdges()
    let yieldedEdges = 0
    for (let i = 0; i < edges; i++) {
      if (Math.abs(body.edgePlasticStrain(i)) < buckling.strain) continue
      // One local contact can dent the wall. Several yielded edges indicate a fold.
      if (++yieldedEdges < 3) continue
      const material = body.material()
      material.edgeSoftness = { ...material.edgeSoftness, naturalFrequency: buckling.edgeFrequency }
      material.bendSoftness = { ...material.bendSoftness, naturalFrequency: buckling.bendFrequency }
      material.edgePlasticYield = buckling.yield
      body.setMaterial(material)
      this.shellBuckled = true
      break
    }
  }

  private get isFruit() { return this.definition.id === 'melon' || this.definition.id === 'apple' }

  /** How the last pieces of a fruit compact: in how many ticks, how much wider each makes them, and how much firmer. */
  private compaction({ geometry }: RigidFragment) {
    if (!this.isFruit || geometry.children) return
    if (this.definition.id === 'apple') return { steps: 4, wide: 1.035, firmer: 1 }
    // Flesh gives way to mush, while rind cracks sooner than it thins.
    return isPulp(geometry, this.definition.size?.factor ?? 1) ? { steps: 5, wide: 1.02, firmer: 1.7 } : { steps: 2, wide: 1.01, firmer: 3 }
  }

  canLoadShard(shard: RigidFragment) {
    const { children, crayon, toyCar, lamp, clock } = shard.geometry
    const pulp = this.compaction(shard)
    if (pulp) return (this.shardSeconds.get(shard) ?? 0) < pulp.steps * fixedStep
    if (crayon?.pressed) return (this.shardSeconds.get(shard) ?? 0) < waxFlowSeconds
    return !!(children || crayon || toyCar?.hulls || lamp || clock && clockParts[clock.piece].bends)
  }

  /** Load a loose piece, under this head if one touches it. It splits once it has carried enough for long enough. */
  splitShard(shard: RigidFragment, force: number, head?: PressHead, seconds = Infinity, tip?: Vector3, tool = head) {
    const { fractureDefinition: definition, rigidFragments: pieces, fracturePolicy: policy } = this
    const { children, volume, crayon } = shard.geometry
    if (!pieces?.includes(shard) || !this.canLoadShard(shard) || definition.representation !== 'rigid') return false
    const scale = definition.size?.factor ?? 1
    const { secondaryForce, secondarySeconds = 0, toughBelow } = definition.material.fracture!
    const broken = { piece: shard, pieces, pattern: definition.fracturePattern!, scale }
    policy?.give?.({ ...broken, head, tip }, force)
    let threshold = policy?.splitForce ? policy.splitForce({ ...broken, head, tip }, secondaryForce) : secondaryForce
    if (threshold && toughBelow) threshold *= Math.sqrt(Math.max(1, toughBelow * scale ** 3 / volume))
    const previous = this.shardSeconds.get(shard) ?? 0
    const pulp = this.compaction(shard)
    if (threshold && pulp) threshold *= pulp.firmer ** Math.round(previous / fixedStep)
    const flows = shard.geometry.soap?.dents.at(-1)?.head === 'flat'
    if (!threshold || force < threshold * scale ** 2) {
      // Plastic compression stays when the plate lifts or the load shifts to a neighbour.
      if (!flows && !pulp && !crayon?.pressed) this.shardSeconds.delete(shard)
      return false
    }
    if (pulp) {
      // The final pieces yield progressively along the current load axis, even
      // if they have tumbled since the previous squeeze. Keep the fruit mass.
      const turn = new Matrix4().makeRotationFromQuaternion(new Quaternion().copy(shard.body.rotation()))
      const squeeze = turn.clone().transpose().multiply(new Matrix4().makeScale(pulp.wide, 0.82, pulp.wide)).multiply(turn)
      if (shard.compression) squeeze.multiply(shard.compression)
      compressFragment(shard, squeeze, definition.material)
      shard.body.setAngularDamping(6)
      shard.body.setLinearDamping(1.6)
      this.shardSeconds.set(shard, previous + fixedStep)
      return false
    }
    const loaded = previous + seconds
    if (crayon?.pressed) {
      const time = Math.min(loaded, waxFlowSeconds)
      this.shardSeconds.set(shard, time)
      compressFragment(shard, waxFlow(crayon, time), definition.material)
      return false
    }
    if (loaded < (flows ? soapFlowSeconds : secondarySeconds)) {
      this.shardSeconds.set(shard, loaded)
      if (flows) compressFragment(shard, soapFlow(shard.geometry, scale, loaded), definition.material)
      return false
    }
    const cuts = children ?? (crayon && tip && tool ? breakCrayon(this.world, shard, tip, tool, scale) : undefined)
    if (!cuts) return false
    const parts = createFragments(this.world, shard.body, cuts, definition.material, shard.geometry, definition.id === 'melon' ? shard.compression : undefined)
    inheritPickup(shard, parts)
    this.world.removeRigidBody(shard.body)
    this.rigidFragments = pieces.flatMap(item => item === shard ? parts : [item])
    const next = policy?.afterSplit?.(this.world, broken, parts)
    if (next) this.splitShard(next, Infinity)
    return true
  }

  observeCompression(force: number, dt: number, contact?: () => ToolContact | undefined) {
    const physics = this.binding
    const definition = this.definition
    if (this.state !== 'active' || physics?.kind !== 'rigid' || definition.representation !== 'rigid') return
    const fracture = definition.material.fracture
    if (!fracture) return
    if (this.soap) return this.dentSoap(this.soap, force, dt, contact)

    // A brief tap leaves no mark. Sustained compression opens seams and
    // permanently weakens the remaining section, even after unloading.
    const threshold = fracture.forceThreshold * (1 - 0.1 * this.crackExtent)
    const settling = this.secondsAboveThreshold > 0
    this.secondsAboveThreshold = Math.max(0, this.secondsAboveThreshold + (force >= threshold ? dt : -dt))
    const previous = this.crackExtent
    const progress = this.secondsAboveThreshold / fracture.sustainedSeconds
    this.crackExtent = Math.min(1, Math.max(this.crackExtent, (progress - 0.15) / 0.85))
    const touch = () => contact?.() ?? {
      head: 'flat', point: [0, 0, 0], rotation: new Quaternion().copy(physics.body.rotation()).invert().toArray(),
    } satisfies ToolContact
    const ahead = meshesAhead(definition)
    const brittle = showsCracks(definition)
    // An unloaded hairline remains in the material. Never replace its cut
    // with a new seed when the tool drifts or comes down a second time.
    const firstLoad = ahead && progress > 0 && !settling && !(brittle && previous > 0)
    const firstCrack = brittle && this.crackExtent > 0 && !this.impact
    if (firstLoad || firstCrack) {
      this.impact = touch()
      this.cutDefinition = undefined
    }
    if (this.apple && this.impact && contact) this.impact = deepestContact(this.impact, contact())
    if (progress < 1 && (!fracture.compressionBeforeSplit || this.crackExtent <= previous)) return

    const impact = (ahead || brittle) && this.impact ? this.impact : touch()
    if (progress < 1) {
      // The rind yields before rupture. Reduce the support height so
      // the ram can follow the indentation without losing the load.
      this.impact = impact
      this.compressFruit(physics.collider)
      return
    }
    this.shatter(impact)
  }

  private shatter(impact: ToolContact) {
    const { binding: physics, definition } = this
    if (physics?.kind !== 'rigid' || definition.representation !== 'rigid') return
    if (this.wax) impact = { ...impact, wax: looseWax(this.wax.particles, cupLevel) }
    const cut = this.cutDefinition ?? contactFracture(definition, impact)
    if (cut.representation !== 'rigid' || !cut.fracturePattern) throw new Error('Missing fracture geometry')
    const { height } = definition.dimensions
    const squeeze = definition.id === 'melon' ? melonSqueeze(impact, height, this.compressedHeight / height) : undefined
    const fragments = createFragments(this.world, physics.body, cut.fracturePattern, definition.material, undefined, squeeze)
    this.impact = impact
    this.cutDefinition = cut
    this.world.removeRigidBody(physics.body)
    this.binding = undefined
    this.rigidFragments = fragments
    this.wax = undefined
    this.state = 'fractured'
  }

  /** Soap yields under a tool before it cracks through. */
  private dentSoap(soap: Soap, force: number, dt: number, contact?: () => ToolContact | undefined) {
    const { binding: physics, definition } = this
    if (!force || physics?.kind !== 'rigid' || definition.representation !== 'rigid') return
    const rotation = new Quaternion().copy(physics.body.rotation()).invert()
    const up = new Vector3(0, 1, 0).applyQuaternion(rotation)
    // Squeezed by another object, it flattens as under the plate.
    const touch: ToolContact = contact?.() ?? { head: 'flat', point: up.toArray(), tip: up.negate().toArray(), rotation: rotation.toArray() }
    const sunk = soap.press(definition.dimensions, touch, force / pressHeads[touch.head].concentration, dt)
    if (!sunk) return
    this.crackExtent = sunk.share
    // Each mark fixes the coming cracks as it starts, unless the tool strays while it sinks.
    if (!this.impact?.dents || strays(this.impact.dents, sunk.last)) {
      this.impact = { ...touch, point: sunk.foot, dents: sunk.last }
      this.cutDefinition = undefined
    }
    if (sunk.share === 1) return this.shatter(this.impact)
    // A reshaped collider would keep its old contacts, which hold the tool above its dent.
    this.world.removeCollider(physics.collider, false)
    this.binding = { ...physics, collider: rigidCollider(this.world, definition, physics.body, soapCollider(definition.dimensions, soap.dents)) }
  }

  /** Works out the coming crack of an object that the press has started to load. */
  crackAhead() {
    if (this.cutDefinition || !this.impact || this.rigidFragments) return false
    if (!meshesAhead(this.definition) && !(this.crackExtent > 0 && showsCracks(this.definition))) return false
    this.cutDefinition = contactFracture(this.definition, this.impact)
    return true
  }

  /** Keeps up with what the last tick did to the object. */
  update(pressing: boolean) {
    this.updateBuckling()
    const { tube } = this.definition
    if (tube && this.renderSurface && this.binding?.kind === 'deformable' && this.awake) {
      const points = this.binding.body.meshVertices(this.binding.mesh)
      this.renderSurface.paste = Math.max(this.renderSurface.paste ?? 0, tube.expelled(points, this.definition.size?.factor ?? 1))
    }
    this.flow(fixedStep)
    if (!this.apple || this.state === 'spawned' || !pressing && !this.awake) return
    this.apple.update(this.world, this.definition.dimensions, this.binding?.kind === 'rigid' ? this.binding.body : undefined, this.rigidFragments)
  }

  /** Reuse the checkpoint's particle arrays. Rapier handles survive restore even when workpiece ids change. */
  static captureIdle(pieces: readonly ReturnType<WorkpieceInstance['saveState']>[]) {
    const states = new Map<number, WaxState>()
    for (const { wax, handles } of pieces) {
      if (wax && handles) states.set(handles.body, wax)
    }
    if (!states.size) return
    return (restored: Iterable<WorkpieceInstance>) => {
      for (const piece of restored) {
        const state = piece.binding?.kind === 'rigid' && states.get(piece.binding.body.handle)
        if (state) piece.wax = new LavaWax(state)
      }
    }
  }

  /** Lets the wax of a lava lamp drift. It does so even while everything else rests. */
  flow(seconds: number) {
    if (!this.wax || this.binding?.kind !== 'rigid') return false
    this.wax.flow(seconds, new Vector3(0, 1, 0).applyQuaternion(new Quaternion().copy(this.binding.body.rotation()).invert()))
    return true
  }

  activate() {
    if (this.state !== 'spawned' || !this.binding) return
    this.binding.body.setEnabled(true)
    this.state = 'active'
  }

  clearVelocity() {
    const physics = this.binding
    const zero = { x: 0, y: 0, z: 0 }
    if (physics?.kind === 'deformable') {
      for (let i = 0; i < physics.body.numParticles(); i++) physics.body.setParticleVelocity(i, zero)
    } else if (physics) {
      physics.body.setLinvel(zero, false)
      physics.body.setAngvel(zero, false)
    }
  }

  synchronise() {
    this.placedOrientation = undefined
    this.updateSurface(this.renderSurface)
  }

  reposition(target: WorkpiecePose) {
    const physics = this.binding
    const start = this.pose
    if (!physics || !start) return
    if (physics.kind === 'rigid') {
      physics.body.setTranslation(target.position, true)
      physics.body.setRotation(target.orientation, true)
    } else {
      const delta = new Quaternion().copy(target.orientation)
        .multiply(new Quaternion().copy(start.orientation).invert())
      const point = new Vector3()
      const particles = physics.body.particlePositions()
      for (let offset = 0; offset < particles.length; offset += 3) {
        point.fromArray(particles, offset).sub(start.position).applyQuaternion(delta).add(target.position)
        physics.body.setParticlePosition(offset / 3, point)
      }
      this.placedOrientation = target.orientation
      // The visible skin is rebuilt by the next solver step. Move its render buffer now.
      if (this.renderSurface) {
        const positions = this.renderSurface.positions.slice()
        for (let offset = 0; offset < positions.length; offset += 3) {
          point.fromArray(positions, offset).sub(start.position).applyQuaternion(delta)
            .add(target.position).toArray(positions, offset)
        }
        this.publishSurface(this.renderSurface, positions)
      }
      physics.body.wakeUp()
    }
    this.placement = copyPose(physics.kind === 'rigid' ? target : this.authoredPose ?? target)
    this.clearVelocity()
    this.secondsAboveThreshold = 0
  }

  reuseSurfaceFrom(previous: WorkpieceInstance) {
    if (previous.definition !== this.definition) throw new Error('Surface reuse requires the same definition')
    if (previous.renderSurface) previous.renderSurface.paste = undefined
    this.updateSurface(previous.renderSurface)
    previous.renderSurface = undefined
  }

  private updateSurface(reuse?: DeformableSurface) {
    const physics = this.binding
    if (this.state !== 'active' || physics?.kind !== 'deformable') return

    const positions = physics.body.meshVertices(physics.mesh)
    let surface = reuse
    if (!surface) {
      const { position, orientation } = this.spawnPose
      const inverse = new Quaternion().copy(orientation).invert()
      const point = new Vector3()
      const restPositions = positions.slice()
      for (let i = 0; i < positions.length; i += 3) {
        point.fromArray(positions, i).sub(position).applyQuaternion(inverse).toArray(restPositions, i)
      }
      const indices = physics.body.meshIndices(physics.mesh)
      const skin = 3 * (indices.reduce((last, index) => Math.max(last, index), 0) + 1)
      surface = { id: this.id, positions, restPositions, indices, skin, revision: 0, minY: 0, maxY: 0 }
      if (this.definition.representation === 'thin-shell' && this.definition.showsFolds) {
        surface.folds = foldDamage(restPositions, surface.indices)
      }
    }
    this.publishSurface(surface, positions)
  }

  private publishSurface(surface: DeformableSurface, positions: Float32Array) {
    let minY = Infinity
    let maxY = -Infinity
    let changed = false
    for (let i = 0; i < positions.length; i += 3) {
      if (i < surface.skin) {
        minY = Math.min(minY, positions[i + 1])
        maxY = Math.max(maxY, positions[i + 1])
      }
      changed ||= positions[i] !== surface.positions[i]
        || positions[i + 1] !== surface.positions[i + 1]
        || positions[i + 2] !== surface.positions[i + 2]
    }
    surface.minY = minY
    surface.maxY = maxY
    if (changed) {
      surface.folds?.update(positions)
      surface.positions.set(positions)
      surface.revision++
    }
    this.renderSurface = surface
  }

  remove() {
    const physics = this.binding
    const fragments = this.rigidFragments
    if (!physics && !fragments) return
    if (physics?.kind === 'deformable') this.world.removeSoftBody(physics.body)
    if (physics?.kind === 'rigid') this.world.removeRigidBody(physics.body)
    if (fragments) {
      for (const fragment of fragments) this.world.removeRigidBody(fragment.body)
    }
    this.binding = undefined
    this.rigidFragments = undefined
    this.renderSurface = undefined
    this.state = 'removed'
  }

  dispose() {
    this.remove()
    this.state = 'disposed'
  }
}
