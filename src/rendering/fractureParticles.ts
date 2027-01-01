import {
  AdditiveBlending, CustomBlending, DataTexture, DoubleSide, LatheGeometry, LinearFilter, Vector2, Color, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh,
  MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, OctahedronGeometry, PlaneGeometry, Quaternion, ShaderMaterial, SphereGeometry, SRGBColorSpace,
  TetrahedronGeometry, Vector3, type Camera,
} from 'three'
import { waxColors } from '../objects/crayons'
import type { RigidFragment } from '../objects/fracturePhysics'
import { clockParts } from '../objects/clockModel'
import { dropStride, mostDrops } from '../objects/lampPour'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { WorkpieceId } from '../objects/workpieceDefinitions'
import { headRise, pressHeads, type PressHead } from '../simulation/pressHeads'
import { lampViolet, type BedLiquid } from '../simulation/bedLiquid'
import { addMark, markLimit, spreadTime, type Mark, type Residue } from '../simulation/trial'
import { bedTop, floorY, plateHalfDepth, plateHalfHeight, plateHalfWidth } from '../simulation/rig.mjs'
import { LiquidDisplay } from './bedLiquid'
import { PaintDisplay, PaintStream } from './bedPaint'
import { BroomSweep } from './broomSweep'
import { crackSite, debrisSites } from './debrisSeams'
import { LiquidSurface } from './liquidSurface'
import { contactPrints } from './contactPrints'
import { surfaceNoise } from './surfaceNoise'

type Kind = 'dust' | 'chip' | 'glass' | 'spark' | 'juice' | 'splinter' | 'yolk'
interface Spray {
  kind: Exclude<Kind, 'yolk'>
  count: number
  color: string
}

const sprays: Partial<Record<WorkpieceId, Spray[]>> = {
  brick: [
    { kind: 'dust', count: 32, color: '#b0705a' },
    { kind: 'chip', count: 42, color: '#74301f' },
  ],
  tile: [
    { kind: 'dust', count: 18, color: '#d9b9a2' },
    { kind: 'chip', count: 22, color: '#b5714f' },
    { kind: 'chip', count: 8, color: '#e6e1d3' },
  ],
  crate: [
    { kind: 'dust', count: 12, color: '#cda373' },
    { kind: 'chip', count: 10, color: '#b57840' },
    { kind: 'splinter', count: 24, color: '#edbc7b' },
  ],
  ice: [
    { kind: 'dust', count: 10, color: '#e8faff' },
    { kind: 'glass', count: 36, color: '#b5e5fc' },
  ],
  glass: [
    { kind: 'dust', count: 8, color: '#c7eee8' },
    { kind: 'glass', count: 56, color: '#7fcab5' },
  ],
  melon: [{ kind: 'juice', count: 126, color: '#bb0e23' }],
  egg: [
    { kind: 'juice', count: 27, color: '#ffb840' },
    { kind: 'chip', count: 12, color: '#ffebce' },
  ],
  apple: [{ kind: 'juice', count: 31, color: '#ffc86d' }],
  bulb: [
    { kind: 'dust', count: 12, color: '#deeff5' },
    { kind: 'glass', count: 38, color: '#b8deed' },
  ],
  dolls: [
    { kind: 'dust', count: 10, color: '#e7bf8e' },
    { kind: 'splinter', count: 17, color: '#d7a977' },
  ],
  crayons: [{ kind: 'chip', count: 8, color: '#ffffff' }],
  geode: [
    { kind: 'dust', count: 22, color: '#b39881' },
    { kind: 'chip', count: 18, color: '#937a68' },
    { kind: 'glass', count: 20, color: '#ad71f5' },
  ],
  piggy: [
    { kind: 'dust', count: 16, color: '#ffe1cc' },
    { kind: 'chip', count: 24, color: '#ff919a' },
  ],
  mug: [{ kind: 'chip', count: 21, color: '#ab9078' }],
  soap: [
    { kind: 'chip', count: 30, color: '#86c49d' },
    { kind: 'chip', count: 16, color: '#b9e2c6' },
  ],
  concrete: [
    { kind: 'dust', count: 48, color: '#b9b5aa' },
    { kind: 'chip', count: 42, color: '#7d7a70' },
  ],
  laptop: [
    { kind: 'glass', count: 26, color: '#accad7' },
    { kind: 'spark', count: 22, color: '#ff8b23' },
  ],
  toycar: [{ kind: 'glass', count: 44, color: '#a9cfd0' }],
  alarmclock: [{ kind: 'glass', count: 40, color: '#d5e4e0' }],
  lavalamp: [{ kind: 'glass', count: 60, color: '#cfe6e2' }],
  keyboard: [
    { kind: 'chip', count: 20, color: '#14424c' },
    { kind: 'chip', count: 9, color: '#2f7348' },
  ],
}

