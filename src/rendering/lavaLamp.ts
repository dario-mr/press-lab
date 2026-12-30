import {
  Data3DTexture, DataUtils, Group, HalfFloatType, IcosahedronGeometry, LinearFilter, MeshPhysicalMaterial, Quaternion,
  LatheGeometry, RGFormat, Vector2, Vector3, type Material, type MeshStandardMaterial,
} from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import model from '../assets/models/lava-lamp.json' with { type: 'json' }
import type { RigidFragment } from '../objects/fracturePhysics'
import { lampCrease, lampUnit, lavaLampPieces, lumpSample, squashPoint, type LampPart, type Squash } from '../objects/lavaLamp'
import { cavityRadius, floor, LavaWax, stride } from '../objects/lavaWax'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { bend, bentSkin, pointsOf } from './bentSkin'
import type { Quality } from './quality'
import { precutPieces } from './workpieceAssets'

// The wax in a whole bottle is a cloud of particles. They are spread over a coarse grid, and the glass looks for the
// surface around them along the refracted view ray.
const low = [-5.2, 10, -5.2]
const span = [10.4, 24, 10.4]
/** How far a particle spreads, and how dense the wax is at its surface. */
const blur = 2.3
const surface = 0.7

// Lamps at the same detail level share the cell coordinates and the empty glass profile.
function makeGrid(width: number) {
  const height = Math.round(width * 2.25)
  const dx = span[0] / width
  const dy = span[1] / height
  const x = Float32Array.from({ length: width }, (_, i) => low[0] + (i + 0.5) * dx)
  const y = Float32Array.from({ length: height }, (_, i) => low[1] + (i + 0.5) * dy)
  const empty = new Uint16Array(2 * width * height * width)
  const top = model.cavity.at(-1)![0]
  for (let k = 0, index = 1; k < width; k++) for (const level of y) for (const side of x) {
    const room = Math.min(cavityRadius(level) - Math.hypot(side, x[k]), level - floor, top - level)
    empty[index] = DataUtils.toHalfFloat(room)
    index += 2
  }
  return { width, height, dx, dy, x, y, empty }
}
type Grid = ReturnType<typeof makeGrid>
const grids = new Map<number, Grid>()

interface Bottle {
  readonly texture: Data3DTexture
  readonly phase: number
  readonly grid: Grid
  readonly density: Float32Array
  readonly texels: Uint16Array
  shown?: LavaWax
  revision: number
}
const bottles = new WeakMap<Material, Bottle>()
let nextPhase = 0

/** Only refresh a live bottle when its glass survives frustum culling, including in reflections. */
export function trackWax(materials: readonly Material[], source: { readonly wax?: LavaWax }) {
  for (const material of materials) {
    const bottle = bottles.get(material)
    if (!bottle) continue
    material.onBeforeRender = () => {
      if (source.wax) refreshBottle(bottle, source.wax)
    }
  }
}

/** Fill a preview from a snapshot. */
export function pourWax(materials: readonly Material[], wax: LavaWax) {
  for (const material of materials) {
    const bottle = bottles.get(material)
    if (bottle) refreshBottle(bottle, wax)
  }
}

/** The solver runs at 60 Hz. Refresh the surface at 30 Hz, staggering bottles across frames. */
function refreshBottle(bottle: Bottle, wax: LavaWax) {
  const revision = Math.floor((wax.revision + bottle.phase) / 2)
  if (bottle.shown === wax && bottle.revision === revision) return
  bottle.shown = wax
  bottle.revision = revision
  updateDensity(bottle, wax.particles)
}

