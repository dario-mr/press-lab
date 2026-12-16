import type { World } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { createFragments, type RigidFragment } from './fracturePhysics'
import type { WorkpieceDefinition, WorkpiecePose } from './workpieceDefinitions'
import { createWorkpiecePhysics, type WorkpiecePhysics } from './workpiecePhysics'

export interface DeformableSurface {
  readonly id: number
  positions: Float32Array
  indices: Uint32Array
  revision: number
  minY: number
  maxY: number
}

export type WorkpieceHandles =
  | { readonly kind: 'rigid'; readonly body: number; readonly collider: number }
  | { readonly kind: 'deformable'; readonly body: number; readonly mesh: number }

type Lifecycle = 'spawned' | 'active' | 'fractured' | 'removed' | 'disposed'

let nextInstanceId = 0

export class WorkpieceInstance {
  readonly id = ++nextInstanceId
  private renderSurface?: DeformableSurface
  private rigidFragments?: readonly RigidFragment[]
  private secondsAboveThreshold = 0
  private placedOrientation?: WorkpiecePose['orientation']

  private constructor(
    private readonly world: World,
    readonly definition: WorkpieceDefinition,
    private readonly spawnPose: WorkpiecePose,
    private binding: WorkpiecePhysics | undefined,
    private state: Lifecycle,
  ) {}

  static spawn(world: World, definition: WorkpieceDefinition, pose = definition.defaultPose) {
    const { x, y, z, w } = pose.orientation
    const placement = {
      position: { x: pose.position.x, y: pose.position.y, z: pose.position.z },
      orientation: { x, y, z, w },
    }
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

  get lifecycle() { return this.state }
  get physics() { return this.binding }
  get surface() { return this.renderSurface }
  get fragments() { return this.rigidFragments }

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

  get height() {
    const surface = this.renderSurface
    if (surface) return surface.maxY - surface.minY
    if (this.binding?.kind === 'rigid') return this.definition.dimensions.height
  }

  get damage() {
    const physics = this.binding
    if (this.rigidFragments) return { maxPlasticStrain: 0, fractured: true }
    if (!physics) return
    let maxPlasticStrain = 0
    if (physics.kind === 'deformable' && this.definition.behaviours.includes('plastic')) {
      for (let i = 0; i < physics.body.numEdges(); i++) {
        maxPlasticStrain = Math.max(maxPlasticStrain, Math.abs(physics.body.edgePlasticStrain(i)))
      }
    }
    return { maxPlasticStrain, fractured: false }
  }

  observeCompression(force: number, dt: number) {
    const physics = this.binding
    const definition = this.definition
    if (this.state !== 'active' || physics?.kind !== 'rigid' || definition.representation !== 'rigid') return
    const fracture = definition.material.fracture
    const pattern = definition.fracturePattern
    if (!fracture || !pattern) return

    this.secondsAboveThreshold = force >= fracture.forceThreshold ? this.secondsAboveThreshold + dt : 0
    if (this.secondsAboveThreshold < fracture.sustainedSeconds) return

    const fragments = createFragments(this.world, physics.body, pattern, definition.material)
    this.world.removeRigidBody(physics.body)
    this.binding = undefined
    this.rigidFragments = fragments
    this.state = 'fractured'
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
    const surface = reuse ?? {
      id: this.id,
      positions,
      indices: physics.body.meshIndices(physics.mesh),
      revision: 0,
      minY: 0,
      maxY: 0,
    }
    this.publishSurface(surface, positions)
  }

  private publishSurface(surface: DeformableSurface, positions: Float32Array) {
    let minY = Infinity
    let maxY = -Infinity
    let changed = false
    for (let i = 0; i < positions.length; i += 3) {
      minY = Math.min(minY, positions[i + 1])
      maxY = Math.max(maxY, positions[i + 1])
      changed ||= positions[i] !== surface.positions[i]
        || positions[i + 1] !== surface.positions[i + 1]
        || positions[i + 2] !== surface.positions[i + 2]
    }
    surface.minY = minY
    surface.maxY = maxY
    if (changed) {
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
