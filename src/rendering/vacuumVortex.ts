import { BatchedMesh, Box3, BufferAttribute, BufferGeometry, Group, InstancedMesh, MathUtils, Matrix4, Mesh, Vector3, type Object3D } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import vacuumUrl from '../assets/models/vacuum.glb?url'
import type { WorkpieceId } from '../objects/workpieceDefinitions'
import type { SoundEvent } from '../simulation/soundEvents'

/** In front of the press, so the hose clears the frame and stays in the home view. */
export const vortexMouth = new Vector3(0, 2.6, 2.2)

const lead = 0.3 // the hose drops before anything lifts
const stagger = 0.5 // nearer pieces leave first
const flight = 0.8
const retract = 0.35
const throat = vortexMouth.clone().setY(vortexMouth.y + 1.2) // pieces vanish well inside the hose
const swallow = 0.87 // how far through its flight a piece passes the mouth
const bore = 0.35

interface Piece {
  pivot: Group
  radius: number
  material?: WorkpieceId
  fragment?: boolean
  instance?: { mesh: InstancedMesh; id: number; local: Matrix4 }
}
interface Debris extends Piece { start: Vector3; axis: Vector3; delay: number }

// Empty until the model arrives, so a clean-up before then only lacks its hose.
const hose = new Group()
let loading: Promise<Group> | undefined

export function loadHose() {
  return loading ??= new GLTFLoader().loadAsync(vacuumUrl).then(({ scene }) => {
    scene.traverse(part => {
      part.castShadow = part.receiveShadow = true
      if (!(part instanceof Mesh)) return
      for (const map of [part.material.map, part.material.normalMap, part.material.roughnessMap]) if (map) map.anisotropy = 4
    })
    // The model holds one repeat of the corrugated hose, enough of which hides its end above the walls.
    const section = scene.getObjectByName('Hose')!
    for (let i = 1; i < 12; i++) scene.add(section.clone().translateY(i * 1.05))
    return hose.add(scene)
  })
}

/** The drawn parts under `source`, one group per whole object and one per shard, each pivoting on its middle. */
function copyPieces(source: Object3D, group: Group, resources: { dispose(): void }[]) {
  const pieces: Piece[] = []
  source.updateWorldMatrix(true, true)
  for (const object of source.children) {
    const { material } = object.userData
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
          pieces.push({ pivot, radius: 0, material, instance: { mesh, id, local } })
        }
        return
      }
      if (!(child instanceof BatchedMesh)) {
        const copy = new Mesh(child.geometry, child.material)
        child.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale)
        if (child.userData.loose) shards.set(child.uuid, [copy])
        else whole.push(copy)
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
      pieces.push({ pivot, radius: bounds.getSize(new Vector3()).length() / 2, material, fragment: meshes !== whole })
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
  private debris: Debris[] = []
  private sounds: SoundEvent[] = []
  private resources: { dispose(): void }[] = []
  private time = 0
  private end = 0
  private scene?: unknown

  /** Copy what is drawn under each source. Returns how long the clean-up takes, or 0 with nothing to do. */
  start(...sources: Object3D[]) {
    this.cancel()
    const pieces = sources.flatMap(source => copyPieces(source, this.group, this.resources))
    if (!pieces.length) return 0
    this.debris = pieces.map((piece, index) => {
      const start = piece.pivot.position.clone()
      const axis = new Vector3(Math.sin(index * 12.9), 1, Math.cos(index * 7.7)).normalize()
      return { ...piece, start, axis, delay: lead + stagger * Math.min(1, start.distanceTo(vortexMouth) / 6) }
    })
    this.group.add(hose)
    this.end = Math.max(...this.debris.map(piece => piece.delay)) + flight + retract
    this.pose()
    return this.end
  }

  /** The pieces that entered the mouth since the last call. */
  drainSoundEvents() {
    return this.sounds.splice(0)
  }

  /** Advance one frame. `scene` changes when an undo or a loaded scene replaces the bench, which ends the effect. */
  update(delta: number, scene: unknown) {
    if (!this.end) return false
    this.scene ??= scene
    // The first demand frame includes all the time spent idle.
    const before = this.time
    this.time += Math.min(delta, 0.05)
    if (this.scene !== scene || this.time >= this.end) {
      this.cancel()
      return false
    }
    for (const { delay, radius, material, fragment } of this.debris) {
      const arrival = delay + flight * swallow
      if (!material || arrival <= before || arrival > this.time) continue
      this.sounds.push({ kind: 'swallow', material, fragment, intensity: Math.min(1, 0.75 + radius), position: vortexMouth })
    }
    this.pose()
    return true
  }

  cancel() {
    this.group.clear()
    for (const resource of this.resources) resource.dispose()
    this.resources = []
    this.debris = []
    this.sounds = []
    this.time = this.end = 0
    this.scene = undefined
  }

  private pose() {
    const { time, end } = this
    const away = Math.max(1 - MathUtils.smoothstep(time, 0, lead), MathUtils.smoothstep(time, end - retract, end))
    hose.position.copy(vortexMouth).y += 9 * away * away
    // The hose stretches as the nozzle stops, then the airflow makes it tremble.
    const settling = Math.max(time - lead * 0.7, 0)
    hose.position.y -= 0.07 * Math.exp(-6 * settling) * Math.sin(16 * settling)
    if (!away) {
      hose.position.x += 0.004 * Math.sin(time * 71)
      hose.position.z += 0.004 * Math.sin(time * 83)
    }
    for (const { pivot, instance, radius: size, start, axis, delay } of this.debris) {
      const t = MathUtils.clamp((time - delay) / flight, 0, 1)
      const radius = Math.hypot(start.x - throat.x, start.z - throat.z) * (1 - MathUtils.smoothstep(t, 0, swallow))
      const angle = Math.atan2(start.z - throat.z, start.x - throat.x) + 4.5 * t * t
      pivot.position.set(
        throat.x + radius * Math.cos(angle),
        MathUtils.lerp(start.y, throat.y, t ** 3) + 0.5 * Math.sin(Math.PI * t),
        throat.z + radius * Math.sin(angle),
      )
      pivot.quaternion.setFromAxisAngle(axis, 9 * t * t)
      // Only what is wider than the hose shrinks, and only as far as it must.
      pivot.scale.setScalar(t < 1 ? MathUtils.lerp(1, Math.min(1, bore / size), MathUtils.smoothstep(t, 0.7, swallow)) : 0)
      if (instance) {
        pivot.updateMatrix()
        instance.mesh.setMatrixAt(instance.id, pivot.matrix.multiply(instance.local))
        if (instance.id === instance.mesh.count - 1) instance.mesh.instanceMatrix.needsUpdate = true
      }
    }
  }
}
