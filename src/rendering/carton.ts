import { Box3, BufferGeometry, CanvasTexture, Float32BufferAttribute, SRGBColorSpace, Vector3 } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { cartonSize } from '../objects/catalogueSolids'
import { dropFlatTriangles } from './flatTriangles'
import { bindSurfaceDetail } from './workpieceModels'

// Radius of a score. The studio build is scripts/preview/carton.py.
const fold = 0.016

const [halfW, height, halfD] = [cartonSize.width / 2, cartonSize.height, cartonSize.depth / 2]
const arc = [0, 1, 2, 3, 4].map(i => Math.PI / 8 * i)

/** Even stops between breakpoints. */
const stops = (points: number[], cell: number) => points.slice(1).reduce((all, to) => {
  const from = all[all.length - 1]
  const count = Math.max(1, Math.round((to - from) / cell))
  for (let i = 1; i <= count; i++) all.push(from + (to - from) * i / count)
  return all
}, [points[0]])

const mirrored = (half: number[]) => [...half.filter(value => value > 0).map(value => -value).reverse(), ...half]
// Every sheet divides along the simulated cage's own lines, so creases stay crisp.
const alongX = mirrored(stops([0, halfW / 3, halfW * 2 / 3, halfW - fold], 0.04))
const alongZ = mirrored(stops([0, halfD / 5, halfD * 0.6, halfD - fold], 0.036))
const alongY = stops([height / 4, height / 2, height * 3 / 4], 0.044)

/** A point on the outer face, the way into the board, and its place across and along the flutes. */
type Station = { at: number[]; inward: number[]; stock: number[] }

/** One layer of board from rows of stations, facing out of the box. */
function sheet(rows: Station[][]) {
  // Not the first row, whose corner points coincide on a flap.
  const [a, b, c] = [rows[1][0], rows[2][0], rows[1][1]].map(({ at }) => new Vector3().fromArray(at))
  if (b.sub(a).cross(c.sub(a)).dot(new Vector3().fromArray(rows[1][0].inward)) > 0) rows = [...rows].reverse()
  const stations = rows.flat()
  const width = rows[0].length
  const index: number[] = []
  for (let i = 0; i + width < stations.length; i++) {
    if (i % width < width - 1) index.push(i, i + width, i + width + 1, i, i + width + 1, i + 1)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(stations.flatMap(({ at }) => at), 3))
  geometry.setAttribute('stock', new Float32BufferAttribute(stations.flatMap(({ stock }) => stock), 2))
  geometry.setIndex(index)
  // The corners of a flap's first row coincide.
  dropFlatTriangles(geometry)
  geometry.computeVertexNormals()
  return geometry
}

// The walls, lid and base share every point along their common edges, so the box
// is one closed skin and no amount of bending can open it. The finish draws the
// board's thickness along the ends.

/** The scored strip around the box. */
function walls() {
  const loop: { x: number; z: number; inward: number[]; travel: number }[] = []
  let travel = 0
  function add(x: number, z: number, nx: number, nz: number) {
    const from = loop.at(-1)
    if (from) travel += Math.hypot(x - from.x, z - from.z)
    loop.push({ x, z, inward: [-nx, 0, -nz], travel })
  }
  const corner = (sx: number, sz: number, fromEnd: boolean) => {
    for (const angle of arc.slice(1, -1)) {
      const turn = fromEnd ? angle : Math.PI / 2 - angle
      const [nx, nz] = [sx * Math.cos(turn), sz * Math.sin(turn)]
      add(sx * (halfW - fold) + nx * fold, sz * (halfD - fold) + nz * fold, nx, nz)
    }
  }
  for (const z of alongZ) add(halfW, z, 1, 0)
  corner(1, 1, true)
  for (const x of [...alongX].reverse()) add(x, halfD, 0, 1)
  corner(-1, 1, false)
  for (const z of [...alongZ].reverse()) add(-halfW, z, -1, 0)
  corner(-1, -1, true)
  for (const x of alongX) add(x, -halfD, 0, -1)
  corner(1, -1, false)
  add(halfW, alongZ[0], 1, 0)
  return sheet([0, ...alongY, 1].map((y, i, rows) => loop.map(({ x, z, inward, travel }) => {
    // The ends reach the lid, the long walls stop where its flaps fold over.
    const drop = fold * (1 - Math.abs(inward[0]))
    const at = i === 0 ? drop : i === rows.length - 1 ? height - drop : y
    return { at: [x, at, z], inward, stock: [travel, at] }
  })))
}