function updateDensity({ grid, density, texels, texture }: Bottle, particles: Float32Array) {
  const { width, height, dx, dy, x, y } = grid
  const radiusSquared = blur * blur
  density.fill(0)
  for (let a = 0; a < particles.length; a += stride) {
    const px = particles[a], py = particles[a + 1], pz = particles[a + 2]
    const x0 = Math.max(0, Math.ceil((px - blur - low[0]) / dx - 0.5))
    const x1 = Math.min(width - 1, Math.floor((px + blur - low[0]) / dx - 0.5))
    const y0 = Math.max(0, Math.ceil((py - blur - low[1]) / dy - 0.5))
    const y1 = Math.min(height - 1, Math.floor((py + blur - low[1]) / dy - 0.5))
    const z0 = Math.max(0, Math.ceil((pz - blur - low[2]) / dx - 0.5))
    const z1 = Math.min(width - 1, Math.floor((pz + blur - low[2]) / dx - 0.5))
    for (let k = z0; k <= z1; k++) {
      const remaining = radiusSquared - (x[k] - pz) ** 2
      for (let j = y0; j <= y1; j++) {
        const reach = remaining - (y[j] - py) ** 2
        if (reach <= 0) continue
        const row = width * (j + height * k)
        for (let i = x0; i <= x1; i++) {
          const near = (reach - (x[i] - px) ** 2) / radiusSquared
          if (near > 0) density[row + i] += near * near * near
        }
      }
    }
  }
  for (let i = 0; i < density.length; i++) texels[2 * i] = DataUtils.toHalfFloat(density[i])
  texture.needsUpdate = true
}

