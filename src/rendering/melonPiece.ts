import { BufferAttribute, BufferGeometry, Vector3 } from 'three'
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js'
import { melonSize } from '../objects/catalogueSolids'
import { fragmentHullScale, type FragmentGeometry } from '../objects/cuboidFracture'

const noise = new ImprovedNoise()
function tear(x: number, y: number, z: number) {
  return noise.noise(9 * x, 9 * y, 9 * z) + 0.48 * noise.noise(21 * x, 21 * y, 21 * z) + 0.19 * noise.noise(39 * x, 39 * y, 39 * z)
}

// A smooth displacement field leaves matching tears across opposing faces.
// Subdivide the longest edge first so neighbours split shared edges alike.
const diameter = melonSize.width
function tornFace(out: number[], a: Vector3, b: Vector3, c: Vector3,
  movedA = displace(a), movedB = displace(b), movedC = displace(c)) {
  const ab = a.distanceToSquared(b)
  const bc = b.distanceToSquared(c)
  const ca = c.distanceToSquared(a)
  if (Math.max(ab, bc, ca) > (0.037 * diameter) ** 2) {
    if (bc > ab && bc >= ca) [a, b, c, movedA, movedB, movedC] = [b, c, a, movedB, movedC, movedA]
    else if (ca > ab && ca > bc) [a, b, c, movedA, movedB, movedC] = [c, a, b, movedC, movedA, movedB]
    const mid = a.clone().lerp(b, 0.5)
    const movedMid = displace(mid)
    tornFace(out, a, mid, c, movedA, movedMid, movedC)
    tornFace(out, mid, b, c, movedMid, movedB, movedC)
    return
  }
  out.push(movedA.x, movedA.y, movedA.z, movedB.x, movedB.y, movedB.z, movedC.x, movedC.y, movedC.z)
}

function displace(p: Vector3) {
  const x = p.x / diameter, y = p.y / diameter, z = p.z / diameter
  const dx = tear(x, y, z)
  const dy = tear(y + 2, z, x)
  const dz = tear(z, x + 5, y)
  // Let the crack wander along the skin without denting the outer contour.
  const r2 = x * x + y * y + z * z
  const skin = Math.min(1, Math.max(0, (r2 - 0.17) * 15))
  const radial = skin * (dx * x + dy * y + dz * z) / Math.max(r2, 0.17)
  const amplitude = diameter * (0.028 - 0.004 * skin)
  return new Vector3(p.x + amplitude * (dx - radial * x), p.y + amplitude * (dy - radial * y), p.z + amplitude * (dz - radial * z))
}

export function melonPiece({ indices, vertices, center, exteriorIndexCount }: FragmentGeometry) {
  const mesh = new BufferGeometry()
  const source: number[] = []
  const point = (index: number) => new Vector3().fromArray(vertices, indices[index] * 3).add(center)
  let skin = 0
  for (let i = 0; i < indices.length; i += 3) {
    tornFace(source, point(i), point(i + 1), point(i + 2))
    if (i + 3 === exteriorIndexCount) skin = source.length / 3
  }
  const position = new BufferAttribute(new Float32Array(source), 3)
  mesh.setAttribute('restPosition', position.clone())
  mesh.setAttribute('position', position)
  mesh.addGroup(0, skin, 0)
  mesh.addGroup(skin, position.count - skin, 1)
  mesh.computeVertexNormals()
  const normal = new Vector3()
  for (let i = 0; i < skin; i++) {
    normal.fromBufferAttribute(position, i).normalize()
    mesh.attributes.normal.setXYZ(i, normal.x, normal.y, normal.z)
  }
  return mesh.translate(-center.x, -center.y, -center.z).scale(fragmentHullScale, fragmentHullScale, fragmentHullScale)
}