/** A long flap: over the score at the top or bottom of a wall and flat to the seam. */
function flap(sign: number, top: boolean) {
  const path = [
    ...arc.map(angle => ({ out: halfD - fold + fold * Math.cos(angle), rise: Math.sin(angle), run: Math.cos(angle) })),
    ...alongZ.filter(z => z >= 0 && z < halfD - fold - 1e-6).reverse().map(out => ({ out, rise: 1, run: 0 })),
  ]
  return sheet(path.map(({ out, rise, run }) => {
    const drop = fold * (1 - rise)
    // Rounded with the corners of the walls.
    const end = halfW - drop
    return [-end, ...alongX, end].map(x => ({
      at: [x, top ? height - drop : drop, sign * out],
      inward: [0, top ? -rise : rise, -sign * run], stock: [x, halfD - out],
    }))
  }))
}

function cartonShell(bounds: Box3) {
  const parts = [walls()]
  for (const top of [true, false]) {
    parts.push(flap(1, top), flap(-1, top))
  }
  const shell = mergeGeometries(parts)
  for (const part of parts) part.dispose()
  shell.setAttribute('wear', new Float32BufferAttribute(new Float32Array(shell.attributes.position.count), 1))
  const size = bounds.getSize(new Vector3())
  const center = bounds.getCenter(new Vector3())
  shell.scale(size.x / cartonSize.width, size.y / height, size.z / cartonSize.depth)
  shell.translate(center.x, bounds.min.y, center.z)
  shell.setAttribute('restPosition', shell.attributes.position.clone())
  return shell
}

/** Walls and flaps carried by the coarse simulated shell. */
export function cartonModel(rest: Float32Array, triangles: Uint32Array, damage?: Float32Array) {
  return bindSurfaceDetail(cartonShell(new Box3().setFromArray(rest)), rest, triangles, { damage })
}

let print: CanvasTexture | undefined

// One sheet holds every printed mark: the parcel label on the left half and
// the flexographic ink stamps, white on black, on the right half.
export function cartonPrint() {
  if (print) return print
  const canvas = document.createElement('canvas')
  canvas.width = 1536
  canvas.height = 512
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, 1536, 512)
  drawLabel(ctx)
  ctx.save()
  ctx.translate(768, 0)
  drawMarks(ctx)
  ctx.restore()
  print = new CanvasTexture(canvas)
  print.colorSpace = SRGBColorSpace
  print.anisotropy = 4
  return print
}

export const cartonVertex = {
  declare: 'attribute vec2 stock; attribute float wear; varying vec2 vStock; varying float vWear;',
  assign: 'vStock = stock; vWear = wear;',
}

export const cartonFragment = /* glsl */ `
  varying vec2 vStock;
  varying float vWear;
  uniform sampler2D cartonPrint;
  // Ink coverage from the right half of the print sheet, placed by its centre
  // and size on a wall. The region is given in canvas pixels.
  float stamp(vec2 at, vec2 centre, vec2 size, vec4 region) {
    vec2 uv = (at - centre) / size + 0.5;
    vec2 from = vec2(768.0 + region.x, 512.0 - region.y) / vec2(1536.0, 512.0);
    vec2 to = vec2(768.0 + region.z, 512.0 - region.w) / vec2(1536.0, 512.0);
    // Sample before masking, or the mip level jumps and outlines the stamp.
    float ink = texture2D(cartonPrint, mix(from, to, uv)).r;
    return any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) ? 0.0 : ink;
  }
`

