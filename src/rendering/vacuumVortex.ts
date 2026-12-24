import {
  BatchedMesh, Box3, BufferAttribute, BufferGeometry, CylinderGeometry, DoubleSide, Group, InstancedMesh, MathUtils, Matrix4, Mesh,
  MeshStandardMaterial, TorusGeometry, Vector3, type Material, type Object3D,
} from 'three'

/** In front of the press, so the hose clears the frame and stays in the home view. */
export const vortexMouth = new Vector3(0, 2.6, 2.2)

const lead = 0.3 // the hose drops before anything lifts
const stagger = 0.5 // nearer pieces leave first
const flight = 0.8
const retract = 0.35
const throat = vortexMouth.clone().setY(vortexMouth.y + 0.2)

interface Piece {
  pivot: Group
  instance?: { mesh: InstancedMesh; id: number; local: Matrix4 }
}
interface Debris extends Piece { start: Vector3; axis: Vector3; delay: number }

function buildHose() {
  const hose = new Group()
  const steel = new MeshStandardMaterial({ color: '#4a555b', metalness: 0.6, roughness: 0.45, side: DoubleSide })
  const paint = new MeshStandardMaterial({ color: '#d9a62e', metalness: 0.2, roughness: 0.5 })
  const add = (geometry: BufferGeometry, material: Material, y: number) => {
    const mesh = new Mesh(geometry, material)
    mesh.position.y = y
    mesh.castShadow = true
    hose.add(mesh)
    return mesh
  }
  add(new CylinderGeometry(0.2, 0.52, 0.5, 32, 1, true), steel, 0.25)
  add(new TorusGeometry(0.52, 0.045, 10, 32), paint, 0).rotation.x = Math.PI / 2
  add(new CylinderGeometry(0.19, 0.19, 12, 20, 1, true), steel, 6.5)
  const rib = new TorusGeometry(0.2, 0.025, 8, 20)
  for (let i = 0; i < 40; i++) add(rib, steel, 0.6 + i * 0.3).rotation.x = Math.PI / 2
  return hose
}

/** The drawn parts under `source`, one group per whole object and one per shard, each pivoting on its middle. */
function copyPieces(source: Object3D, group: Group, resources: { dispose(): void }[]) {
  const pieces: Piece[] = []
  source.updateWorldMatrix(true, true)
  for (const object of source.children) {
    const whole: Mesh[] = []
    const shards = new Map<string, Mesh[]>()
    object.traverseVisible(child => {
      if (!(child instanceof Mesh) || child.userData.outline) return
      if (child instanceof InstancedMesh) {
        // Keep the per-ball colors and a single draw call. Matrices below
        // are in world space, including any transforms above the source.
        const mesh = child.clone(false)
        mesh.matrix.identity()
        mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale)
        mesh.frustumCulled = false
        group.add(mesh)
        resources.push(mesh, mesh.geometry, ...[mesh.material].flat())
        for (let id = 0; id < mesh.count; id++) {
          const local = new Matrix4()
          child.getMatrixAt(id, local)
          local.premultiply(child.matrixWorld)
          const pivot = new Group()
          pivot.position.setFromMatrixPosition(local)
          local.setPosition(0, 0, 0)
          pieces.push({ pivot, instance: { mesh, id, local } })
        }
        return
      }
      if (!(child instanceof BatchedMesh)) {
        const copy = new Mesh(child.geometry, child.material)
        child.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale)
        whole.push(copy)
        return
      }
      for (let id = 0; id < child.instanceCount; id++) {
        if (!child.getVisibleAt(id)) continue
        const { vertexStart, vertexCount, indexStart, indexCount } = child.getGeometryRangeAt(child.getGeometryIdAt(id))!
        const { attributes, index } = child.geometry as BufferGeometry
        const geometry = new BufferGeometry()
        for (const [name, { array, itemSize, normalized }] of Object.entries(attributes)) {
          const view = array.subarray(vertexStart * itemSize, (vertexStart + vertexCount) * itemSize)
          geometry.setAttribute(name, new BufferAttribute(view, itemSize, normalized))
        }
        // A batch's indices count from its first vertex, not the shard's.
        if (index) geometry.setIndex(new BufferAttribute(index.array.slice(indexStart, indexStart + indexCount).map(i => i - vertexStart), 1))
        const copy = new Mesh(geometry, child.material)
        child.getMatrixAt(id, new Matrix4()).premultiply(child.matrixWorld)
          .decompose(copy.position, copy.quaternion, copy.scale)
        // A shard's skin and cut faces sit in separate batches but share a transform.
        const key = copy.position.toArray().map(value => value.toFixed(4)).join()
        shards.set(key, [...shards.get(key) ?? [], copy])
      }
    })
    for (const meshes of [whole, ...shards.values()]) {
      if (!meshes.length) continue
      // Soft bodies keep their vertices in world space, so the middle comes from the geometry.
      const bounds = new Box3()
      for (const mesh of meshes) {
        mesh.geometry.computeBoundingBox()
        mesh.updateMatrix()
        bounds.union(mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrix))
        mesh.castShadow = mesh.receiveShadow = true
        mesh.frustumCulled = false
      }
      const pivot = new Group()
      bounds.getCenter(pivot.position)
      for (const mesh of meshes) mesh.position.sub(pivot.position)
      pivot.add(...meshes)
      resources.push(...meshes.map(mesh => mesh.geometry), ...meshes.flatMap(mesh => mesh.material))
      group.add(pivot)
      pieces.push({ pivot })
    }
  }
  return pieces
}

