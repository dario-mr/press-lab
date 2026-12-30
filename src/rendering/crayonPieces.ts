import { BufferAttribute, BufferGeometry, Float32BufferAttribute, Group, Mesh, Plane, Vector3, type MeshStandardMaterial } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { crayonRadius, crayonEnd, radiusAt, waxColors, type CrayonPart } from '../objects/crayons'
import { randomSequence } from '../objects/curvedFracture'
import type { RigidFragment } from '../objects/fracturePhysics'
import { vertexNormals } from './bentSkin'
import { clipGeometry, TriangleBlocks } from './clipGeometry'
import { precutPieces } from './workpieceAssets'

// Each wax profile has the same triangles on every cut. A zero-radius
// ring closes a face, so only one triangle of each quad survives there.
function contour(n: number, profile: number[][], reverse = true) {
  const faces = []
  for (let j = 0; j < profile.length - 1; j++) for (let i = 0; i < n; i++) {
    const a = 3 * (j * n + i), b = 3 * (j * n + (i + 1) % n)
    if (profile[j][0]) faces.push(a, b, b + 3 * n)
    if (profile[j + 1][0]) faces.push(a, b + 3 * n, a + 3 * n)
  }
  const corners = Uint32Array.from(reverse ? faces.reverse() : faces)
  const points = new Float32Array(profile.length * n * 3)
  const p = new Vector3()
  return (rgb: number[], place: (p: Vector3, r: number, h: number, i: number) => Vector3) => {
    let k = 0
    for (const [r, h] of profile) for (let i = 0; i < n; i++, k += 3) place(p, r, h, i).toArray(points, k)
    const normals = vertexNormals(points, corners)

    // Expand into non-indexed triangles to match the clipped print.
    const positions = new Float32Array(corners.length * 3), shading = new Float32Array(corners.length * 3)
    const colors = new Float32Array(corners.length * rgb.length)
    for (let i = 0; i < corners.length; i++) {
      const from = corners[i]
      for (let j = 0; j < 3; j++) {
        positions[3 * i + j] = points[from + j]
        shading[3 * i + j] = normals[from + j]
      }
      for (let j = 0; j < rgb.length; j++) colors[i * rgb.length + j] = rgb[j]
    }
    return new BufferGeometry().setAttribute('position', new BufferAttribute(positions, 3))
      .setAttribute('normal', new BufferAttribute(shading, 3))
      .setAttribute('color', new BufferAttribute(colors, rgb.length))
  }
}

const rimCount = 40
const flakeFace = contour(rimCount, [[0, -1], [.85, -1], [1, -.76], [.98, .36], [1, .8], [.87, 1], [.56, 1], [0, 1]])
const tornLip = contour(rimCount, [[0, -.41], [.83, -.41], [1, -.26], [.91, .1], [.54, .24], [0, .28]])
const capProfile = [[1, -.085], [.97, .035], [.9, .063], [.46, .06], [0, .07]]
const angles = Array.from({ length: 28 }, (_, i) => i * Math.PI / 14)
const leftCap = contour(angles.length, capProfile)
const rightCap = contour(angles.length, capProfile, false)

function waxRim(part: CrayonPart) {
  const { lo, hi, pressed } = part
  const random = randomSequence(pressed!.seed)
  const half = (hi - lo) / 2
  const spread = crayonRadius * (.88 + .47 * random())
  const skew = (random() - .5) * .85
  const bias = (random() - .5) * .68
  const phase = random() * Math.PI * 2
  // The sleeve tears along the barrel. Each exposed side spreads by a
  // different amount, with a much smaller chipped edge on the wax itself.
  return Array.from({ length: rimCount }, (_, i) => {
    const a = i * 2 * Math.PI / rimCount
    const u = Math.cos(a), v = Math.sin(a)
    const irregular = 1 + .11 * Math.sin(3*a + phase) + .075 * Math.sin(5*a - phase) + .11 * (random() - .5)
    const x = Math.sign(u) * Math.abs(u) ** .56
    const z = Math.sign(v) * Math.abs(v) ** .6
    return [half * (x + .16 * skew * z) * irregular,
      spread * (z * (1 + bias * x) + skew * x) * irregular] as const
  })
}

