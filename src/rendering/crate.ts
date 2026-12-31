import { BufferGeometry, Float32BufferAttribute, type MeshStandardMaterial, Vector3 } from 'three'
import { crateBoards, crateSize, crateUnit, type Plank } from '../objects/crate'
import { fragmentHullScale, type FragmentGeometry } from '../objects/cuboidFracture'

type Point = [along: number, across: number, out: number]

// The fourth stock coordinate holds the board and which surface this is.
const surface = { face: 0, inside: 1, end: 2, nail: 3 }

function hash(...values: number[]) {
  let state = 2166136261
  for (const value of values) state = Math.imul(state ^ Math.round(value * 100), 16777619)
  state = Math.imul(state ^ (state >>> 15), 2246822519)
  return ((state ^ (state >>> 13)) >>> 0) / 2 ** 32
}

// Tough wood tears into pointed bundles of fibre. Both halves of a break
// sample the same offsets along the grain, so they fit together.
const bundle = 0.17
function splinter(across: number, out: number, at: number, board: number) {
  const j = Math.floor(across / bundle), k = Math.floor(out / bundle)
  let nearest = Infinity
  let length = 0
  for (let a = j - 1; a <= j + 1; a++) {
    for (let b = k - 1; b <= k + 1; b++) {
      const d = Math.hypot(across - (a + hash(a, b, at, board)) * bundle, out - (b + hash(b, a, at, board + 50)) * bundle)
      if (d >= nearest) continue
      nearest = d
      const reach = -Math.log(1 - 0.92 * hash(a, b, at, board + 90)) * 0.46
      length = hash(a, b, at, board + 130) < 0.33 ? -reach : reach
    }
  }
  return 0.42 * Math.sin(across * 1.9 + at * 5) + 0.18 * Math.sin(across * 5.3 + at)
    + length * Math.max(0, 1 - (nearest / bundle) ** 1.3)
}

const steps = (count: number, inset: number) =>
  [0, ...Array.from({ length: count + 1 }, (_, i) => inset + (1 - 2 * inset) * i / count), 1]

// Follow the fibres from end to end. Outside faces stay planar around a
// ragged break because the splinters only move points along the grain.
function plankGrid({ board, along, across }: Plank) {
  const [length, breadth, thickness] = crateBoards[board].size
  const broken = [along[0] > -length / 2 + 1e-6, along[1] < length / 2 - 1e-6]
  const split = [across[0] > -breadth / 2 + 1e-6, across[1] < breadth / 2 - 1e-6]
  const ragged = broken[0] || broken[1]
  const span = across[1] - across[0]
  const us = steps(ragged ? Math.max(5, Math.round(span / 0.085)) : 1, (split[0] || split[1] ? 0.15 : 0.055) / span)
  const vs = steps(ragged ? 4 : 1, 0.1)
  const U = us.length, V = vs.length
  const middle = (along[0] + along[1]) / 2
  const fibres: number[][] = []
  function ends(u: number, v: number) {
    const y = across[0] + span * us[u], z = (vs[v] - 0.5) * thickness
    return [
      broken[0] ? Math.min(middle, along[0] + splinter(y, z, along[0], board)) : along[0],
      broken[1] ? Math.max(middle, along[1] + splinter(y, z, along[1], board)) : along[1],
    ]
  }

  function point(u: number, v: number, s: number, inset = 0): Point {
    let z = (vs[v] - 0.5) * thickness
    const [from, to] = fibres[u * V + v] ??= ends(u, v)
    const x = from + (to - from) * s
    let y = across[0] + span * us[u]
    const side = u === 0 ? 0 : u === U - 1 ? 1 : undefined
    if (side !== undefined && split[side]) {
      // A split wanders with the grain and stays the same on both strips.
      y += 0.06 * Math.sin(x * 1.1 + board) + 0.03 * Math.sin(x * 3.7 + z * 4)
    } else if (side !== undefined && (v === 0 || v === V - 1)) {
      y += side ? -0.035 : 0.035
      z += v ? -0.035 : 0.035
    }
    return [x, y - inset * (us[u] * 2 - 1), z - inset * (vs[v] * 2 - 1)]
  }

  // Ease the sawn ends. Broken fibres run right up to the tear.
  const ease = 0.045 / (along[1] - along[0])
  const start = broken[0] ? 0 : ease, stop = broken[1] ? 1 : 1 - ease
  return { U, V, broken, split, point, start, stop }
}

