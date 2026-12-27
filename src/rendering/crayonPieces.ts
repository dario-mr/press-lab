import { BufferGeometry, Float32BufferAttribute, Group, Mesh, Plane, Vector3, type MeshStandardMaterial } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { crayonRadius, crayonEnd, radiusAt, waxColors, type CrayonPart } from '../objects/crayons'
import { randomSequence } from '../objects/curvedFracture'
import type { RigidFragment } from '../objects/fracturePhysics'
import { clipGeometry } from './clipGeometry'
import { precutPieces } from './workpieceAssets'

// Join contour rings. Wind the two sides separately to keep the pressed faces
// broad and smooth while the thin, chipped rim catches the workshop light.
function surface(rings: Vector3[][], rgb: number[], reverse = false) {
  const mesh = new BufferGeometry()
  const points = rings.flat()
  const indices = []
  const n = rings[0].length
  for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < n; i++) {
    const a = j * n + i, b = j * n + (i + 1) % n
    if (!points[a].equals(points[b])) indices.push(a, b, b + n)
    if (!points[a + n].equals(points[b + n])) indices.push(a, b + n, a + n)
  }
  if (reverse) indices.reverse()
  mesh.setIndex(indices)
  mesh.setAttribute('position', new Float32BufferAttribute(points.flatMap(p => p.toArray()), 3))
  mesh.setAttribute('color', new Float32BufferAttribute(points.flatMap(() => rgb), rgb.length))
  mesh.computeVertexNormals()
  return mesh.toNonIndexed()
}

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
  return Array.from({ length: 40 }, (_, i) => {
    const a = i * Math.PI / 20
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

const wrappers = new WeakMap<BufferGeometry, BufferGeometry>()

function flake(part: CrayonPart, source: BufferGeometry) {
  const { stick, pressed, lo, hi } = part
  const { roll, thickness, seed } = pressed!
  const random = randomSequence(seed)
  const rim = waxRim(part)
  const lip = rim.map(() => .58 + random() * .42)
  const wax = waxColors[stick]
  // Ring coordinates run from the bottom face across the edge to the top.
  const profile = [[0, -1], [.85, -1], [1, -.76], [.98, .36], [1, .8], [.87, 1], [.56, 1], [0, 1]]
  const face = surface(profile.map(([r, h]) => rim.map(([x, z], i) =>
    new Vector3(x * r, thickness * h * (r > .8 ? lip[i] : 1), z * r))), wax, true)
  const pieces = [face]
  // Cut a strip out of the original print and fold it down over the wax.
  // Keep the text, pinstripes and colour registration on the surviving scrap.
  if (hi - lo > .12 && random() < .7) {
    const start = Math.max(lo + .008, -.637), stop = Math.min(hi - .008, .486)
    if (stop - start > .04) {
      if (!wrappers.has(source)) wrappers.set(source, wrapper(source))
      const strip = clipGeometry(wrappers.get(source)!, [
        new Plane(new Vector3(-1, 0, 0), start), new Plane(new Vector3(1, 0, 0), -stop),
        new Plane(new Vector3(0, -.55, -.835), crayonRadius * (.66 + .19 * random())),
      ])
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
    const skirt = surface([[0, -.41], [.83, -.41], [1, -.26], [.91, .1], [.54, .24], [0, .28]].map(([r, h]) =>
      rim.map(([x, z], i) => new Vector3(x * r * width + shift, thickness * h * (r ? lip[i] : 1),
        z * r * .61 + sign * crayonRadius * (.73 + r * .33 * (1 - lip[i]))))), wax, true)
    pieces.push(skirt)
  }
  return mergeGeometries(pieces).rotateX(roll)
}

function cutStick(source: BufferGeometry, { lo, hi, stick }: CrayonPart) {
  const cuts = []
  if (lo > -crayonEnd) cuts.push(new Plane(new Vector3(-1, 0, 0), lo))
  if (hi < crayonEnd) cuts.push(new Plane(new Vector3(1, 0, 0), -hi))
  const sleeve = clipGeometry(source, cuts)
  sleeve.deleteAttribute('restPosition')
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
    const rim = Array.from({ length: 28 }, (_, i) => i * Math.PI / 14)
    // Tuck the outer ring into the cut sleeve and bring the broken wax just
    // beyond its lip. A shallow shear runs continuously across the face.
    const cap = surface([[1, -.085], [.97, .035], [.9, .063], [.46, .06], [0, .07]].map(([r, d]) =>
      rim.map(a => new Vector3(x + shear(a) * r + sign * radius * d, radius * r * Math.cos(a), radius * r * Math.sin(a)))),
    color.itemSize === 4 ? [...wax, 1] : wax, sign < 0)
    pieces.push(cap)
  }
  return mergeGeometries(pieces).translate(-(lo + hi) / 2, 0, 0)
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
        const source = sticks[part.stick]
        const geometry = part.pressed ? flake(part, source) : part.lo === -crayonEnd && part.hi === crayonEnd ? source : cutStick(source, part)
        const mesh = new Mesh(geometry, material)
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