interface Particle {
  owner: WorkpieceInstance
  transferred?: boolean
  fine?: boolean
  landedAt?: number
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
// shortcut: only the newest stains are drawn, merge them into a texture if a bench ever needs more.
const stainLimit = 1500
/** Puffs of dust along a crack, from the first one to the break. */
const crackPuffs = 8
const between = (min: number, max: number) => min === max ? min : min + Math.random() * (max - min)

const debris = { speed: [1.2, 4.2], size: [0.023, 0.055], lifetime: [0.46, 0.9] } as const
const ranges = {
  chip: debris, glass: debris, splinter: debris,
  dust: { speed: [2.1, 4.8], size: [0.4, 0.75], lifetime: [0.48, 1.05] },
  spark: { speed: [4, 7], size: [0.08, 0.19], lifetime: [0.18, 0.31] },
  juice: { speed: [0.65, 3.6], size: [0.009, 0.032], lifetime: [Infinity, Infinity] },
} as const

// Scarf, dress and gilding from the painted shells in matryoshka.py.
const enamel = [0xbb1427, 0x103c43, 0xffcb60, 0x007872, 0xdf7210, 0x364d9d]

/** Transfer once on each surface. Moving debris can still bounce after leaving a trace. */
function transfer(p: Particle, marks: Mark[], head?: PressHead, y = 0) {
  const id = p.owner.definition.id
  let color = p.color.getHex()
  let kind: Mark['kind']
  let size = p.size
  if (p.kind === 'juice') kind = 'juice'
  else if (id === 'ice') {
    kind = 'water'
    color = 0x769dab
  } else if (id === 'crayons') kind = 'wax'
  else if (p.kind === 'spark') {
    kind = 'graphite'
    color = 0x292931
    size *= 0.22
  } else if (id === 'dolls') {
    kind = 'paint'
  } else {
    if (head || p.fine || p.kind === 'splinter') return
    kind = 'fragment'
  }
  const { x, z } = p.position
  if (kind === 'paint') {
    // Replace instead of mutating a dab shared with an undo snapshot.
    for (let i = marks.length - 1; i >= 0; i--) {
      const other = marks[i]
      if (other.kind !== 'paint' || other.head !== head || other.color === color) continue
      if (Math.hypot(other.x - x, other.z - z, other.y - y) > size + other.size) continue
      color = new Color(color).lerp(new Color(other.color), 0.5).getHex()
      marks[i] = { ...other, color }
      break
    }
  }
  const turn = Math.atan2(-p.velocity.z, p.velocity.x)
  addMark(marks, { kind, head, x, y, z, turn, size, color })
}

export class FractureParticles {
  private residue?: Residue
  readonly particles: Particle[] = []
  /** Share of the loose debris to show. Juice is always complete, because its stains stay with the scene. */
  density = 1
  private readonly seen = new WeakMap<WorkpieceInstance, readonly RigidFragment[]>()
  private readonly yolks = new WeakSet<WorkpieceInstance>()
  private readonly cracked = new WeakMap<WorkpieceInstance, number>()