// Sample only vertices of the torn end or split side. Avoid building a
// second plank mesh just to locate the few fibres that come loose.
export function plankRim(plank: Plank, parent?: Plank) {
  const { U, V, broken, split, point, start, stop } = plankGrid(plank)
  const { along, across, out, center } = crateBoards[plank.board]
  const rim: Vector3[] = []
  function add([x, y, z]: Point) {
    rim.push(new Vector3().addScaledVector(along, x).addScaledVector(across, y)
      .addScaledVector(out, z).divideScalar(crateUnit).add(center))
  }
  for (const side of [0, 1]) for (const v of [0, V - 1]) {
    if (broken[side] && plank.along[side] !== parent?.along[side]) {
      for (let u = 0; u < U; u++) add(point(u, v, side))
    }
    if (split[side] && plank.across[side] !== parent?.across[side]) {
      for (let i = 0; i <= 6; i++) add(point(side * (U - 1), v, start + (stop - start) * i / 6))
    }
  }
  return rim
}

function plankTriangles(plank: Plank, loose: boolean, add: (points: Point[], kind: number, fresh: boolean) => void) {
  const { U, V, broken, split, point, start, stop } = plankGrid(plank)
  const loop: [number, number][] = []
  for (let u = 0; u < U - 1; u++) loop.push([u, 0])
  for (let v = 0; v < V - 1; v++) loop.push([U - 1, v])
  for (let u = U - 1; u > 0; u--) loop.push([u, V - 1])
  for (let v = V - 1; v > 0; v--) loop.push([0, v])

  loop.forEach(([u, v], j) => {
    const [nextU, nextV] = loop[(j + 1) % loop.length]
    const edge = (side: number) => side ? U - 1 : 0
    const inside = !loose && v === 0 && nextV === 0
    const fresh = [0, 1].some(side => split[side] && u === edge(side) && nextU === edge(side))
    // Only the wandering edge of a split bends along its length.
    const count = [0, 1].some(side => split[side] && (u === edge(side) || nextU === edge(side))) ? 6 : 1
    for (let i = 0; i < count; i++) {
      const a = start + (stop - start) * i / count, b = start + (stop - start) * (i + 1) / count
      add([point(u, v, a), point(nextU, nextV, a), point(nextU, nextV, b), point(u, v, b)],
        inside ? surface.inside : surface.face, fresh)
    }
  })
  for (const end of [0, 1]) {
    const polygon = (points: Point[], kind: number) => add(end ? points : points.reverse(), kind, broken[end])
    if (broken[end]) {
      const face = Array.from({ length: U }, (_, u) => Array.from({ length: V }, (_, v) => point(u, v, end)))
      // A few bundles pull free along the grain. Anchor each tapered fibre
      // to the torn grid and keep it in the same batch as the exposed end.
      for (let u = 2; u < U - 2; u += 3) {
        const seed = hash(plank.board, plank.along[end], plank.across[0], u)
        if (seed < 0.28) continue
        const v = seed < 0.64 ? 1 : V - 2
        const [x, y, z] = face[u][v]
        const tip: Point = [x + (end ? 1 : -1) * (0.18 + 0.48 * seed), y + 0.07 * (seed - 0.6), z + (v === 1 ? -0.08 : 0.08)]
        const root: Point[] = [face[u][v], [x, y + 0.042, z], [x, y + 0.016, z + 0.032]]
        for (let j = 0; j < 3; j++) polygon([root[j], root[(j + 1) % 3], tip], surface.end)
      }
      for (let v = 0; v < V - 1; v++) {
        for (let u = 0; u < U - 1; u++) polygon([face[u][v], face[u + 1][v], face[u + 1][v + 1], face[u][v + 1]], surface.end)
      }
    } else {
      const ring = loop.map(([u, v]) => point(u, v, end ? stop : start))
      const sawn = loop.map(([u, v]) => point(u, v, end, 0.03))
      ring.forEach((p, i) => {
        const k = (i + 1) % ring.length
        polygon([p, ring[k], sawn[k], sawn[i]], surface.face)
      })
      polygon(sawn, surface.end)
    }
  }
}