// No surface relief: stretched triangles in a crease sharpen it into black specks
// that read as holes. Colour alone draws the flutes.
export const cartonFinish = /* glsl */ `
  p.y -= 0.5;
  vec3 extent = 0.5 * finishDimensions / finishScale;
  vec3 m = p * finishDimensions / finishScale;
  vec3 inset = extent - abs(m);
  vec2 s = vStock;
  float crush = clamp(1.3 * vWear, 0.0, 1.0);
  float footprint = max(length(dFdx(m)), length(dFdy(m)));
  float wave = cos(s.x * 325.6);
  float near = 1.0 - smoothstep(0.003, 0.0095, footprint);

  // Recycled kraft: long pale and dark fibres over cloudy pulp.
  float cloud = 0.55 * grain(m * 5.0) + 0.45 * grain(m * 17.0);
  float light = smoothstep(0.7, 0.95, grain(vec3(s.x * 620.0, s.y * 90.0, 1.0)));
  float dark = smoothstep(0.72, 0.96, grain(vec3(s.x * 110.0, s.y * 540.0, 4.0)));
  float fleck = smoothstep(0.88, 0.97, grain(m * 260.0 + 9.0));
  float fine = mix(0.5, grain(m * 700.0), 1.0 - smoothstep(0.0006, 0.002, footprint));
  pigment = vec3(0.43, 0.255, 0.122) * (0.86 + 0.24 * cloud + 0.1 * (fine - 0.5));
  pigment = mix(pigment, vec3(0.62, 0.43, 0.25), 0.26 * light);
  pigment = mix(pigment, vec3(0.2, 0.105, 0.045), 0.22 * dark + 0.4 * fleck);
  // Match the studio colour under the workshop's lamps.
  vec3 lamps = vec3(0.74, 0.68, 0.6);
  float show = near * (0.35 + 0.65 * grain(m * 6.0 + 4.0));
  float shade = 1.0 + 0.035 * show * wave;

  bool top = inset.y < 0.02 && inset.y < min(inset.x, inset.z);
  bool end = !top && inset.x < inset.z;
  // One strip of tape along each seam, cut on a serrated edge down the ends.
  bool film = abs(m.z) < 0.0635 && (top || (end && abs(m.y) > 0.17 + 0.0045 * abs(fract(m.z * 90.0) - 0.5)));
  if (end && !film && inset.y < 0.0105) {
    // The long flaps' cut edge: two liners with the medium glued between them.
    float t = inset.y / 0.0105;
    float liner = max(1.0 - smoothstep(0.09, 0.13, t), smoothstep(0.8, 0.9, t));
    float medium = 0.55 * smoothstep(0.3, 0.7, grain(vec3(m.z * 60.0, t * 5.0, 3.0)));
    float paper = mix(0.6, max(liner, medium), 1.0 - smoothstep(0.0012, 0.005, footprint));
    pigment = mix(vec3(0.12, 0.066, 0.03), pigment * 1.12, paper) * lamps;
    return vec4(1.0, 0.0, 0.0, 0.0);
  }
  float edge = top ? min(inset.x, inset.z) : min(inset.y, end ? inset.z : inset.x);
  float worn = (1.0 - smoothstep(0.002, 0.013, edge)) * smoothstep(0.45, 0.85, 0.6 * grain(m * 26.0) + 0.4 * grain(m * 140.0));
  // Creases rub the fibres pale. Any coarser noise reads as white squares.
  float crease = smoothstep(0.2, 0.8, crush) * (0.12 + 0.88 * light);
  pigment = mix(pigment, vec3(0.66, 0.47, 0.29), max(0.3 * worn, 0.6 * crease));
  if (film) {
    // Clear film with adhesive: amber, wrinkled, cloudy where air is trapped.
    float air = smoothstep(0.62, 0.85, grain(vec3(m.xy * 9.0, m.z * 30.0) + 2.0));
    pigment = mix(pigment * vec3(0.98, 0.86, 0.66), vec3(0.72, 0.58, 0.4), 0.22 + 0.3 * air + 0.25 * crush);
    // The open seam shows as a dark line through the film.
    pigment *= (1.0 - 0.5 * band(m.z, 0.003) * (top ? 1.0 : 0.0)) * lamps;
    return vec4(shade, 0.0, -0.34 + 0.12 * air, 0.0);
  }
  if (!top) {
    // Printed marks, read from outside each wall.
    vec2 face = end ? vec2(-sign(m.x) * m.z, m.y) : vec2(sign(m.z) * m.x, m.y);
    float ink = 0.0;
    if (end) {
      ink = stamp(face, vec2(-0.2, 0.04), vec2(0.17, 0.196), vec4(0.0, 334.0, 260.0, 30.0));
      if (m.x < 0.0) ink += stamp(face, vec2(0.2, -0.15), vec2(0.17, 0.17), vec4(510.0, 320.0, 770.0, 60.0));
    } else {
      ink = stamp(face, vec2(0.33, -0.21), vec2(0.116, 0.126), vec4(275.0, 320.0, 505.0, 70.0));
      if (m.z < 0.0) ink += stamp(face, vec2(0.0, 0.04), vec2(0.36, 0.054), vec4(195.0, 458.0, 575.0, 400.0));
      vec2 label = (face - vec2(-0.183, 0.0)) / vec2(0.348, 0.232) + 0.5;
      if (m.z > 0.0 && all(greaterThan(label, vec2(0.0))) && all(lessThan(label, vec2(1.0)))) {
        pigment = texture2D(cartonPrint, vec2(0.5 * label.x, label.y)).rgb * (0.9 + 0.05 * fine + 0.04 * cloud - 0.1 * crease);
        return vec4(shade, 0.0, -0.35, 0.0);
      }
    }
    // Flexo plates kiss the flute tips harder than the valleys.
    ink = clamp(ink, 0.0, 1.0) * (0.82 + 0.12 * near * wave - 0.3 * light - 0.5 * worn - 0.6 * crease - 0.2 * fine);
    pigment = mix(pigment, vec3(0.052, 0.034, 0.026), clamp(ink, 0.0, 1.0));
  }
  pigment *= lamps;
  return vec4(shade, 0.0, 0.0, 0.0);
`