  advance(pieces: ReadonlyMap<number, WorkpieceInstance>, plateY: number, dt: number, residue: Residue, head: PressHead = 'flat') {
    const particles = this.particles
    if (residue !== this.residue) {
      particles.length = 0
      this.residue = residue
    }
    const gap = plateY - plateHalfHeight
    let alive = 0
    for (const p of particles) {
      p.age += dt
      if (pieces.get(p.owner.id) !== p.owner) continue
      if (p.age >= p.lifetime) {
        // Frost melts instead of settling.
        if (p.kind === 'dust' && p.position.y >= 0 && p.owner.definition.id !== 'ice') residue.dust.push(splat(p))
        continue
      }
      if (p.kind === 'juice' && p.landedAt !== undefined && p.age - p.landedAt >= spreadTime(p.size)) {
        residue.juice.push(splat(p))
        continue
      }
      particles[alive++] = p
      if (p.landedAt !== undefined && (p.kind === 'juice' || p.kind === 'yolk')) {
        if (p.kind === 'yolk' && p.owner.yolk && p.position.y === 0 && head === 'flat') {
          p.owner.yolk.flattening = Math.max(p.owner.yolk.flattening, 1 - Math.max(0, gap) / (p.size * 0.87))
        }
        continue
      }
      const dust = p.kind === 'dust'
      if (dust) p.velocity.multiplyScalar(Math.exp(-3.2 * dt))
      p.velocity.y += (dust ? 0.38 : -9.81) * dt
      const previousY = p.position.y
      const pos = p.position.addScaledVector(p.velocity, dt)
      const onBed = Math.abs(pos.x) < plateHalfWidth && Math.abs(pos.z) < plateHalfDepth && previousY >= 0
      const floor = onBed ? 0 : floorY
      const rise = onBed ? headRise[head](pos.x, pos.z) : Infinity
      if (pos.y > gap + rise && (head === 'flat' || rise <= pressHeads[head].length)) {
        pos.y = gap + rise
        if (!dust && p.kind !== 'yolk' && !p.transferred) {
          transfer(p, residue.marks, head, rise)
          p.transferred = true
        }
        p.velocity.y = -Math.abs(p.velocity.y) * 0.32
      }
      if (pos.y < floor) {
        pos.y = floor
        if (p.kind === 'juice' || p.kind === 'yolk') {
          p.landedAt = p.age
          // A thin wet film lets the dark steel show through.
          if (p.kind === 'juice') p.color.multiplyScalar(0.4)
          p.velocity.setScalar(0)
          if (p.kind === 'yolk') p.owner.yolk = { x: pos.x, y: pos.y, z: pos.z, flattening: 0 }
          continue
        }
        if (onBed && !dust && p.landedAt === undefined) {
          transfer(p, residue.marks)
          p.landedAt = p.age
        }
        p.velocity.y = Math.abs(p.velocity.y) * 0.32
        p.velocity.multiplyScalar(0.75)
      }
    }
    particles.length = alive
    // Each fracture replaces the fragment array. Only new bodies eject
    // material, even if several shards split between rendered frames.
    for (const piece of pieces.values()) {
      const current = piece.fragments
      if (piece.definition.id === 'egg' && current && !this.yolks.has(piece)) {
        this.yolks.add(piece)
        if (piece.yolk || !piece.restoredFragments) particles.push(yolk(piece, current))
      }
      const palette = sprays[piece.definition.id]
      if (!current) this.crackDust(piece, palette?.find(({ kind }) => kind === 'dust'))
      const previous = this.seen.get(piece) ?? piece.restoredFragments
      if (!palette || !current || previous === current) continue
      this.seen.set(piece, current)
      const laptop = piece.definition.id === 'laptop'
      const keyboard = piece.definition.id === 'keyboard'
      const snapped = keyboard && previous?.some(shard => shard.geometry.keyboard!.crease)
      const sources = current.filter(shard => !shard.geometry.bulbBase && shard.geometry.dollScale === undefined && !previous?.includes(shard)
        && (!shard.geometry.crayon || shard.geometry.crayon.pressed)
        && current.length > (laptop ? 2 : 0)
        // Caps come off whole. Only the case sheds chips, once.
        && (!keyboard || (!snapped && shard.geometry.keyboard!.crease))
        // Only the windows of a car shatter.
        && (!shard.geometry.toyCar || shard.geometry.toyCar.piece! > 5)
        && (!shard.geometry.clock || clockParts[shard.geometry.clock.piece].kind === 'splinter')
        // Only the bottle of a lamp shatters. Its metal and wax bend.
        && !shard.geometry.lamp)
      // A laptop's hinge gives first. Its glass sprays as the display cracks, and its battery sparks as the case bursts.
      const firstBreak = laptop ? previous?.length === 2 || sources.some(shard => shard.geometry.laptop === 'part') : keyboard || ['toycar', 'alarmclock'].includes(piece.definition.id) || !previous
      if (!sources.length || particles.length >= capacity) continue
      const sample = debrisSites(piece.fractureDefinition, sources, previous)
      const lamp = piece.definition.id === 'lavalamp'
      for (const spray of palette) {
        if (!firstBreak && spray.kind === 'spark') continue
        const from = laptop ? sources.filter(shard => shard.geometry.laptop === (spray.kind === 'spark' ? 'part' : 'screen')) : sources
        if (!from.length) continue
        const range = ranges[spray.kind]
        const full = firstBreak ? spray.count : Math.min(7, from.length)
        const count = spray.kind === 'juice' ? full : Math.ceil(full * this.density)
        const solid = spray.kind !== 'juice' && spray.kind !== 'spark'
        const dust = spray.kind === 'dust'
        const melon = piece.definition.id === 'melon'
        const scale = (piece.definition.size?.factor ?? 1) * (piece.definition.id === 'glass' ? 0.62 : 1)
        for (let i = 0; i < count && particles.length < capacity; i++) {
          const site = solid && sample ? sample() : undefined
          if (solid && sample && !site) break
          const { body, geometry } = site?.shard ?? from[i % from.length]
          // Reserve part of the existing burst for fines. A later split
          // sheds a few short-lived slivers instead of another full spray.
          const fine = solid && !dust && (!firstBreak || i % 3 === 2)
          // Juice follows the opening seams. Smaller drops travel furthest.
          const motion = body.linvel()
          const angle = melon && firstBreak
            ? Math.atan2(motion.x, motion.z) + between(-0.48, 0.48)
            : between(0, Math.PI * 2)
          const speed = between(range.speed[0], range.speed[1]) * (fine ? 0.53 : site ? 0.74 : lamp ? 0.6 : 1)
          const velocity = new Vector3(Math.sin(angle) * speed, between(0.2, dust ? 0.7 : 2), Math.cos(angle) * speed)
          if (site) {
            velocity.multiplyScalar(0.45).addScaledVector(site.outward, speed * 0.7)
            velocity.addScaledVector(motion, 0.55)
          } else velocity.addScaledVector(motion, 0.22)
          const size = melon || lamp ? between(0.004, 0.023 - 0.004 * speed) : between(range.size[0], range.size[1])
          let relativeSize = site ? 0.78 : 1
          if (fine) relativeSize = 0.28
          else if (dust && site) relativeSize = firstBreak ? 0.74 : 0.42
          const pigment = piece.definition.id === 'dolls' && spray.kind === 'splinter' ? enamel[i % enamel.length]
            : piece.definition.id === 'mug' && i % 4 === 1 ? '#25343d' : spray.color
          particles.push({
            owner: piece, kind: spray.kind, age: 0, fine,
            position: site?.position ?? new Vector3().copy(body.translation()), velocity,
            color: (geometry.crayon ? new Color().fromArray(waxColors[geometry.crayon.stick]) : new Color(pigment)).multiplyScalar(between(0.7, 1.35)),
            lifetime: between(range.lifetime[0], range.lifetime[1]) * (fine ? 0.62 : 1),
            size: size * scale * relativeSize,
            spin: between(-18, 18) * (fine ? 1.65 : 1),
          })
        }
      }
    }
    // A settled yolk stays for good, but needs no further frames.
    return particles.filter(p => p.kind !== 'yolk' || p.landedAt === undefined ||
      (p.landedAt >= 0 && p.age - p.landedAt < 0.36)).length
  }