function wrapper(source: BufferGeometry) {
  const { position, color } = source.attributes
  const positions = [], colors = []
  for (let i = 0; i < position.count; i += 3) {
    // Drop the underlying wax and the inside face of the sleeve before
    // flattening. Otherwise both layers fight for the same depth.
    if ([i, i + 1, i + 2].some(j => Math.hypot(position.getY(j), position.getZ(j)) < crayonRadius - .0001)) continue
    for (let j = i; j < i + 3; j++) {
      positions.push(position.getX(j), position.getY(j), position.getZ(j))
      colors.push(color.getX(j), color.getY(j), color.getZ(j))
    }
  }
  const mesh = new BufferGeometry()
  mesh.setAttribute('position', new Float32BufferAttribute(positions, 3))
  mesh.setAttribute('color', new Float32BufferAttribute(colors, 3))
  return mesh
}

// Decode the normalized print colours once per stick. Cuts only need the
// local attributes, and can skip whole blocks of triangles beyond the cut.
const stockByStick = new WeakMap<BufferGeometry, { stick: TriangleBlocks; paper: TriangleBlocks }>()
function cuttingStock(source: BufferGeometry) {
  let stock = stockByStick.get(source)
  if (!stock) {
    const { position, normal, color } = source.attributes
    const print = new Float32Array(color.count * color.itemSize)
    for (let i = 0; i < color.count; i++) {
      for (let j = 0; j < color.itemSize; j++) print[i * color.itemSize + j] = color.getComponent(i, j)
    }
    const stick = new BufferGeometry().setAttribute('position', position).setAttribute('normal', normal)
      .setAttribute('color', new BufferAttribute(print, color.itemSize))
    stock = { stick: new TriangleBlocks(stick), paper: new TriangleBlocks(wrapper(stick)) }
    stockByStick.set(source, stock)
  }
  return stock
}

export function prepareCrayons() {
  precutPieces('crayons').forEach(cuttingStock)
}

function flake(part: CrayonPart, source: BufferGeometry) {
  const { stick, pressed, lo, hi } = part
  const { roll, thickness, seed } = pressed!
  const random = randomSequence(seed)
  const rim = waxRim(part)
  const lip = rim.map(() => .58 + random() * .42)
  const wax = waxColors[stick]
  const face = flakeFace(wax, (p, r, h, i) =>
    p.set(rim[i][0] * r, thickness * h * (r > .8 ? lip[i] : 1), rim[i][1] * r))
  const pieces = [face]
  // Cut a strip out of the original print and fold it down over the wax.
  // Keep the text, pinstripes and colour registration on the surviving scrap.
  if (hi - lo > .12 && random() < .7) {
    const start = Math.max(lo + .008, -.637), stop = Math.min(hi - .008, .486)
    if (stop - start > .04) {
      const { paper } = cuttingStock(source)
      const strip = clipGeometry(paper.geometry, [
        new Plane(new Vector3(-1, 0, 0), start), new Plane(new Vector3(1, 0, 0), -stop),
        new Plane(new Vector3(0, -.55, -.835), crayonRadius * (.66 + .19 * random())),
      ], undefined, paper)
      strip.rotateX(-.988).translate(-(hi + lo) / 2, 0, 0)
      const { position, color } = strip.attributes
      const offset = (random() - .5) * .04
      const slant = (random() - .5) * .38
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i), z = position.getZ(i)
        const ink = color.getX(i) + color.getY(i) + color.getZ(i) < .1
        const crease = .002 * Math.sin(z * 140 + seed) + .001 * Math.cos(x * 87)
        const tear = .003 * Math.sin(z * 286 + seed) + .006 * Math.sin(z * 74 + seed)
        position.setXYZ(i, x + tear, thickness + crease + (ink ? .006 : .003), z + x * slant + offset)
      }
      strip.computeVertexNormals()
      pieces.push(strip)
    }
  }
  // Thin torn lips where wax has been forced sideways past the paper.
  for (const sign of [-1, 1]) {
    const shift = (random() - .5) * (hi - lo) * .5
    const width = .35 + .52 * random()
    const skirt = tornLip(wax, (p, r, h, i) =>
      p.set(rim[i][0] * r * width + shift, thickness * h * (r ? lip[i] : 1),
        rim[i][1] * r * .61 + sign * crayonRadius * (.73 + r * .33 * (1 - lip[i]))))
    pieces.push(skirt)
  }
  return mergeGeometries(pieces).rotateX(roll)
}

