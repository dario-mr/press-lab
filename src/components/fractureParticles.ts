import {
  AdditiveBlending, Color, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh,
  MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry, ShaderMaterial,
  TetrahedronGeometry, Vector3, type Camera,
} from 'three'
import type { RigidFragment } from '../objects/fracturePhysics'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { WorkpieceId } from '../objects/workpieceDefinitions'
import { floorY, plateHalfHeight, plateHalfWidth } from '../simulation/rig.mjs'

type Kind = 'dust' | 'chip' | 'glass' | 'spark'
interface Spray {
  kind: Kind
  count: number
  color: string
}

const sprays: Partial<Record<WorkpieceId, Spray[]>> = {
  brick: [
    { kind: 'dust', count: 32, color: '#cf926c' },
    { kind: 'chip', count: 42, color: '#b76440' },
  ],
  tile: [
    { kind: 'dust', count: 18, color: '#ddd1bf' },
    { kind: 'chip', count: 30, color: '#ecdfc5' },
  ],
  crate: [
    { kind: 'dust', count: 12, color: '#cda373' },
    { kind: 'chip', count: 26, color: '#b57840' },
  ],
  glass: [{ kind: 'glass', count: 56, color: '#7fcab5' }],
  phone: [
    { kind: 'glass', count: 26, color: '#accad7' },
    { kind: 'spark', count: 22, color: '#ff8b23' },
  ],
}

interface Particle {
  owner: number
  kind: Kind
  color: Color
  position: Vector3
  velocity: Vector3
  size: number
  age: number
  lifetime: number
  spin: number
}

const capacity = 320
const between = (min: number, max: number) => min + Math.random() * (max - min)

export class FractureParticles {
  readonly particles: Particle[] = []
  private readonly seen = new WeakMap<WorkpieceInstance, readonly RigidFragment[]>()

  advance(pieces: ReadonlyMap<number, WorkpieceInstance>, plateY: number, dt: number) {
    const particles = this.particles
    let alive = 0
    for (const p of particles) {
      p.age += dt
      if (p.age >= p.lifetime || !pieces.has(p.owner)) continue
      particles[alive++] = p
      const dust = p.kind === 'dust'
      if (dust) p.velocity.multiplyScalar(Math.exp(-3.2 * dt))
      p.velocity.y += (dust ? 0.38 : -9.81) * dt
      const pos = p.position.addScaledVector(p.velocity, dt)
      const onBed = Math.abs(pos.x) < plateHalfWidth && Math.abs(pos.z) < 1 && pos.y > -0.05
      const floor = onBed ? 0 : floorY
      if (onBed && pos.y > plateY - plateHalfHeight) {
        pos.y = plateY - plateHalfHeight
        p.velocity.y = -Math.abs(p.velocity.y) * 0.32
      }
      if (pos.y < floor) {
        pos.y = floor
        p.velocity.y = Math.abs(p.velocity.y) * 0.32
        p.velocity.multiplyScalar(0.75)
      }
    }
    particles.length = alive
    // Each fracture replaces the fragment array. Only new bodies eject
    // material, even if several shards split between rendered frames.
    for (const piece of pieces.values()) {
      const current = piece.fragments
      const palette = sprays[piece.definition.id]
      const previous = this.seen.get(piece) ?? piece.restoredFragments
      if (!palette || !current || previous === current) continue
      this.seen.set(piece, current)
      const sources = previous ? current.filter(shard => !previous.includes(shard)) : current
      if (!sources.length) continue
      for (const spray of palette) {
        if (previous && spray.kind === 'spark') continue
        const count = previous ? Math.min(7, sources.length) : spray.count
        for (let i = 0; i < count && particles.length < capacity; i++) {
          const body = sources[i % sources.length].body
          const dust = spray.kind === 'dust'
          const spark = spray.kind === 'spark'
          const angle = between(0, Math.PI * 2)
          const speed = dust ? between(2.1, 4.8) : spark ? between(4, 7) : between(1.2, 4.2)
          const velocity = new Vector3(Math.sin(angle) * speed, between(0.2, dust ? 0.7 : 2), Math.cos(angle) * speed)
          velocity.addScaledVector(body.linvel(), 0.22)
          const size = dust ? between(0.4, 0.75) : spark ? between(0.08, 0.19) : between(0.023, 0.055)
          particles.push({
            owner: piece.id, kind: spray.kind, age: 0,
            position: new Vector3().copy(body.translation()), velocity,
            color: new Color(spray.color).multiplyScalar(between(0.7, 1.35)),
            lifetime: dust ? between(0.48, 1.05) : spark ? between(0.18, 0.31) : between(0.46, 0.9),
            size: size * (piece.definition.size?.factor ?? 1), spin: between(-18, 18),
          })
        }
      }
    }
    return particles.length
  }
}

