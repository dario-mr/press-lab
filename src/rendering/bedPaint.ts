import { BufferAttribute, BufferGeometry, Color, DataTexture, DataUtils, DynamicDrawUsage, Group, HalfFloatType, InstancedMesh, LinearFilter, Matrix4, Mesh, MeshStandardMaterial, SphereGeometry, Vector3 } from 'three'
import { paintDrop, paintHang, paintIndex, paintLead, paintUnit, pigments } from '../objects/paintTubes'
import { tubeMouth } from '../objects/toothpaste'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { fallingAt, fallSpeed, paintAt, paintCell, paintCells, paintFilling, paintFilm, paintGrain, type FallingPaint } from '../simulation/bedPaint'
import { fixedStep } from '../simulation/rig.mjs'
import type { BroomSweep } from './broomSweep'
import { shadeBetweenPlates } from './plateShade'
import { strand, strandFaces } from './toothpaste'

const cells = paintCells, count = cells ** 2

const blurred = new Float32Array(3 * count)

/** Along the rows (a step of 1 square) or the columns. */
function blur(from: Float32Array, to: Float32Array, step: number) {
  for (let i = 0; i < count; i++) {
    const place = step === 1 ? i % cells : Math.floor(i / cells)
    for (let c = 0; c < 3; c++) {
      let sum = 6 * from[3 * i + c]
      if (place > 0) sum += 4 * from[3 * (i - step) + c]
      if (place > 1) sum += from[3 * (i - 2 * step) + c]
      if (place < cells - 1) sum += 4 * from[3 * (i + step) + c]
      if (place < cells - 2) sum += from[3 * (i + 2 * step) + c]
      to[3 * i + c] = sum / 16
    }
  }
}

/** A trace of another colour hardly shows. */
const dominance = 1.8
const tint = (channels: readonly number[]) => `vec3(${channels.map(channel => Math.log(channel + 0.004).toFixed(4)).join(', ')})`

// The squares are far bigger than a pixel. Smoothing between them here keeps seams, shine and outline free of steps.
const paintShader = /* glsl */ `
  uniform mat3 normalMatrix;
  uniform float film;
  uniform sampler2D paintMap;
  varying vec2 onBed;

  // A cubic B-spline from four linear samples.
  vec3 paintDepths(vec2 at) {
    vec2 cell = (at / ${paintCell.toFixed(8)} + ${(cells / 2).toFixed(1)}) - 0.5;
    vec2 f = fract(cell), g = 1.0 - f;
    cell -= f;
    vec2 w0 = g * g * g / 6.0, w3 = f * f * f / 6.0;
    vec2 w1 = 2.0 / 3.0 - f * f * (2.0 - f) / 2.0;
    vec2 near = w0 + w1, far = 1.0 - near;
    vec2 a = (cell - 0.5 + w1 / near) / ${cells.toFixed(1)}, b = (cell + 1.5 + w3 / far) / ${cells.toFixed(1)};
    return near.y * (near.x * texture2D(paintMap, a).rgb + far.x * texture2D(paintMap, vec2(b.x, a.y)).rgb)
      + far.y * (near.x * texture2D(paintMap, vec2(a.x, b.y)).rgb + far.x * texture2D(paintMap, b).rgb);
  }
  float paintDepth(vec2 at) { return dot(paintDepths(at), vec3(1.0)); }

  // Reads the colours along wandering streaks, so a seam between two looks dragged instead of blurred.
  vec2 dragged(vec2 p) {
    float size = 0.7, reach = 0.24;
    for (int i = 0; i < 4; i++) {
      p.x += reach * sin(size * (2.1 * p.y + 0.8 * p.x + 5.0));
      p.y += reach * sin(size * (1.7 * p.x - 0.9 * p.y + 2.0));
      size *= 2.1;
      reach *= 0.45;
    }
    return p;
  }

  // Pigments darken each other, so blue and yellow make green.
  vec3 paintColor(vec2 at) {
    vec3 here = paintDepths(at), there = paintDepths(dragged(at / ${paintGrain.toFixed(4)}) * ${paintGrain.toFixed(4)});
    float depth = dot(there, vec3(1.0));
    // Streaks fade out where they would reach past the edge of the paint.
    vec3 share = mix(here / max(dot(here, vec3(1.0)), 1e-5), there / max(depth, 1e-5), smoothstep(film, 4.0 * film, depth));
    share = pow(share, vec3(${dominance}));
    share /= max(dot(share, vec3(1.0)), 1e-5);
    return exp(share.x * ${tint(pigments[0])} + share.y * ${tint(pigments[1])} + share.z * ${tint(pigments[2])});
  }
`

