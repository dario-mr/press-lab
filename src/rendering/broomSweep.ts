import {
  Color, Group, InstancedMesh, MathUtils, Matrix4,
  Mesh, MeshStandardMaterial, OctahedronGeometry, Vector2, Vector3, type Camera,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import broomUrl from '../assets/models/broom.glb?url'
import type { Residue } from '../simulation/trial'

// Like the extraction hose, the loaded geometry and textures are shared across scenes.
let model: Promise<Group> | undefined

export function loadBroom() {
  return model ??= new GLTFLoader().loadAsync(broomUrl).then(({ scene }) => {
    scene.traverse(part => {
      if (!(part instanceof Mesh)) return
      part.castShadow = part.receiveShadow = true
      if (part.material.map) part.material.map.anisotropy = 4
    })
    return scene
  })
}

const duration = 0.82
const grains = 64

export class BroomSweep {
  readonly group = new Group()
  readonly direction = new Vector2(1, 0)
  readonly edge = { value: -2 }
  private readonly brush = new Group()
  private readonly grit = new InstancedMesh(new OctahedronGeometry(), new MeshStandardMaterial(), grains)
  private readonly spills = new Map<InstancedMesh, Float32Array>()
  private scene?: Residue
  private elapsed = 0

  constructor() {
    this.group.visible = false
    this.grit.frustumCulled = false
    this.group.add(this.brush, this.grit)
  }

  async prepare() {
    const source = await loadBroom()
    if (!this.brush.children.length) this.brush.add(source.clone())
  }

  start(scene: Residue, camera: Camera, dust: Residue['dust'], spills: InstancedMesh[], paint: InstancedMesh) {
    this.stop()
    this.scene = scene
    this.elapsed = 0
    this.group.visible = true
    // Pick the nearest edge of the bed so the handle clears a lowered press.
    const yaw = Math.round(Math.atan2(camera.position.x, camera.position.z) / (Math.PI / 2)) * Math.PI / 2
    this.direction.set(Math.cos(yaw), -Math.sin(yaw))
    this.grit.rotation.y = yaw
    for (const mesh of spills) {
      if (!mesh.visible) continue
      const copy = mesh.clone()
      this.group.add(copy)
      this.spills.set(copy, new Float32Array(mesh.instanceMatrix.array.subarray(0, mesh.count * 16)))
    }
    const tint = new Color()
    const pigment = paint.count ? paint : spills.find(mesh => mesh.visible && mesh.instanceColor && mesh.count)
    for (let i = 0; i < grains; i++) {
      if (dust.length && !(paint.count && i % 2)) tint.set(dust[i % dust.length].color)
      else if (pigment) pigment.getColorAt(i % pigment.count, tint)
      else tint.set(0xb69870)
      this.grit.setColorAt(i, tint.multiplyScalar(0.45 + i % 5 * 0.24))
    }
    this.grit.instanceColor!.needsUpdate = true
    this.update(0, scene)
  }

  update(delta: number, scene: Residue) {
    if (!this.scene) return false
    this.elapsed += Math.min(delta, 0.05)
    if (this.scene !== scene || this.elapsed >= duration) {
      this.stop()
      return false
    }
    const t = this.elapsed / duration
    const enter = MathUtils.smoothstep(t, 0, 0.2)
    const flick = MathUtils.smoothstep(t, 0.68, 0.96)
    const x = this.edge.value = -1.65 + 3.65 * t
    const { x: dx, y: dz } = this.direction
    const lift = 0.45 * (1 - enter) + 0.55 * flick
    // The stock is canted in the model. Keep the bristle tips level during contact.
    this.brush.position.set(dx * x - dz * 1.12, lift, dz * x + dx * 1.12)
    this.brush.rotation.set(0, this.grit.rotation.y, 0.32 * (1 - enter) - 0.38 * flick, 'YXZ')
    this.brush.scale.setScalar(enter * (1 - MathUtils.smoothstep(t, 0.82, 1)))

    // Push the old stains ahead of the bristles, curling them up and off the edge.
    const matrix = new Matrix4()
    const scale = new Vector3()
    for (const [mesh, original] of this.spills) {
      for (let i = 0; i < mesh.count; i++) {
        matrix.fromArray(original, i * 16)
        const e = matrix.elements
        const push = Math.max(0, x - e[12] * dx - e[14] * dz)
        if (!push) continue
        const curl = MathUtils.smoothstep(push, 0, 0.5)
        const across = (1.04 + dz * e[12] - dx * e[14]) * curl
        e[12] += dx * push - dz * across
        e[14] += dz * push + dx * across
        e[13] += curl * (0.08 + 0.06 * Math.sin(17 * i + t * 21))
        matrix.scale(scale.setScalar(1 - MathUtils.smoothstep(push, 0.08, 0.62)))
        mesh.setMatrixAt(i, matrix)
      }
      mesh.instanceMatrix.needsUpdate = true
    }
    for (let i = 0; i < grains; i++) {
      const age = MathUtils.clamp((t - 0.16 - 0.49 * i / grains) / 0.31, 0, 1)
      const arc = Math.sin(Math.PI * age)
      const size = (0.017 + 0.007 * (i % 5)) * arc
      matrix.makeScale(size, size, size).setPosition(
        x + 0.31 + arc * (0.13 + 0.39 * (i % 7) / 7),
        arc * (0.08 + 0.32 * (i % 9) / 9),
        1.14 + arc * 0.17 * Math.sin(i * 37),
      )
      this.grit.setMatrixAt(i, matrix)
    }
    this.grit.instanceMatrix.needsUpdate = true
    return true
  }

  private stop() {
    this.scene = undefined
    this.group.visible = false
    this.edge.value = -2
    for (const mesh of this.spills.keys()) {
      this.group.remove(mesh)
      mesh.dispose()
    }
    this.spills.clear()
  }

  dispose() {
    this.stop()
    this.grit.dispose()
    this.grit.geometry.dispose()
    this.grit.material.dispose()
  }
}