// A single batch of camera-facing soft puffs. The alpha falls to zero
// before the edge of each quad, including when viewed close up.
function dustBatch() {
  const plane = new PlaneGeometry()
  plane.setAttribute('opacity', new InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(DynamicDrawUsage))
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `
      attribute float opacity;
      varying vec4 tint;
      varying vec2 offset;
      void main() {
        tint = vec4(instanceColor, opacity);
        offset = 2.0 * uv - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec4 tint;
      varying vec2 offset;
      void main() {
        float falloff = max(0.0, 1.0 - dot(offset, offset));
        gl_FragColor = vec4(tint.rgb, tint.a * falloff * falloff);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  return new InstancedMesh(plane, material, capacity)
}

export class ParticleDisplay {
  readonly group = new Group()
  private readonly simulation = new FractureParticles()
  private readonly transform = new Object3D()
  private readonly target = new Vector3()
  private readonly dust = dustBatch()
  private readonly chips = new InstancedMesh(new TetrahedronGeometry(1), new MeshStandardMaterial({ roughness: 0.8 }), capacity)
  private readonly glass = new InstancedMesh(new TetrahedronGeometry(1), new MeshStandardMaterial({ roughness: 0.12, metalness: 0.45 }), capacity)
  private readonly sparks = new InstancedMesh(new TetrahedronGeometry(1), new MeshBasicMaterial({
    blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false,
  }), capacity)
  private readonly batches = { chip: this.chips, glass: this.glass, dust: this.dust, spark: this.sparks }

  constructor() {
    for (const mesh of Object.values(this.batches)) {
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.frustumCulled = false
      mesh.visible = false
      this.group.add(mesh)
    }
  }

  update(pieces: ReadonlyMap<number, WorkpieceInstance>, plateY: number, camera: Camera, dt: number) {
    const active = this.simulation.advance(pieces, plateY, dt)
    for (const mesh of Object.values(this.batches)) mesh.count = 0
    const object = this.transform
    for (const p of this.simulation.particles) {
      const mesh = this.batches[p.kind]
      const i = mesh.count++
      const t = p.age / p.lifetime
      const size = p.size * Math.min(1, (1 - t) * 4)
      object.position.copy(p.position)
      if (p.kind === 'dust') {
        object.quaternion.copy(camera.quaternion)
        object.scale.setScalar(p.size * (0.45 + 1.65 * t))
        mesh.geometry.attributes.opacity.setX(i, 0.49 * (1 - t) ** 2)
      } else if (p.kind === 'spark') {
        object.lookAt(this.target.addVectors(p.velocity, p.position))
        object.scale.set(size * 0.085, size * 0.085, size)
      } else {
        const angle = p.spin * (1 + p.age)
        object.rotation.set(angle, angle * 1.7, angle * 0.3)
        if (p.kind === 'glass') object.scale.set(size * 0.16, size * 0.42, size * 1.65)
        else object.scale.set(size, size * 0.65, size * 0.8)
      }
      object.updateMatrix()
      mesh.setMatrixAt(i, object.matrix)
      mesh.setColorAt(i, p.color)
    }
    for (const mesh of Object.values(this.batches)) {
      mesh.visible = mesh.count > 0
      if (!mesh.visible) continue
      mesh.instanceMatrix.needsUpdate = true
      mesh.instanceColor!.needsUpdate = true
    }
    if (this.dust.visible) this.dust.geometry.attributes.opacity.needsUpdate = true
    return active > 0
  }

  dispose() {
    for (const mesh of Object.values(this.batches)) {
      mesh.dispose()
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }
}