function cutStick(source: BufferGeometry, { lo, hi, stick }: CrayonPart) {
  const cuts = []
  if (lo > -crayonEnd) cuts.push(new Plane(new Vector3(-1, 0, 0), lo))
  if (hi < crayonEnd) cuts.push(new Plane(new Vector3(1, 0, 0), -hi))
  const blocks = cuttingStock(source).stick
  const sleeve = clipGeometry(blocks.geometry, cuts, undefined, blocks)
  const pieces = [sleeve]
  const { position, color } = sleeve.attributes
  for (const plane of cuts) {
    const sign = plane.normal.x
    const x = -sign * plane.constant
    const radius = radiusAt(x)
    const phase = stick * 1.83 + x * 14
    const shear = (a: number) => radius * (.14 * Math.sin(a + phase) + .04 * Math.cos(3*a - phase))
    for (let i = 0; i < position.count; i++) {
      if (Math.abs(position.getX(i) - x) > 1e-5) continue
      const a = Math.atan2(position.getZ(i), position.getY(i))
      position.setX(i, x + shear(a))
    }
    const wax = waxColors[stick]
    // Tuck the outer ring into the cut sleeve and bring the broken wax just
    // beyond its lip. A shallow shear runs continuously across the face.
    const build = sign < 0 ? leftCap : rightCap
    const cap = build(color.itemSize === 4 ? [...wax, 1] : wax, (p, r, d, i) => {
      const a = angles[i]
      return p.set(x + shear(a) * r + sign * radius * d, radius * r * Math.cos(a), radius * r * Math.sin(a))
    })
    pieces.push(cap)
  }
  return mergeGeometries(pieces).translate(-(lo + hi) / 2, 0, 0)
}

export function crayonGeometry(source: BufferGeometry, part: CrayonPart) {
  if (part.pressed) return flake(part, source)
  return part.lo === -crayonEnd && part.hi === crayonEnd ? source : cutStick(source, part)
}

// Keep the original label coordinates on survivors. Only newly split bodies
// need a mesh, even when a later stroke cuts a surviving piece at a new angle.
export function looseCrayons(scale: number, material: MeshStandardMaterial) {
  const sticks = precutPieces('crayons')
  const group = new Group()
  const meshes = new Map<RigidFragment, Mesh>()
  let previous: readonly RigidFragment[] | undefined

  function remove(fragment: RigidFragment, mesh: Mesh) {
    if (!sticks.includes(mesh.geometry)) mesh.geometry.dispose()
    group.remove(mesh)
    meshes.delete(fragment)
  }
  function update(fragments: readonly RigidFragment[]) {
    if (previous !== fragments) {
      for (const [fragment, mesh] of meshes) if (!fragments.includes(fragment)) remove(fragment, mesh)
      for (const fragment of fragments) {
        if (meshes.has(fragment)) continue
        const part = fragment.geometry.crayon!
        const mesh = new Mesh(crayonGeometry(sticks[part.stick], part), material)
        mesh.matrixAutoUpdate = false
        mesh.scale.setScalar(scale)
        mesh.castShadow = mesh.receiveShadow = true
        group.add(mesh)
        meshes.set(fragment, mesh)
      }
      previous = fragments
    }
    for (const [{ body, compression }, mesh] of meshes) {
      mesh.position.copy(body.translation())
      mesh.quaternion.copy(body.rotation())
      mesh.updateMatrix()
      if (compression) mesh.matrix.multiply(compression)
    }
  }
  return { group, update, dispose() { for (const [fragment, mesh] of meshes) remove(fragment, mesh) } }
}