/** One continuous paint surface on the bed or the underside of the plate. */
export class PaintDisplay {
  private readonly position = new BufferAttribute(new Float32Array(3 * count), 3)
  private readonly index = new BufferAttribute(new Uint32Array(6 * (cells - 1) ** 2), 1)
  private readonly heights = new Float32Array(count)
  private readonly shares = new Float32Array(3 * count)
  private readonly map = new DataTexture(new Uint16Array(4 * count), cells, cells, undefined, HalfFloatType)
  readonly mesh: Mesh<BufferGeometry, MeshStandardMaterial>
  private source?: Float32Array
  private drawn = -1

  constructor(sweep: BroomSweep, private readonly film = paintFilm) {
    const geometry = new BufferGeometry()
    for (const buffer of [this.position, this.index]) buffer.setUsage(DynamicDrawUsage)
    geometry.setAttribute('position', this.position)
    geometry.setIndex(this.index)
    for (let i = 0; i < count; i++) this.position.setXYZ(i, paintAt(i % cells), 0, paintAt(Math.floor(i / cells)))
    this.map.minFilter = this.map.magFilter = LinearFilter
    const material = new MeshStandardMaterial({ roughness: 0.24, alphaToCoverage: true })
    // Thin at its edge, it would flicker against the steel.
    material.polygonOffset = true
    material.polygonOffsetFactor = material.polygonOffsetUnits = -1
    material.onBeforeCompile = shader => {
      shader.uniforms.film = { value: this.film }
      shader.uniforms.paintMap = { value: this.map }
      shader.uniforms.sweepEdge = sweep.edge
      shader.uniforms.sweepDirection = { value: sweep.direction }
      // The broom gathers it into a ridge and pushes that over the edge.
      shader.vertexShader = 'uniform float sweepEdge; uniform vec2 sweepDirection; varying vec2 onBed;\n' + shader.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);').replace('#include <begin_vertex>', `
        #include <begin_vertex>
        onBed = position.xz;
        float pushed = max(0.0, min(sweepEdge, 1.0) - dot(position.xz, sweepDirection));
        transformed.xz += sweepDirection * pushed;
        transformed.y *= 1.0 - smoothstep(0.85, 1.0, sweepEdge);
      `)
      shader.fragmentShader = paintShader + shader.fragmentShader.replace('#include <color_fragment>', `
        float shore = paintDepth(onBed) - film;
        diffuseColor = vec4(paintColor(onBed), clamp(shore / max(fwidth(shore), 1e-6) + 0.5, 0.0, 1.0));
        if (diffuseColor.a <= 0.0) discard;
      `).replace('#include <normal_fragment_begin>', `
        vec2 ahead = vec2(${paintCell.toFixed(8)}, 0.0);
        vec2 slope = vec2(paintDepth(onBed + ahead.xy) - paintDepth(onBed - ahead.xy), paintDepth(onBed + ahead.yx) - paintDepth(onBed - ahead.yx)) / (2.0 * ahead.x);
        vec3 normal = normalize(normalMatrix * vec3(-slope.x, 1.0, -slope.y));
        vec3 nonPerturbedNormal = normal;
      `)
    }
    this.mesh = new Mesh(geometry, shadeBetweenPlates(material))
    this.mesh.frustumCulled = false
    this.mesh.receiveShadow = true
    this.mesh.visible = false
  }

  update(paint?: Float32Array, revision = 0) {
    if (paint === this.source && revision === this.drawn) return
    this.source = paint
    this.drawn = revision
    this.mesh.visible = !!paint
    if (paint) this.shape(paint)
  }

  private shape(amounts: Float32Array) {
    const { heights, shares } = this
    const texels = this.map.image.data as Uint16Array
    // A small blur rounds the edge and gives the rim the colour of the paint beside it.
    blur(amounts, blurred, 1)
    blur(blurred, shares, cells)
    for (let i = 0; i < count; i++) {
      const depth = shares[3 * i] + shares[3 * i + 1] + shares[3 * i + 2]
      heights[i] = depth - this.film
      this.position.array[3 * i + 1] = Math.max(0, heights[i])
      for (let c = 0; c < 3; c++) texels[4 * i + c] = depth ? DataUtils.toHalfFloat(shares[3 * i + c]) : 0
    }
    const wet = (i: number) => heights[i] > -this.film
    let faces = 0
    for (let z = 0; z < cells - 1; z++) for (let x = 0; x < cells - 1; x++) {
      const i = z * cells + x
      if (!wet(i) && !wet(i + 1) && !wet(i + cells) && !wet(i + cells + 1)) continue
      const corners = [i, i + cells, i + 1, i + 1, i + cells, i + cells + 1]
      for (const corner of corners) this.index.array[faces++] = corner
    }
    this.mesh.geometry.setDrawRange(0, faces)
    this.position.needsUpdate = this.index.needsUpdate = this.map.needsUpdate = true
  }

  /** The shader's colour at one square, without its streaks. */
  private mixed(i: number): [number, number, number] {
    const strengths = [0, 1, 2].map(k => this.shares[3 * i + k] ** dominance)
    const sum = strengths[0] + strengths[1] + strengths[2] || 1
    const channel = (c: number) => Math.exp(pigments.reduce((value, pigment, k) => value + strengths[k] / sum * Math.log(pigment[c] + 0.004), 0))
    return [channel(0), channel(1), channel(2)]
  }

  /** Dabs of the paint for the vacuum to take, and for the broom to flick up. */
  dabs() {
    const spots: number[] = []
    for (let z = 1; z < cells; z += 3) for (let x = 1; x < cells; x += 3) if (this.mesh.visible && this.heights[z * cells + x] > 0) spots.push(z * cells + x)
    const mesh = new InstancedMesh(new SphereGeometry(1, 10, 6), new MeshStandardMaterial({ roughness: 0.24 }), Math.max(1, spots.length))
    mesh.count = spots.length
    const matrix = new Matrix4(), color = new Color()
    spots.forEach((spot, i) => {
      const height = this.heights[spot]
      // Uneven dabs overlap into one lumpy layer.
      const uneven = Math.sin(spot * 12.9898), size = (3.6 + uneven) * paintCell
      matrix.makeScale(size, Math.max(0.006, height * (1 + 0.15 * uneven)), size)
        .setPosition(paintAt(spot % cells) + uneven * paintCell, 0.001, paintAt(Math.floor(spot / cells)) + Math.sin(spot * 78.233) * paintCell)
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, color.setRGB(...this.mixed(spot)))
    })
    return mesh
  }

  dispose() {
    this.map.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}

/** Paint falling from raised tubes. What left a mouth without a pause is one smooth strand. */
export class PaintStream {
  readonly group = new Group()
  private readonly rows = 40
  private readonly sides = 20
  private readonly faces = strandFaces(this.rows, this.sides)
  private readonly materials = pigments.map(([r, g, b]) => new MeshStandardMaterial({ color: new Color(r, g, b), roughness: 0.21 }))

  // The first strand is there from the start, so its shader compiles during the warm-up.
  constructor() { this.add() }

  update(falling: readonly FallingPaint[] = []) {
    const runs: FallingPaint[][] = []
    for (const drop of falling) {
      const run = runs.find(run => {
        const last = run[run.length - 1]
        return last.to === drop.from && last.channel === drop.channel && last.age - drop.age < 0.05
      })
      if (run) run.push(drop)
      else runs.push([drop])
    }
    while (this.group.children.length < runs.length) this.add()
    this.group.children.forEach((child, i) => {
      child.visible = i < runs.length
      if (child.visible) this.shape(child as Mesh, runs[i])
    })
  }

  private add() {
    const geometry = new BufferGeometry()
    geometry.setIndex(this.faces)
    geometry.setAttribute('position', new BufferAttribute(new Float32Array((this.rows + 1) * this.sides * 3), 3).setUsage(DynamicDrawUsage))
    const mesh = new Mesh(geometry, this.materials[0])
    mesh.castShadow = mesh.receiveShadow = true
    mesh.frustumCulled = mesh.visible = false
    this.group.add(mesh)
  }

  /** Stacks level rings from the lowest paint, which left the mouth first, up to the last. */
  private shape(mesh: Mesh, run: readonly FallingPaint[]) {
    const { rows, sides } = this
    const { unit, channel } = run[0]
    mesh.material = this.materials[channel]
    const points = run.map(fallingAt)
    // It gets thinner as it speeds up. Averaged over a few ticks, because the tube empties in small jerks.
    const radii = run.map((_, i) => {
      const a = Math.max(0, i - 4), b = Math.min(run.length - 1, i + 4)
      const long = Math.max(0.001, points[b].y - points[a].y + fallSpeed(run[i]) * fixedStep)
      return Math.min(0.55 * unit, Math.sqrt(paintFilling * unit ** 3 * (run[b].to - run[a].from) / (Math.PI * long)))
    })
    const last = run.length - 1
    // The top stays inside the paint that hangs from the mouth.
    const bottom = points[0].y - radii[0], long = Math.max(points[last].y - bottom, 2 * radii[0])
    const position = mesh.geometry.attributes.position
    for (let row = 0, k = 0; row <= rows; row++) {
      // Closer together towards the round ends.
      const up = long * (1 - Math.cos(Math.PI * row / rows)) / 2
      while (k < last - 1 && points[k + 1].y < bottom + up) k++
      const a = points[k], b = points[Math.min(last, k + 1)]
      const t = b.y > a.y ? Math.min(1, Math.max(0, (bottom + up - a.y) / (b.y - a.y))) : 0
      const full = radii[k] + (radii[Math.min(last, k + 1)] - radii[k]) * t
      const end = Math.min(1, up / radii[0], (long - up) / radii[last])
      const radius = full * Math.sqrt(1 - (1 - end) ** 2)
      for (let side = 0; side < sides; side++) {
        const angle = 2 * Math.PI * side / sides
        position.setXYZ(row * sides + side, a.x + (b.x - a.x) * t + radius * Math.sin(angle), bottom + up, a.z + (b.z - a.z) * t + radius * Math.cos(angle))
      }
    }
    position.needsUpdate = true
    mesh.geometry.computeVertexNormals()
  }

  dispose() {
    for (const mesh of this.group.children) (mesh as Mesh).geometry.dispose()
    for (const material of this.materials) material.dispose()
  }
}

/** The paint hanging from a mouth, from the bore down to where it lands on the bed or starts to fall. */
export function paintStrand({ id, size }: WorkpieceDefinition) {
  const rows = 16, sides = 20
  const unit = paintUnit * (size?.factor ?? 1)
  const radius = 0.4 * unit
  const geometry = new BufferGeometry()
  const position = new BufferAttribute(new Float32Array((rows + 1) * sides * 3), 3)
  const color = new Float32Array(position.array.length)
  for (let i = 0; i < color.length; i += 3) color.set(pigments[paintIndex(id)], i)
  geometry.setIndex(strandFaces(rows, sides))
  geometry.setAttribute('position', position)
  geometry.setAttribute('color', new BufferAttribute(color, 3))
  const draw = strand(position, rows, sides)
  return {
    geometry,
    update(points: Float32Array, amount: number) {
      const { at, way } = tubeMouth(points)
      const flat = Math.hypot(way.x, way.z) || 1
      const long = Math.min(1, amount / paintLead)
      // Its end sinks into the paint on the bed. Off the bed or high above it, a short end hangs from the mouth.
      const fall = Math.min(at.y, paintHang * unit) + 2 * radius
      const ahead = new Vector3(way.x / flat, 0, way.z / flat)
      at.addScaledVector(way, -0.25 * unit)
      draw((t, result) => {
        const s = t * long
        result.copy(at).addScaledVector(ahead, (0.25 + paintDrop) * unit * s)
        result.y -= fall * s ** 2.2
        return result
        // It widens where it runs into the paint on the bed.
      }, t => radius * (1 + 0.7 * (t * long) ** 3) * Math.sqrt(Math.max(0, 1 - Math.max(0, (t - 0.85) / 0.15) ** 2)))
      position.needsUpdate = true
      geometry.computeVertexNormals()
    },
  }
}