/** Fills the glass of the bottle with violet liquid and glowing wax. */
export function fillBottle(glass: MeshPhysicalMaterial, { size, dimensions }: WorkpieceDefinition, { width, steps }: Quality['wax']) {
  let grid = grids.get(width)
  if (!grid) {
    grid = makeGrid(width)
    grids.set(width, grid)
  }
  const texels = grid.empty.slice()
  const texture = new Data3DTexture(texels, width, grid.height, width)
  texture.format = RGFormat
  texture.type = HalfFloatType
  texture.minFilter = texture.magFilter = LinearFilter
  texture.unpackAlignment = 1
  glass.addEventListener('dispose', () => texture.dispose())
  const bottle: Bottle = { phase: nextPhase++ % 2, grid, texture, texels, density: new Float32Array(texels.length / 2), revision: -1 }
  bottles.set(glass, bottle)
  // Only a new placement preview needs a default pose. A snapshot or a live source supplies its own.
  glass.onBeforeRender = () => {
    if (!bottle.shown) refreshBottle(bottle, LavaWax.warm({ x: 0, z: 0 }))
  }
  glass.setValues({ color: '#ffffff', roughness: 0.03, transmission: 1, ior: 1.4, thickness: dimensions.width * 0.8 })
  const centimetre = lampUnit * (size?.factor ?? 1)
  glass.customProgramCacheKey = () => 'lava-lamp-' + steps
  glass.onBeforeCompile = shader => {
    shader.uniforms.lampWax = { value: texture }
    shader.uniforms.centimetre = { value: centimetre }
    shader.vertexShader = /* glsl */ `
      uniform float centimetre;
      varying vec3 lampPoint;
      varying vec3 lampRay;
      varying vec3 lampNormal;
      ${shader.vertexShader}`.replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        lampPoint = position / centimetre + vec3(0.0, ${(model.tall / 2).toFixed(3)}, 0.0);
        lampRay = (modelViewMatrix * vec4(position, 1.0)).xyz * mat3(modelViewMatrix);
        lampNormal = normal;
      `)
    shader.fragmentShader = /* glsl */ `
      precision highp sampler3D;
      uniform sampler3D lampWax;
      varying vec3 lampPoint;
      varying vec3 lampRay;
      varying vec3 lampNormal;
      vec2 lampCell(vec3 p) {
        return texture(lampWax, (p - vec3(${low.map(v => v.toFixed(1)).join()})) / vec3(${span.map(v => v.toFixed(1)).join()})).rg;
      }
      // Yellow over the bulb, red once it has risen.
      vec3 waxColor(float height) {
        float t = clamp((height - 11.0) / 20.0, 0.0, 1.0);
        vec3 color = mix(vec3(1.0, 0.56, 0.05), vec3(1.0, 0.36, 0.02), smoothstep(0.0, 0.18, t));
        color = mix(color, vec3(1.0, 0.085, 0.006), smoothstep(0.14, 0.4, t));
        return mix(color, vec3(0.72, 0.016, 0.008), smoothstep(0.34, 1.0, t)) * mix(1.25, 0.72, smoothstep(0.0, 0.7, t));
      }
      ${shader.fragmentShader}`.replace('#include <transmission_fragment>', /* glsl */ `
        #include <transmission_fragment>
        vec3 lampSide = normalize(lampNormal);
        vec3 inward = refract(normalize(lampRay), lampSide, 1.0 / 1.36);
        const float stride = 25.6 / ${steps}.0;
        vec3 at = lampPoint + inward * 0.26;
        float path = 0.0;
        float before = 0.0;
        bool hit = false;
        bool inside = false;
        for (int i = 0; i < ${steps}; i++) {
          vec2 cell = lampCell(at);
          // First through the wall of the bottle, which the view crosses at a slant near its outline.
          if (cell.g > 0.0) inside = true;
          else if (!inside && float(i) * stride < 4.48) { at += inward * stride; continue; }
          if (inside && cell.g > -0.1 && cell.r > ${surface}) {
            float back = path == 0.0 ? 0.0 : stride * clamp((cell.r - ${surface}) / max(cell.r - before, 0.001), 0.0, 1.0);
            at -= inward * back;
            path -= back;
            hit = true;
            break;
          }
          // The pool hides the bottom of the bottle.
          if (cell.g < 0.0) { hit = at.y < 13.6; break; }
          before = cell.r;
          at += inward * stride;
          path += stride;
        }
        vec3 seen = totalDiffuse * exp(-path * vec3(0.16, 0.24, 0.03));
        if (hit) {
          vec2 e = vec2(0.45, 0.0);
          vec3 slope = vec3(lampCell(at - e.xyy).r - lampCell(at + e.xyy).r, lampCell(at - e.yxy).r - lampCell(at + e.yxy).r,
            lampCell(at - e.yyx).r - lampCell(at + e.yyx).r);
          vec3 facing = length(slope) > 0.001 ? normalize(slope) : lampSide;
          float toward = clamp(-dot(facing, inward), 0.0, 1.0);
          // Light passes through the wax, most of all from the bulb below it.
          seen = waxColor(at.y) * (0.5 + 0.42 * toward + 0.2 * (1.0 - smoothstep(-0.9, 0.3, facing.y)));
          seen += vec3(1.0, 0.86, 0.72) * 0.16 * pow(max(dot(reflect(inward, facing), normalize(vec3(0.3, 0.8, 0.5))), 0.0), 24.0);
        }
        // Violet liquid hides what is deeper in the bottle. The bulb makes it glow from below.
        float murk = 1.0 - exp(-path * path * 0.026);
        vec3 violet = vec3(0.05, 0.017, 0.27) * mix(1.4, 0.75, smoothstep(13.0, 30.0, lampPoint.y));
        // Squared, so that wax near the glass stays red instead of turning pink.
        totalDiffuse = seen * (1.0 - murk * (hit ? 1.0 : 0.88)) + violet * murk * murk;
        #ifdef USE_TRANSMISSION
          material.transmissionAlpha = 1.0;
        #endif
      `)
  }
}

let silhouette: LatheGeometry | undefined
/** A closed skin around the whole lamp at normal size. The metal is an open sheet, which has no outside to outline. */
export const lampSilhouette = () => silhouette ??= new LatheGeometry(
  [[0, 0], ...model.base, ...model.glass.filter(([y]) => y > model.rim), ...model.lid, [model.tall, 0]]
    .map(([y, r]) => new Vector2(r * lampUnit, (y - model.tall / 2) * lampUnit)), 48)

const deformed = [0, 1]
let resting: ReturnType<typeof lampSkins> | undefined

function ball() {
  const geometry = mergeVertices(new IcosahedronGeometry(1, 10).deleteAttribute('uv').deleteAttribute('normal'), 1e-4)
  geometry.computeVertexNormals()
  geometry.setAttribute('restPosition', geometry.attributes.position.clone())
  const topology = pointsOf(geometry)
  const samples = Array.from({ length: topology.points.length / 3 }, (_, i) =>
    lumpSample(new Vector3().fromArray(topology.points, i * 3).normalize()))
  return { geometry, topology, samples }
}

/** Takes longer than a frame, so the game does it before the first crush. */
export const prepareLamp = () => resting ??= lampSkins()

function lampSkins() {
  // Every lamp starts with the same diamond pattern on the base and
  // ripples around the lid. Only the first fold starts from these points.
  const metal = deformed.map(index => {
    const topology = pointsOf(precutPieces('lavalamp')[index])
    const origin = new Vector3().copy(lavaLampPieces[index].center).divideScalar(lampUnit)
    origin.y += model.tall / 2
    const point = new Vector3()
    const creases = Array.from({ length: topology.points.length / 3 }, (_, i) =>
      lampCrease(point.fromArray(topology.points, i * 3).divideScalar(lampUnit).add(origin), index === 0 ? 'base' : 'lid'))
    return { topology, origin, creases }
  })
  return { metal, ball: ball() }
}

/** The metal and the wax of a broken lamp, which follow how the press has squashed them. */
export function squashedLamp(scale: number, materials: MeshStandardMaterial[]) {
  const { metal, ball } = prepareLamp()
  const group = new Group()
  const wax = materials.find(({ name }) => name === 'Wax')!
  const skins = new Map<LampPart, {
    skin: ReturnType<typeof bentSkin>
    origin: Vector3
    creases?: typeof metal[number]['creases']
    squash?: readonly Squash[]
  }>()
  const untouched: readonly Squash[] = []
  const size = new Vector3().setScalar(scale)

  function skinOf(lamp: LampPart) {
    let entry = skins.get(lamp)
    if (!entry) {
      const index = lamp.kind === 'lid' ? 1 : 0
      if (lamp.kind === 'wax') {
        // Fit the unit sphere once. Subsequent bends start from the same unpressed lump.
        const origin = new Vector3().fromArray(lamp.lump.center)
        const points = new Float32Array(ball.topology.points.length)
        const point = new Vector3()
        ball.samples.forEach((sample, i) => sample(lamp.lump, point).toArray(points, i * 3))
        entry = { origin, skin: bentSkin(ball.geometry, wax, { ...ball.topology, points }) }
      } else {
        const { origin, topology, creases } = metal[index]
        const skin = bentSkin(precutPieces('lavalamp')[index], materials, topology)
        entry = { origin, skin, creases, squash: untouched }
      }
      // Each one flies off on its own when the scene is cleared.
      entry.skin.mesh.userData.loose = true
      skins.set(lamp, entry)
      group.add(entry.skin.mesh)
    }
    return entry
  }

  const position = new Vector3()
  const rotation = new Quaternion()
  return {
    group,
    update(fragments: readonly RigidFragment[]) {
      for (const { geometry: { lamp }, body, squash = untouched } of fragments) {
        if (!lamp) continue
        const entry = skinOf(lamp)
        const { skin, origin, creases } = entry
        if (entry.squash !== squash) {
          entry.squash = squash
          // In centimetres up from the foot, as the collisions do it.
          bend(skin, (point, offset) => {
            if (lamp.kind !== 'wax') point.divideScalar(lampUnit).add(origin)
            return squashPoint(point, lamp, squash, creases?.[offset / 3]).sub(origin).multiplyScalar(lampUnit)
          })
        }
        skin.mesh.visible = true
        skin.mesh.matrix.compose(position.copy(body.translation()), rotation.copy(body.rotation()), size)
        skin.mesh.matrixWorldNeedsUpdate = true
      }
    },
    dispose() {
      for (const { skin } of skins.values()) skin.mesh.geometry.dispose()
    },
  }
}