/**
 * The clean-up after clearing the scene: copies of the old pieces spiral up into an extraction hose.
 * Only pictures move; the simulation has already let the real ones go.
 */
export class VacuumVortex {
  readonly group = new Group()
  private readonly hose = buildHose()
  private debris: Debris[] = []
  private resources: { dispose(): void }[] = []
  private time = 0
  private end = 0
  private scene?: unknown

  /** Copy what is drawn under each source. Returns how long the clean-up takes, or 0 with nothing to do. */
  start(...sources: Object3D[]) {
    this.cancel()
    const pieces = sources.flatMap(source => copyPieces(source, this.group, this.resources))
    if (!pieces.length) return 0
    this.debris = pieces.map(({ pivot, instance }, index) => {
      const start = pivot.position.clone()
      const axis = new Vector3(Math.sin(index * 12.9), 1, Math.cos(index * 7.7)).normalize()
      return { pivot, instance, start, axis, delay: lead + stagger * Math.min(1, start.distanceTo(vortexMouth) / 6) }
    })
    this.group.add(this.hose)
    this.end = Math.max(...this.debris.map(piece => piece.delay)) + flight + retract
    this.pose()
    return this.end
  }

  /** Advance one frame. `scene` changes when an undo or a loaded scene replaces the bench, which ends the effect. */
  update(delta: number, scene: unknown) {
    if (!this.end) return false
    this.scene ??= scene
    // The first demand frame includes all the time spent idle.
    this.time += Math.min(delta, 0.05)
    if (this.scene !== scene || this.time >= this.end) {
      this.cancel()
      return false
    }
    this.pose()
    return true
  }

  cancel() {
    this.group.clear()
    for (const resource of this.resources) resource.dispose()
    this.resources = []
    this.debris = []
    this.time = this.end = 0
    this.scene = undefined
  }

  private pose() {
    const { time, end } = this
    const away = Math.max(1 - MathUtils.smoothstep(time, 0, lead), MathUtils.smoothstep(time, end - retract, end))
    this.hose.position.copy(vortexMouth).y += 9 * away * away
    // The nozzle shudders while it swallows.
    const gulp = away ? 1 : 1 + 0.05 * Math.sin(time * 38)
    this.hose.scale.set(gulp, 1, gulp)
    for (const { pivot, instance, start, axis, delay } of this.debris) {
      const t = MathUtils.clamp((time - delay) / flight, 0, 1)
      const radius = Math.hypot(start.x - throat.x, start.z - throat.z) * (1 - t * t * (3 - 2 * t))
      const angle = Math.atan2(start.z - throat.z, start.x - throat.x) + 4.5 * t * t
      pivot.position.set(
        throat.x + radius * Math.cos(angle),
        MathUtils.lerp(start.y, throat.y, t ** 3) + 0.5 * Math.sin(Math.PI * t),
        throat.z + radius * Math.sin(angle),
      )
      pivot.quaternion.setFromAxisAngle(axis, 9 * t * t)
      pivot.scale.setScalar(1 - MathUtils.smoothstep(t, 0.65, 1))
      pivot.visible = t < 1
      if (instance) {
        pivot.updateMatrix()
        instance.mesh.setMatrixAt(instance.id, pivot.matrix.multiply(instance.local))
        if (instance.id === instance.mesh.count - 1) instance.mesh.instanceMatrix.needsUpdate = true
      }
    }
  }
}
