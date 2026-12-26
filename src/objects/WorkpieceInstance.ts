import { holdsStalk, pushStalk, type StalkDirection } from './appleStalk'
import { foldDamage } from './foldDamage'
import type { Collider, World } from '@dimforge/rapier3d-compat'
import { Box3, Quaternion, Vector3 } from 'three'
import { contactFracture, type ToolContact } from './contactFracture'
import { flatten } from './cuboidFracture'
import { createFragments, hingeLid, type RigidFragment } from './fracturePhysics'
import { meshesAhead, showsCracks, type WorkpieceDefinition, type WorkpiecePose } from './workpieceDefinitions'
import { createWorkpiecePhysics, type WorkpiecePhysics } from './workpiecePhysics'

export interface DeformableSurface {
  readonly id: number
  positions: Float32Array
  readonly restPositions: Float32Array
  indices: Uint32Array
  /** Coordinates of the collision skin; particles after it lie inside the body. */
  readonly skin: number
  folds?: ReturnType<typeof foldDamage>
  revision: number
  minY: number
  maxY: number
}

export type WorkpieceHandles =
  | { readonly kind: 'rigid'; readonly body: number; readonly collider: number }
  | { readonly kind: 'deformable'; readonly body: number; readonly mesh: number }

type Lifecycle = 'spawned' | 'active' | 'fractured' | 'removed' | 'disposed'

type ShellDefinition = Extract<WorkpieceDefinition, { representation: 'thin-shell' }>
const shellResizeReferences = new WeakMap<ShellDefinition, { vertices: number[]; anchors: number[]; tolerance: number }>()