const nailHead = [[0.036, -0.045], [0.09, -0.024], [0.103, -0.012], [0.085, 0.009], [0, 0.01]]
const nailShank = [[0, -1.3], [0.034, -1.18], [0.036, -0.045]]

function nailTriangles([x, y]: number[], z: number, loose: boolean, add: (points: Point[], kind: number, fresh: boolean) => void) {
  const profile = loose ? [...nailShank, ...nailHead.slice(1)] : nailHead
  const sides = loose ? 6 : 8
  const at = ([r, h]: number[], i: number): Point =>
    [x + r * Math.cos(2 * Math.PI * i / sides), y + r * Math.sin(2 * Math.PI * i / sides), z + h]
  for (let k = 0; k < profile.length - 1; k++) {
    for (let i = 0; i < sides; i++) {
      add([at(profile[k], i), at(profile[k], i + 1), at(profile[k + 1], i + 1), at(profile[k + 1], i)], surface.nail, false)
    }
  }
}

/** Triangles in the intact crate's frame, with the fresh breaks grouped last. */
function buildPlanks(planks: Plank[], loose: boolean, capMaterial = 0) {
  const layers = [[], []].map(() => ({ position: [] as number[], stock: [] as number[] }))
  const p = new Vector3()
  for (const plank of planks) {
    const { center, along, across, out, nails, size: [, , thickness] } = crateBoards[plank.board]
    const add = (points: Point[], kind: number, fresh: boolean) => {
      const { position, stock } = layers[Number(fresh)]
      // Every face is convex enough to fan from its first corner.
      for (let i = 1; i < points.length - 1; i++) {
        const corners = [points[0], points[i], points[i + 1]]
        // A nail's tip closes in a point, which leaves triangles with no area and so no normal. A single pixel
        // of one would blacken a block of the bed's reflection.
        const [a, b, c] = corners.map(corner => new Vector3(...corner))
        if (b.sub(a).cross(c.sub(a)).lengthSq() < 1e-12) continue
        for (const [x, y, z] of corners) {
          p.set(0, 0, 0).addScaledVector(along, x).addScaledVector(across, y).addScaledVector(out, z)
            .divideScalar(crateUnit).add(center)
          position.push(p.x, p.y, p.z)
          stock.push(x, y, z, plank.board * 4 + kind)
        }
      }
    }
    plankTriangles(plank, loose, add)
    for (const nail of nails) {
      const held = [plank.along, plank.across].every(([low, high], i) => nail[i] > low + 0.12 && nail[i] < high - 0.12)
      if (held) nailTriangles(nail, thickness / 2, loose, add)
    }
  }
  const geometry = new BufferGeometry()
  const [skin, fresh] = layers
  geometry.setAttribute('position', new Float32BufferAttribute(skin.position.concat(fresh.position), 3))
  geometry.setAttribute('stock', new Float32BufferAttribute(skin.stock.concat(fresh.stock), 4))
  geometry.addGroup(0, skin.position.length / 3, 0)
  geometry.addGroup(skin.position.length / 3, fresh.position.length / 3, capMaterial)
  geometry.computeVertexNormals()
  return geometry
}

export function crateModel(width: number) {
  const scale = width / crateSize.width
  return buildPlanks(crateBoards.map(({ size: [length, breadth] }, board) => ({
    board, along: [-length / 2, length / 2], across: [-breadth / 2, breadth / 2],
  })), false).scale(scale, scale, scale)
}

export function plankPiece({ plank, center }: FragmentGeometry, capMaterial: number) {
  const piece = buildPlanks([plank!], true, capMaterial)
  piece.setAttribute('restPosition', piece.attributes.position.clone())
  return piece.translate(-center.x, -center.y, -center.z).scale(fragmentHullScale, fragmentHullScale, fragmentHullScale)
}

const list = (values: number[][]) => values.map(v => `vec4(${v.map(n => n.toFixed(4)).join(', ')})`).join(',\n  ')