  /** An opening crack breathes a little dust before the piece gives way. */
  private crackDust(piece: WorkpieceInstance, dust?: Spray) {
    const { cracking } = piece
    // A restored piece may already be cracked.
    const before = this.cracked.get(piece) ?? cracking
    this.cracked.set(piece, cracking)
    if (!dust) return
    const opened = Math.floor(cracking * crackPuffs) - Math.floor(before * crackPuffs)
    for (let i = 0; i < Math.ceil(opened * this.density) && this.particles.length < capacity; i++) {
      const site = crackSite(piece)
      if (!site) return
      this.particles.push({
        owner: piece, kind: 'dust', age: 0, position: site.position,
        velocity: site.outward.multiplyScalar(between(0.4, 0.9)),
        color: new Color(dust.color).multiplyScalar(between(0.8, 1.2)),
        lifetime: between(0.4, 0.75), size: between(0.09, 0.17) * (piece.definition.size?.factor ?? 1), spin: between(-6, 6),
      })
    }
  }
}

const splat = ({ position: { x, y, z }, size, spin, color }: Particle) => ({ x, y, z, size, turn: spin, color: color.getHex() })

// One permanent yolk per broken egg. It drops from the shell's centre,
// or reappears where it settled when the scene is restored.
function yolk(owner: WorkpieceInstance, fragments: readonly RigidFragment[]): Particle {
  const position = new Vector3()
  if (owner.yolk) position.copy(owner.yolk)
  else {
    for (const { body } of fragments) position.add(body.translation())
    position.divideScalar(fragments.length)
  }
  return {
    owner, kind: 'yolk', age: 0, lifetime: Infinity, landedAt: owner.yolk ? -1 : undefined,
    position, velocity: new Vector3(0, -0.5, 0), color: new Color('#ee6600'),
    size: 0.15 * (owner.definition.size?.factor ?? 1), spin: 0,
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

// What spreads past the edge of the bed runs off it, instead of hanging in the air.
const cutAtBedEdge: MeshStandardMaterial['onBeforeCompile'] = shader => {
  shader.vertexShader = 'varying vec3 spill;\n' + shader.vertexShader.replace('#include <project_vertex>', `
    #include <project_vertex>
    // Only a spill resting on the bed is centred at its height. The rest is falling, on the floor or in the vacuum.
    spill = vec3((modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xz, step(abs(instanceMatrix[3].y), 0.002));
  `)
  shader.fragmentShader = 'varying vec3 spill;\n' + shader.fragmentShader.replace('#include <clipping_planes_fragment>', `
    #include <clipping_planes_fragment>
    if (spill.z > 0.5 && max(abs(spill.x), abs(spill.y)) > 0.99) discard;
  `)
}

// A spreading drop catches on the ground steel. Keep its outline tied to the
// drop's size so it survives the handoff to residue and the vacuum.
const juiceSpill: MeshStandardMaterial['onBeforeCompile'] = (shader, renderer) => {
  cutAtBedEdge(shader, renderer)
  shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', /* glsl */ `
    #include <begin_vertex>
    float thickness = length(instanceMatrix[1].xyz);
    float spread = length(instanceMatrix[0].xyz);
    if (spread > 5.0 * thickness) {
      float phase = thickness * 2300.0;
      float angle = uv.x * 6.2831853;
      float rim = 0.13 * sin(3.0 * angle + phase) + 0.08 * sin(5.0 * angle - phase)
                + 0.055 * sin(9.0 * angle + 2.0 * phase);
      transformed.xz *= 1.0 + rim * smoothstep(5.0, 15.0, spread / thickness);
    }
  `)
}

// A landed drop flattens into a thin film with a denser meniscus. Use the
// same instance dimensions for fresh drops, saved stains and vacuum pickup.
const juiceFilm: MeshStandardMaterial['onBeforeCompile'] = (shader, renderer) => {
  juiceSpill(shader, renderer)
  shader.vertexShader = 'varying vec2 filmAt;\n' + shader.vertexShader.replace('#include <project_vertex>', /* glsl */ `
    float filmSpread = smoothstep(5.0, 17.0, spread / max(thickness, 0.00001));
    #ifdef USE_INSTANCING_COLOR
      filmSpread *= 1.0 - smoothstep(0.12, 0.32, instanceColor.g / max(instanceColor.r, 0.001));
    #endif
    filmAt = vec2(filmSpread, abs(position.y));
    transformed.xz *= 1.0 + 0.14 * filmSpread;
    #include <project_vertex>
  `)
  shader.fragmentShader = 'varying vec2 filmAt;\n' + shader.fragmentShader.replace('#include <color_fragment>', /* glsl */ `
    #include <color_fragment>
    float rim = 1.0 - smoothstep(0.0, 0.42, filmAt.y);
    diffuseColor.a *= mix(1.0, 0.60 + 0.25 * rim + 0.13 * filmAt.y, filmAt.x);
  `)
}

// Glass only refracts what counts as opaque. This blends all the same, and comes after everything solid.
const seenThroughGlass = { blending: CustomBlending }

// Every settled puff is painted into one texture over the bed, so drawing the dust costs the same after every crush.
class DustFilm {
  private static readonly cells = 128
  private static readonly width = bedTop
  private readonly texture = new DataTexture(new Uint8Array(DustFilm.cells ** 2 * 4), DustFilm.cells, DustFilm.cells)
  readonly mesh = new Mesh(new PlaneGeometry(DustFilm.width, DustFilm.width).rotateX(-Math.PI / 2), new MeshStandardMaterial({
    map: this.texture, color: '#a4a4a4', roughness: 1, ...seenThroughGlass, depthWrite: false,
  }))
  private source?: Residue['dust']
  private painted = 0

  constructor(sweep: BroomSweep) {
    this.texture.colorSpace = SRGBColorSpace
    this.texture.minFilter = this.texture.magFilter = LinearFilter
    this.mesh.material.onBeforeCompile = shader => {
      shader.uniforms.sweepEdge = sweep.edge
      shader.uniforms.sweepDirection = { value: sweep.direction }
      shader.fragmentShader = 'uniform float sweepEdge; uniform vec2 sweepDirection;\n' + surfaceNoise + shader.fragmentShader.replace('#include <map_fragment>', `
        #include <map_fragment>
        // Clumps down to single grains of a millimetre. Each layer is turned, so no grid shows,
        // and fades out before its grains get smaller than a pixel.
        vec2 at = vMapUv * ${DustFilm.width};
        float along = dot((vMapUv - 0.5) * vec2(1.0, -1.0) * ${DustFilm.width}, sweepDirection);
        diffuseColor.a *= smoothstep(sweepEdge - 0.09, sweepEdge + 0.09, along);
        float pixel = max(length(dFdx(at)), length(dFdy(at)));
        float clumps = 0.0;
        for (float size = 0.014; size > 0.0008; size *= 0.55) {
          at = mat2(0.8, 0.6, -0.6, 0.8) * at;
          clumps += (grain(vec3(at / size, size * 1000.0)) - 0.5) * (1.0 - smoothstep(0.4, 1.0, pixel / size));
        }
        diffuseColor.a = clamp(0.7 * diffuseColor.a * (1.0 + 0.7 * clumps), 0.0, 1.0);
        diffuseColor.rgb *= 1.0 + 0.2 * clumps;
      `)
    }
    this.mesh.receiveShadow = true
    this.mesh.visible = false
    // Over the solid things and under the stains.
    this.mesh.renderOrder = 1
    this.mesh.position.y = 0.001
  }

  update(dust: Residue['dust']) {
    if (dust !== this.source) {
      this.source = dust
      this.painted = 0
      this.texture.image.data!.fill(0)
    }
    this.mesh.visible = dust.length > 0
    if (this.painted === dust.length) return
    while (this.painted < dust.length) this.paint(dust[this.painted++])
    this.texture.needsUpdate = true
  }

  private paint({ x, z, size, color }: Residue['dust'][number]) {
    const { cells, width } = DustFilm
    const data = this.texture.image.data!
    const rgb = [color >> 16, color >> 8 & 255, color & 255]
    // The first row of the texture is the front edge of the bed.
    const column = (x / width + 0.5) * cells, row = (0.5 - z / width) * cells
    const radius = size * 0.75 / width * cells
    for (let j = Math.max(0, Math.ceil(row - radius)); j < Math.min(cells, row + radius); j++) {
      for (let i = Math.max(0, Math.ceil(column - radius)); i < Math.min(cells, column + radius); i++) {
        const falloff = Math.max(0, 1 - ((i - column) ** 2 + (j - row) ** 2) / radius ** 2)
        const added = 0.4 * falloff * falloff
        const at = (j * cells + i) * 4
        const alpha = data[at + 3] / 255
        const total = alpha + (1 - alpha) * added
        if (!total) continue
        for (let c = 0; c < 3; c++) data[at + c] = Math.round(data[at + c] + (rgb[c] - data[at + c]) * added / total)
        data[at + 3] = Math.round(total * 255)
      }
    }
  }

  dispose() {
    this.texture.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}

// A glossy meniscus around a thin transparent film. Use the same landed
// position as the yolk so undo, replay and scene restore need no second event.
function albumen() {
  const film = new LatheGeometry([
    new Vector2(1, 0), new Vector2(0.999, 0.24), new Vector2(0.993, 0.52), new Vector2(0.98, 0.61),
    new Vector2(0.88, 0.34), new Vector2(0.6, 0.4), new Vector2(0, 1),
  ], 80)
  const p = film.attributes.position
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), a = Math.atan2(z, x)
    const r = 1 + 0.085 * Math.sin(3 * a) + 0.06 * Math.cos(5 * a) + 0.025 * Math.sin(11 * a)
    p.setXYZ(i, r * x, p.getY(i), r * z)
  }
  film.computeVertexNormals()
  return new InstancedMesh(film, new MeshStandardMaterial({
    color: '#787650', roughness: 0.17, transparent: true, opacity: 0.32, depthWrite: false,
  }), capacity)
}

// Six uneven corners give a tumbling chip a changing silhouette. All
// ceramic and stone particles share this eight-triangle mesh.
function chipGeometry() {
  const mesh = new OctahedronGeometry(1)
  const p = mesh.attributes.position
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0) p.setXYZ(i, 0.32, 0.65, -0.21)
    else if (p.getZ(i) > 0) p.setXYZ(i, -0.23, 0.16, 0.7)
    else if (p.getX(i) < 0) p.setXYZ(i, -0.69, -0.2, -0.15)
  }
  mesh.computeVertexNormals()
  return mesh.scale(0.68, 0.68, 0.68)
}

function liquidBatch(width: number, height: number, limit: number, opacity = 0.6) {
  const mesh = new InstancedMesh(new SphereGeometry(1, width, height), new MeshStandardMaterial({
    roughness: 0.14, ...seenThroughGlass, opacity, depthWrite: false,
  }), limit)
  mesh.renderOrder = 2
  return mesh
}

function disposeDabs(mesh: ReturnType<PaintDisplay['dabs']>) {
  mesh.dispose()
  mesh.geometry.dispose()
  mesh.material.dispose()
}

export class ParticleDisplay {
  readonly group = new Group()
  private readonly simulation = new FractureParticles()
  private readonly transform = new Object3D()
  private readonly target = new Vector3()
  private readonly tint = new Color()
  private readonly dust = dustBatch()
  readonly sweep = new BroomSweep()
  private readonly film = new DustFilm(this.sweep)
  private readonly paint = new PaintDisplay(this.sweep)
  private platePaint?: PaintDisplay
  private readonly stream = new PaintStream()
  private readonly chips = new InstancedMesh(chipGeometry(), new MeshStandardMaterial({ roughness: 0.8 }), capacity)
  private readonly glass = new InstancedMesh(new TetrahedronGeometry(1), new MeshStandardMaterial({ roughness: 0.12, metalness: 0.45 }), capacity)
  private readonly juice = liquidBatch(32, 8, capacity + stainLimit)
  /** Drops of a burst lamp in the air. */
  private readonly drops = liquidBatch(8, 6, 4 * mostDrops, 0.75)
  private readonly floorPools = new Map<BedLiquid, LiquidDisplay>()
  private readonly liquid = new LiquidDisplay(this.sweep, seenThroughGlass)
  // Drawn after the solid things, but it hides its own far side.
  private readonly pour = new LiquidSurface(new MeshStandardMaterial({ color: '#280c78', roughness: 0.08, ...seenThroughGlass, opacity: 0.88 }))
  private readonly yolks = new InstancedMesh(new SphereGeometry(1, 28, 14), new MeshStandardMaterial({
    roughness: 0.12, side: DoubleSide,
  }), capacity)
  private readonly splinters = new InstancedMesh(new TetrahedronGeometry(1), new MeshStandardMaterial({
    roughness: 0.94,
  }), capacity)
  private readonly sparks = new InstancedMesh(new TetrahedronGeometry(1), new MeshBasicMaterial({
    blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false,
  }), capacity)
  private readonly smears = new InstancedMesh(new SphereGeometry(1, 16, 6), new MeshStandardMaterial({
    roughness: 0.54,
  }), markLimit)
  private readonly wet = new InstancedMesh(new SphereGeometry(1, 24, 8), new MeshStandardMaterial({
    roughness: 0.1, transparent: true, opacity: 0.58, depthWrite: false,
  }), markLimit)
  private readonly embedded = new InstancedMesh(chipGeometry(), new MeshStandardMaterial({ roughness: 0.53 }), markLimit)
  private readonly pulp = contactPrints(true)
  private readonly powder = contactPrints(false)
  private readonly whites = albumen()
  private readonly batches = { powder: this.powder, pulp: this.pulp, white: this.whites, yolk: this.yolks, juice: this.juice, drop: this.drops, splinter: this.splinters, chip: this.chips, glass: this.glass, dust: this.dust, spark: this.sparks, smear: this.smears, wet: this.wet, embedded: this.embedded }

  constructor() {
    for (const mesh of Object.values(this.batches)) {
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.frustumCulled = false
      mesh.visible = false
      this.group.add(mesh)
    }
    for (const mesh of [this.whites, this.yolks, this.embedded]) mesh.material.onBeforeCompile = cutAtBedEdge
    this.juice.material.onBeforeCompile = juiceFilm
    this.juice.receiveShadow = true
    for (const mesh of [this.wet, this.smears]) {
      mesh.material.onBeforeCompile = juiceSpill
      mesh.receiveShadow = true
    }
    this.pour.mesh.renderOrder = 3
    this.group.add(this.film.mesh, this.paint.mesh, this.stream.group, this.liquid.mesh, this.pour.mesh, this.sweep.group)
  }

  set density(share: number) { this.simulation.density = share }

  /** Gives each batch its instance colours, which select the shader variant, so it can compile before the first spray. */
  prepareWarmup() {
    for (const mesh of Object.values(this.batches)) mesh.setColorAt(0, new Color())
  }

  /** Makes one of everything visible while `draw` runs. The batches hold a single point. */
  showAll(draw: () => void) {
    const hidden: Object3D[] = []
    this.group.traverse(part => { if (!part.visible) hidden.push(part) })
    const empty = Object.values(this.batches).filter(mesh => !mesh.count)
    for (const mesh of empty) {
      mesh.setMatrixAt(0, new Matrix4().makeScale(0, 0, 0))
      mesh.count = 1
    }
    for (const part of hidden) part.visible = true
    draw()
    for (const part of hidden) part.visible = false
    for (const mesh of empty) mesh.count = 0
  }

  update(pieces: ReadonlyMap<number, WorkpieceInstance>, plateY: number, camera: Camera, dt: number, residue: Residue, head: PressHead = 'flat') {
    const active = this.simulation.advance(pieces, plateY, dt, residue, head)
    if (!this.sweep.group.visible) {
      this.film.update(residue.dust)
      this.paint.update(residue.paint?.amounts, residue.paint?.revision)
      this.liquid.update(residue.liquid)
      const pools = residue.floorLiquid ?? []
      for (const [pool, display] of this.floorPools) {
        if (pools.includes(pool)) continue
        this.group.remove(display.mesh)
        display.dispose()
        this.floorPools.delete(pool)
      }
      for (const pool of pools) {
        let display = this.floorPools.get(pool)
        if (!display) {
          display = new LiquidDisplay(this.sweep, seenThroughGlass, pool.width, pool.height)
          this.floorPools.set(pool, display)
          this.group.add(display.mesh)
        }
        display.update(pool, floorY)
      }
    }
    const film = head === 'flat' ? residue.paint?.plate : undefined
    if (film && !this.platePaint) {
      this.platePaint = new PaintDisplay(this.sweep, 0.0007)
      this.platePaint.mesh.scale.y = -1
      this.group.add(this.platePaint.mesh)
    }
    if (this.platePaint) {
      this.platePaint.update(film)
      this.platePaint.mesh.position.y = plateY - plateHalfHeight - 0.0005
    }
    this.stream.update(residue.paint?.falling)
    this.pour.update(residue.pours)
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
        mesh.geometry.attributes.opacity.setX(i, 0.32 * (1 - t) ** 2)
      } else if (p.kind === 'yolk') {
        // Half the sphere sits below the surface, leaving a low glossy dome.
        const settle = p.landedAt === undefined ? 0 : Math.min(1, (p.age - p.landedAt) / 0.15)
        object.rotation.set(0, 0, 0)
        const flat = p.owner.yolk?.flattening ?? 0
        if (p.landedAt !== undefined) {
          const spread = size * (0.65 + 3.05 * Math.min(1, (p.age - p.landedAt) / 0.36) + 0.38 * flat)
          object.scale.set(spread, size * 0.098, spread * 0.76)
          object.position.y += 0.001
          object.updateMatrix()
          this.whites.setMatrixAt(this.whites.count++, object.matrix)
          object.position.y -= 0.001
        }
        const radius = size * (1 + 0.15 * settle + 0.8 * flat)
        object.scale.set(radius, size * (1 - 0.13 * settle) * (1 - flat), radius * (1 - 0.1 * flat))
      } else if (p.kind === 'juice' && p.landedAt !== undefined) {
        this.poseStain(size, p.spin, (p.age - p.landedAt) / spreadTime(p.size))
      } else if (p.kind === 'juice') {
        object.lookAt(this.target.addVectors(p.velocity, p.position))
        object.scale.set(size, size, size * (1 + 0.24 * p.velocity.length()))
      } else if (p.kind === 'spark') {
        object.lookAt(this.target.addVectors(p.velocity, p.position))
        object.scale.set(size * 0.085, size * 0.085, size)
      } else {
        const angle = p.spin * (1 + p.age)
        object.rotation.set(angle, angle * 1.7, angle * 0.3)
        if (p.fine && p.kind === 'glass') object.scale.set(size * 0.08, size * 0.85, size * 1.3)
        else if (p.fine && p.kind === 'chip') object.scale.set(size * 0.28, size * 0.54, size * 1.2)
        else if (p.kind === 'glass') object.scale.set(size * 0.16, size * 0.42, size * 1.65)
        else if (p.kind === 'splinter') object.scale.set(size * 0.13, size * 0.23, size * 2.8)
        else object.scale.set(size, size * 0.65, size * 0.8)
      }
      object.updateMatrix()
      mesh.setMatrixAt(i, object.matrix)
      mesh.setColorAt(i, p.color)
    }
    for (const mark of residue.marks) {
      if (mark.head && mark.head !== head) continue
      const { kind, turn, size } = mark
      const wet = kind === 'water' || kind === 'juice' || kind === 'paint'
      const print = kind === 'pulp' || kind === 'powder'
      const mesh = print ? this.batches[kind] : kind === 'fragment' ? this.embedded : wet ? this.wet : this.smears
      object.position.copy(mark)
      object.rotation.set(0, turn, 0)
      if (print && mark.head === 'wedge') {
        object.position.y += plateY - plateHalfHeight
        object.position.x += Math.sign(mark.x) * 0.0015
        object.rotation.set(0, 0, turn)
        object.scale.set(mark.stretch ?? 1, 1, 1)
      } else if (print) {
        object.position.y = mark.head ? plateY - plateHalfHeight - 0.0015 : 0.0015
        object.scale.set(mark.stretch ?? 1, 1, 0.85)
      } else if (mark.head) {
        object.position.y += plateY - plateHalfHeight
        // Lay the smear along the inclined face of a blade or cone.
        if (head === 'point' || head === 'wedge') {
          const slope = pressHeads[head].length / pressHeads[head].footprint[0]
          const yaw = head === 'point' ? Math.atan2(-mark.z, mark.x) : mark.x < 0 ? Math.PI : 0
          object.rotation.set(0, yaw, Math.atan(slope))
        }
        object.scale.set(1.7, 0.45, 0.85)
      } else if (kind === 'fragment') object.scale.set(0.9, 0.38, 0.6)
      else if (wet) object.scale.set(2.2, 0.13, 1.45)
      else object.scale.set(3.2, 0.12, kind === 'wax' ? 0.58 : 0.32)
      object.scale.multiplyScalar(size)
      object.updateMatrix()
      mesh.setMatrixAt(mesh.count, object.matrix)
      mesh.setColorAt(mesh.count++, this.tint.set(mark.color))
    }
    // A contaminated face carries its dab when the fragment rolls away.
    for (const piece of pieces.values()) for (const { body, pickup, compression } of piece.fragments ?? []) {
      if (!pickup) continue
      const mesh = pickup.wet ? this.wet : this.smears
      if (mesh.count === markLimit) continue
      object.position.fromArray(pickup.point)
      if (compression) object.position.applyMatrix4(compression)
      object.quaternion.copy(body.rotation())
      object.position.applyQuaternion(object.quaternion).add(body.translation())
      object.quaternion.multiply(new Quaternion().fromArray(pickup.rotation))
      object.scale.set(1, 0.23, 0.68).multiplyScalar(pickup.size)
      object.updateMatrix()
      mesh.setMatrixAt(mesh.count, object.matrix)
      mesh.setColorAt(mesh.count++, this.tint.set(pickup.color))
    }
    for (let index = Math.max(0, residue.juice.length - stainLimit); index < residue.juice.length; index++) {
      const stain = residue.juice[index]
      const mesh = this.juice
      object.position.copy(stain)
      this.poseStain(stain.size, stain.turn, 1)
      object.updateMatrix()
      mesh.setMatrixAt(mesh.count, object.matrix)
      mesh.setColorAt(mesh.count++, this.tint.set(stain.color))
    }
    this.tint.set(lampViolet)
    for (const { drops: d, dropCount, x, y, z, unit } of residue.pours) for (let i = 0; i < dropCount && this.drops.count < 4 * mostDrops; i++) {
      const at = dropStride * i, size = d[at + 6] * unit
      object.position.set(x + d[at] * unit, y + d[at + 1] * unit, z + d[at + 2] * unit)
      const speed = Math.hypot(d[at + 3], d[at + 4], d[at + 5]) * unit
      object.lookAt(this.target.set(d[at + 3], d[at + 4], d[at + 5]).add(object.position))
      object.scale.set(size, size, size * (1 + 0.3 * speed))
      object.updateMatrix()
      this.drops.setMatrixAt(this.drops.count, object.matrix)
      this.drops.setColorAt(this.drops.count++, this.tint)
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

  private poseStain(size: number, turn: number, progress: number) {
    const run = MathUtils.clamp(progress, 0, 1)
    const spread = size * (1 + 2.2 * run * (2 - run))
    this.transform.rotation.set(0, turn, 0)
    this.transform.position.y += 0.001
    this.transform.scale.set(spread, Math.min(0.007, size * 0.17), spread * (0.73 + 0.14 * Math.sin(turn)))
  }

  clean(scene: Residue, camera: Camera, dust: Residue['dust']) {
    const paint = this.paint.dabs(), liquid = this.liquid.dabs()
    this.sweep.start(scene, camera, dust, [this.whites, this.yolks, this.juice, this.smears, this.wet, this.embedded, this.pulp, this.powder], paint.count ? paint : liquid)
    disposeDabs(paint)
    disposeDabs(liquid)
  }

  /** Copies of the spilled eggs, juice and paint, for the vacuum to take and dispose of. */
  spills() {
    const group = new Group()
    for (const mesh of [this.whites, this.yolks, this.juice]) {
      if (!mesh.visible) continue
      const copy = mesh.clone()
      copy.geometry = mesh.geometry.clone()
      copy.material = mesh.material.clone()
      copy.material.onBeforeCompile = mesh.material.onBeforeCompile
      group.add(copy)
    }
    for (const dabs of [this.paint.dabs(), this.liquid.dabs(), ...Array.from(this.floorPools.values(), p => p.dabs())]) {
      if (dabs.count) group.add(dabs)
      else disposeDabs(dabs)
    }
    return group
  }

  dispose() {
    this.sweep.dispose()
    this.film.dispose()
    this.paint.dispose()
    this.platePaint?.dispose()
    this.stream.dispose()
    this.liquid.dispose()
    for (const display of this.floorPools.values()) display.dispose()
    this.pour.dispose()
    for (const mesh of Object.values(this.batches)) {
      mesh.dispose()
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }
}