function shellNearRestShape(definition: ShellDefinition, positions: Float32Array) {
  let reference = shellResizeReferences.get(definition)
  if (!reference) {
    const { vertices } = definition.geometry()
    const anchors = [0, 0, 0, 0, 0, 0]
    for (let i = 3; i < vertices.length; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        if (vertices[i + axis] < vertices[anchors[axis] + axis]) anchors[axis] = i
        if (vertices[i + axis] > vertices[anchors[axis + 3] + axis]) anchors[axis + 3] = i
      }
    }
    const { width, height, depth } = definition.dimensions
    reference = { vertices, anchors, tolerance: 0.1 * Math.max(width, height, depth) }
    shellResizeReferences.set(definition, reference)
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
  /** Ticks since the apple broke. */
  private brokenFor = 0
  private shellBuckled = false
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
  ) {}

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
      folds: this.surface?.folds?.weights.slice(),
      handles: this.handles, rest: this.surface?.restPositions,
      spawnPose: copyPose(this.spawnPose), placement: copyPose(this.placement),
      impact: this.impact, buckled: this.shellBuckled, cracking: this.crackExtent, loadedFor: this.secondsAboveThreshold,
      yolk: this.yolk && { ...this.yolk }, stalk: this.stalk, brokenFor: this.brokenFor,
      fragments: this.rigidFragments?.map(shard => ({
        body: shard.body.handle, collider: shard.collider.handle, index: cells!.indexOf(shard.geometry),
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
    instance.crackExtent = state.cracking
    instance.secondsAboveThreshold = state.loadedFor
    instance.yolk = state.yolk
    instance.stalk = state.stalk
    instance.brokenFor = state.brokenFor
    instance.impact = state.impact
    if (state.fragments) {
      if (!state.impact) throw new Error('Missing fracture contact')
      const cut = contactFracture(definition, state.impact)
      instance.cutDefinition = cut
      const cells = cut.representation === 'rigid' && cut.fracturePattern?.flatMap(flatten)
      instance.rigidFragments = state.fragments.map(({ body, collider, index, loadedFor }) => {
        if (!cells || !cells[index]) throw new Error('Unknown fragment in scene')
        const shard = { body: world.getRigidBody(body), collider: world.getCollider(collider), geometry: cells[index] }
        if (loadedFor) instance.shardSeconds.set(shard, loadedFor)
        return shard
      })
      instance.restoredFragments = instance.rigidFragments
    }
    if (!state.fragments && instance.crackExtent > 0 && showsCracks(definition)) instance.crackAhead()
    instance.synchronise()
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
  /** Where the apple's stalk points once something has bent it. */
  stalk?: StalkDirection

  get lastPlacement() { return this.placement }
  get damaged() {
    return this.state === 'fractured' || this.crackExtent > 0 || this.shellBuckled || this.distortedShell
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
  get cracking() { return this.crackExtent }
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
    return this.state === 'active' && !this.distortedShell
  }

  private get distortedShell() {
    const { definition, surface } = this
    return definition.representation === 'thin-shell' && Boolean(definition.material.plasticity)
      && (!surface || !shellNearRestShape(definition, surface.positions))
  }

  resize(definition: WorkpieceDefinition, pose: WorkpiecePose) {
    const physics = this.binding
    if (!physics || !this.canResize) return false
    if (physics.kind === 'rigid') {
      if (definition.representation !== 'rigid') return false
      physics.collider.setShape(definition.collider(definition.dimensions))
      physics.collider.setMass(definition.mass)
      physics.body.recomputeMassPropertiesFromColliders()
      this.currentDefinition = definition
      this.cutDefinition = undefined
      if (this.crackExtent > 0 && showsCracks(definition)) this.crackAhead()
      if (this.rindContact) this.compressFruit(physics.collider)
      this.reposition(pose)
      return true
    }

    // Rapier requires rebuilding the rest shape of a resized soft body.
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
    this.currentDefinition = definition
    this.placement = this.spawnPose = copyPose(pose)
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

  updateBuckling() {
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

  splitShard(shard: RigidFragment, force: number, directPunch = false, seconds = Infinity) {
    const { fractureDefinition: definition, rigidFragments } = this
    const { children } = shard.geometry
    if (!rigidFragments?.includes(shard) || !children || definition.representation !== 'rigid') return false
    const scale = definition.size?.factor ?? 1
    let threshold = definition.material.fracture?.secondaryForce
    // A nested doll has less wall area carrying the same ram load.
    if (threshold && shard.geometry.dollScale !== undefined) {
      threshold *= shard.geometry.dollScale ** 2
    }
    if (shard.geometry.bulbBase === 'stem') threshold = 28
    if (shard.geometry.bulbBase === 'bare') threshold = 215
    if (definition.geometry === 'laptop') {
      const [deck, lid] = definition.fracturePattern!
      if (shard.geometry === deck) {
        if (!directPunch && rigidFragments.some(({ geometry }) => geometry === lid || geometry === lid.children![0])) return false
        threshold = directPunch ? 600 : 200
      } else if (shard.geometry.laptop === 'screen') {
        // The hinge takes up travel unless a punch has already broken the deck. Its glass
        // cracks on the way, and the shell tears at the end stop.
        const base = rigidFragments.find(part => part.geometry === deck)
        const travel = shard.geometry === lid ? 0.24 : 0.51
        if (base && new Quaternion().copy(base.body.rotation()).angleTo(new Quaternion().copy(shard.body.rotation())) < travel) return false
        threshold = 210
      } else if (!directPunch) return false // A plate flattens the torn case. Only a narrow tool tears it further.
    }
    // Small ceramic shards hold out longer.
    if (threshold && definition.id === 'tile') threshold *= Math.sqrt(Math.max(1, 0.004 * scale ** 3 / shard.geometry.volume))
    const loaded = threshold && force >= threshold * scale ** 2 ? (this.shardSeconds.get(shard) ?? 0) + seconds : 0
    this.shardSeconds.set(shard, loaded)
    if (!loaded || loaded < (definition.material.fracture?.secondarySeconds ?? 0)) return false
    const parts = createFragments(this.world, shard.body, children, definition.material, shard.geometry)
    this.world.removeRigidBody(shard.body)
    this.rigidFragments = rigidFragments.flatMap(item => item === shard ? parts : [item])
    if (definition.geometry === 'laptop') {
      const [deck, lid] = definition.fracturePattern!.map(cell => rigidFragments.find(part => part.geometry === cell))
      // Tearing the board out from under the display cracks it and cuts its power.
      if (shard === deck && lid) this.splitShard(lid, Infinity)
      else if (shard === lid && deck) hingeLid(this.world, deck, parts[0])
    }
    return true
  }

  observeCompression(force: number, dt: number, contact?: () => ToolContact | undefined) {
    const physics = this.binding
    const definition = this.definition
    if (this.state !== 'active' || physics?.kind !== 'rigid' || definition.representation !== 'rigid') return
    const fracture = definition.material.fracture
    if (!fracture) return

    // A brief tap leaves no mark. Sustained compression opens seams and
    // permanently weakens the remaining section, even after unloading.
    const threshold = fracture.forceThreshold * (1 - 0.1 * this.crackExtent)
    const settling = this.secondsAboveThreshold > 0
    this.secondsAboveThreshold = force >= threshold ? this.secondsAboveThreshold + dt : 0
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
    if (definition.id === 'apple' && this.impact && contact) this.followHead(contact())
    if (progress < 1 && (!fracture.compressionBeforeSplit || this.crackExtent <= previous)) return

    const impact = (ahead || brittle) && this.impact ? this.impact : touch()
    if (progress < 1) {
      // The rind yields before rupture. Reduce the support height so
      // the ram can follow the indentation without losing the load.
      this.impact = impact
      this.compressFruit(physics.collider)
      return
    }
    const cut = this.cutDefinition ?? contactFracture(definition, impact)
    if (cut.representation !== 'rigid' || !cut.fracturePattern) throw new Error('Missing fracture geometry')
    const fragments = createFragments(this.world, physics.body, cut.fracturePattern, definition.material)
    this.impact = impact
    this.cutDefinition = cut
    this.world.removeRigidBody(physics.body)
    this.binding = undefined
    this.rigidFragments = fragments
    this.state = 'fractured'
  }

  /** Works out the coming crack of an object that the press has started to load. */
  crackAhead() {
    if (this.cutDefinition || !this.impact || this.rigidFragments) return false
    if (!meshesAhead(this.definition) && !(this.crackExtent > 0 && showsCracks(this.definition))) return false
    this.cutDefinition = contactFracture(this.definition, this.impact)
    return true
  }

  // The apple is so light that the head sinks in further than its collider gives. Remember how far.
  private followHead(contact: ToolContact | undefined) {
    const { impact } = this
    if (!contact?.tip || !impact) return
    const axis = new Vector3(0, 1, 0).applyQuaternion(new Quaternion().fromArray(impact.rotation))
    const depth = (at: ToolContact) => axis.dot(new Vector3().fromArray(at.tip ?? at.point))
    if (!impact.tip || depth(contact) < depth(impact)) this.impact = { ...impact, tip: contact.tip }
  }

  /** How much of its squeeze the broken apple still holds. Its pieces spring back within moments. */
  get squeezed() { return this.rigidFragments ? Math.max(0, 1 - this.brokenFor / 18) ** 2 : 1 }

  /** Bends the apple's stalk out of the way of the press and of other objects, and lets its pieces spring back. */
  updateApple() {
    const { definition, rigidFragments: pieces } = this
    if (definition.id !== 'apple' || this.state === 'spawned') return
    if (pieces) this.brokenFor++
    const size = definition.dimensions
    const piece = pieces?.find(({ geometry }) => holdsStalk(geometry, size))
    const body = pieces ? piece?.body : this.binding?.kind === 'rigid' ? this.binding.body : undefined
    if (body) this.stalk = pushStalk(this.world, body, pieces, piece?.geometry, size, this.stalk)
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
      if (this.definition.id === 'can' || this.definition.id === 'carton') {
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