/** Looks up the stock each vertex was sawn from. */
export const pineVertex = {
  declare: /* glsl */ `
    attribute vec4 stock;
    varying vec3 vStock;
    flat varying float vSurface;
    flat varying vec4 vSize;
    flat varying vec4 vPith;
    flat varying vec4 vKnot;
    flat varying vec4 vNail;
    const vec4 boardSize[${crateBoards.length}] = vec4[](
  ${list(crateBoards.map(({ size, look }) => [size[0], size[1], look[0], look[1]]))});
    const vec4 boardPith[${crateBoards.length}] = vec4[](
  ${list(crateBoards.map(({ pith, look }) => [...pith, look[2]]))});
    const vec4 boardKnot[${crateBoards.length}] = vec4[](
  ${list(crateBoards.map(({ knot }) => [...knot, 0]))});
    const vec4 boardNail[${crateBoards.length}] = vec4[](
  ${list(crateBoards.map(({ part, nails }) => {
    if (!nails.length) return [0, 0, 0, 0]
    const [[x, y], [x2]] = nails
    // Cleats repeat a staggered pair at every slat.
    return part === 'cleat' ? [(x2 - x) / 2, Math.abs(y), nails[2][0] - x, 1] : [Math.abs(x), Math.abs(y), 0, 1]
  }))});
  `,
  assign: /* glsl */ `
    int board = int(stock.w + 0.5) / 4;
    vSurface = stock.w - 4.0 * float(board);
    vStock = stock.xyz;
    vSize = boardSize[board];
    vPith = boardPith[board];
    vKnot = boardKnot[board];
    vNail = boardNail[board];
  `,
}

// One uniform per skin so a loaded crate cannot mark the others.
const checks = new WeakMap<MeshStandardMaterial, { value: number }>()
export function plankChecks(material: MeshStandardMaterial) {
  let load = checks.get(material)
  if (!load) checks.set(material, load = { value: 0 })
  return load
}

export const pineFragment = /* glsl */ `
  uniform float checking;
  varying vec3 vStock;
  flat varying float vSurface;
  flat varying vec4 vSize;
  flat varying vec4 vPith;
  flat varying vec4 vKnot;
  flat varying vec4 vNail;
`