function drawLabel(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = '#f9f7ed'
  ctx.fillRect(0, 0, 768, 512)
  ctx.fillStyle = '#20201c'
  ctx.fillRect(30, 28, 708, 94)
  ctx.font = 'bold 53px sans-serif'
  ctx.fillStyle = '#f9f7ed'
  ctx.fillText('PRESS LAB', 52, 94)
  ctx.font = 'bold 38px sans-serif'
  ctx.fillText('GROUND', 535, 90)
  ctx.fillStyle = '#20201c'
  ctx.font = 'bold 70px sans-serif'
  ctx.fillText('PL  2048', 42, 211)
  ctx.font = 'bold 27px monospace'
  ctx.fillText('SORT  B7', 547, 175)
  ctx.fillText('1 OF 1', 547, 212)
  ctx.fillRect(32, 235, 704, 5)
  // Code 39, including the start and stop characters.
  const patterns = [0x094, 0x052, 0x043, 0x085, 0x061, 0x034, 0x031, 0x124, 0x094]
  let x = 44
  for (const pattern of patterns) {
    for (let i = 0; i < 9; i++) {
      const width = (pattern & (256 >> i)) ? 12 : 5
      if (i % 2 === 0) ctx.fillRect(x, 270, width, 134)
      x += width
    }
    x += 5
  }
  ctx.textAlign = 'center'
  ctx.font = 'bold 36px monospace'
  ctx.fillText('P L - 2 0 4 8', 384, 460)
  ctx.textAlign = 'left'
}

// Handling arrows, a recycling loop and the board grade stamp.
function drawMarks(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = ctx.strokeStyle = '#fff'
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const x of [70, 190]) {
    ctx.fillRect(x - 14, 120, 28, 120)
    ctx.beginPath()
    ctx.moveTo(x - 50, 130)
    ctx.lineTo(x, 50)
    ctx.lineTo(x + 50, 130)
    ctx.fill()
  }
  ctx.fillRect(10, 268, 240, 14)
  ctx.font = 'bold 34px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('THIS SIDE UP', 130, 330)

  ctx.lineWidth = 16
  for (let i = 0; i < 3; i++) {
    const start = i * 2 * Math.PI / 3 - Math.PI / 2 + 0.35
    ctx.beginPath()
    ctx.arc(390, 165, 70, start, start + 1.35)
    ctx.stroke()
    const end = start + 1.35
    const tip = [390 + 70 * Math.cos(end), 165 + 70 * Math.sin(end)]
    const along = [-Math.sin(end), Math.cos(end)]
    const out = [Math.cos(end), Math.sin(end)]
    ctx.beginPath()
    ctx.moveTo(tip[0] + along[0] * 30, tip[1] + along[1] * 30)
    ctx.lineTo(tip[0] + out[0] * 24, tip[1] + out[1] * 24)
    ctx.lineTo(tip[0] - out[0] * 24, tip[1] - out[1] * 24)
    ctx.fill()
  }
  ctx.font = 'bold 30px sans-serif'
  ctx.fillText('RECYCLABLE', 390, 300)

  ctx.lineWidth = 7
  ctx.beginPath()
  ctx.arc(640, 190, 112, 0, 2 * Math.PI)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(640, 190, 92, 0, 2 * Math.PI)
  ctx.stroke()
  ctx.font = 'bold 24px sans-serif'
  ctx.fillText('BOX MAKER', 640, 135)
  ctx.font = 'bold 21px sans-serif'
  ctx.fillText('SINGLE WALL', 640, 175)
  ctx.fillText('32 ECT', 640, 207)
  ctx.font = 'bold 17px sans-serif'
  ctx.fillText('GROSS WT LT 65 LB', 640, 240)
  ctx.font = 'bold 44px monospace'
  ctx.fillText('4C.0C01.004', 384, 440)
  ctx.textAlign = 'left'
}