// Port of scripts/preview/crate.osl. Growth rings are cylinders around a pith
// below each board, so faces, sawn ends and breaks sample the same solid.
export const pineFinish = (fresh: boolean) => /* glsl */ `
  vec3 q = vStock;
  if (vSurface > 2.5) {
    pigment = vec3(0.075, 0.066, 0.06);
    return vec4(1.0, 0.0, -0.3, 0.0);
  }
  float seed = vPith.w;
  vec3 s = q * vec3(0.1, 0.42, 0.42) + seed * 7.3;
  vec2 pith = q.yz - vPith.xy - vec2(0.0, vPith.z * q.x)
    + 0.5 * vec2(grain(s), grain(s + 31.7)) - 0.25;
  pith.x += 0.03 * (grain(q * vec3(0.7, 3.0, 3.0) + seed) - 0.5);
  float spot = vKnot.z > 0.0 ? length(vec2((q.x - vKnot.x) * 0.72, q.y - vKnot.y)) / vKnot.z : 99.0;
  // Rings flow around a branch instead of passing through it.
  float r = length(pith) + 1.15 * vKnot.z * exp(-spot * spot * 0.3);
  float phase = r * 6.6 + 1.3 * grain(vec3(r * 1.4 + seed * 3.1, seed, 0.5));
  float sharp = 1.0 - smoothstep(0.35, 1.1, fwidth(phase));

  // Fibres are long on a face and shrink to pores across the grain.
  vec3 along = q * vec3(0.55, 17.0, 17.0) + seed * 11.0;
  float fine = 1.0 - smoothstep(0.4, 1.2, max(fwidth(along.y), fwidth(along.z)));
  float fibre = mix(0.5, 0.6 * grain(along) + 0.4 * grain(along * vec3(2.3, 2.6, 2.6)), fine);
  float f = clamp(fract(phase) + 0.12 * (fibre - 0.5) * sharp, 0.0, 1.0);
  float late = smoothstep(0.38, 0.84, f) * (1.0 - smoothstep(0.93, 1.0, f));
  late = mix(0.33, late * (0.62 + 0.38 * gritHash(vec3(floor(phase), seed, 3.0))), sharp);

  vec3 early = vec3(0.7, 0.43, 0.185);
  vec3 dark = vec3(0.35, 0.135, 0.036);
  float relief = 0.0;
  float rough = 0.0;
  ${fresh ? /* glsl */ `
    // Fresh wood is paler, dry and stringy.
    pigment = mix(vec3(0.84, 0.6, 0.31), vec3(0.62, 0.32, 0.11), late * 0.8) * (0.66 + 0.6 * fibre);
    float bundle = grain(q * vec3(0.82, 5.2, 5.2) + seed);
    pigment *= 0.72 + 0.46 * bundle;
    relief = 0.0007 * fibre + 0.0012 * bundle;
  ` : /* glsl */ `
    float check = 0.0;
    if (vSurface > 1.5) {
      // Sawn ends drink in dirt and show the rings as arcs.
      pigment = mix(early, dark, late) * (0.56 + 0.3 * mix(0.5, grain(q * 42.0), fine));
      rough = 0.16;
      relief = 0.0003 * late;
    } else {
      pigment = mix(early, dark, late * 0.78) * (0.84 + 0.34 * fibre);
      pigment *= mix(vec3(0.86, 0.82, 0.78), vec3(1.09, 1.07, 1.04), grain(q * vec3(0.22, 0.8, 0.8) + seed * 5.0));
      float core = 1.0 - smoothstep(0.82, 1.0, spot);
      float rim = smoothstep(0.76, 0.93, spot) * (1.0 - smoothstep(0.98, 1.2, spot));
      pigment = mix(pigment, vec3(0.16, 0.055, 0.016) * (1.0 + 0.25 * sin(spot * 22.0)), core * 0.9);
      pigment = mix(pigment, vec3(0.045, 0.02, 0.01), rim * 0.75);
      // Handling grime, a little silvering and iron stains along the grain.
      vec2 edge = 0.5 * vSize.xy - abs(q.xy);
      float worn = grain(vec3(q.x * 1.3, q.y * 4.0, seed));
      float grime = 1.0 - smoothstep(0.0, 0.2 + 0.3 * worn, min(edge.x * 0.6, edge.y));
      pigment = mix(pigment, dot(pigment, vec3(0.213, 0.715, 0.072)) * vec3(0.86, 0.84, 0.8), 0.04 + 0.24 * vSize.w);
      pigment *= 1.0 - 0.4 * grime * (0.4 + worn);
      float x = vNail.z > 0.0
        ? mod(q.x - vNail.x * sign(q.y) + 1.5 * vNail.z, vNail.z) - 0.5 * vNail.z : abs(q.x) - vNail.x;
      float y = abs(q.y) - vNail.y;
      pigment = mix(pigment, vec3(0.07, 0.042, 0.028), 0.8 * vNail.w * exp(-(x * x * 6.0 + y * y * 48.0)));
      // Drying checks start at the ends and follow the fibres.
      float split = abs(q.y - 0.6 * (gritHash(vec3(seed, 1.0, 2.0)) - 0.5) * vSize.y - 0.1 * (grain(vec3(q.x * 1.6, seed, 0.0)) - 0.5));
      check = (1.0 - smoothstep(0.4, 0.7 + 1.9 * gritHash(vec3(seed, 5.0, 2.0)), edge.x))
        * (1.0 - smoothstep(0.006, 0.02 + fwidth(q.y), split));
      // Existing end checks lengthen unevenly under load. Taper their tips
      // and attenuate subpixel splits instead of outlining the boards.
      float run = checking * min(0.38 * vSize.x, 2.1 + 2.6 * gritHash(vec3(seed, 7.0, 3.0)));
      float tip = checking * (1.0 - smoothstep(0.24 * run, 0.6 + run, edge.x));
      float pixel = max(fwidth(q.y), 0.001);
      check = max(check, 0.78 * tip * min(1.0, 0.032 / pixel)
        * (1.0 - smoothstep(0.0, 0.024 + pixel, split)));
      relief = 0.00045 * late + 0.0005 * fibre - 0.0015 * check;
      rough = 0.15 * (fibre - 0.5);
    }
    pigment = mix(pigment * vSize.z, vec3(0.03, 0.017, 0.009), 0.85 * check);
    // Little light reaches the inside of a closed crate. The floor and
    // sides run past the recessed ends, where they are open to the room.
    if (vSurface > 0.5 && vSurface < 1.5) pigment *= mix(1.0, 0.3, step(0.57, 0.5 * vSize.x - abs(q.x)));
  `}
  // Match the studio exposure under the brighter workshop lamps.
  pigment *= vec3(0.66, 0.58, 0.48);
  return vec4(1.0, relief, rough, 0.0);
`
