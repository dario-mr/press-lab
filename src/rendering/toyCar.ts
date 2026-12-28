import {
  BatchedMesh, BufferGeometry, Group, MathUtils, Matrix4, Mesh, Quaternion, Vector3, type MeshStandardMaterial,
} from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import type { RigidFragment } from '../objects/fracturePhysics'
import { crushPoint, toyCarPieces, type Crush, type Dent } from '../objects/toyCar'
import { precutPieces } from './workpieceAssets'

/** How far on either side of the crease the sheet metal bends from one half into the other. */
const bend = 0.045
const untouched: Crush = { sag: 0, dents: [], spent: false }
const one = new Vector3(1, 1, 1)

/** The wheels, the whole panes and their splinters in the order of the model's meshes. */
const [firstWheel, panes, firstSplinter] = [1, 5, 6]

/** Faces with their own colour or normal repeat a vertex. This finds the points that really differ, which are less than half as many. */
function pointsOf(skin: BufferGeometry) {
  const { index, attributes: { position } } = mergeVertices(new BufferGeometry().setAttribute('position', skin.attributes.position))
  const [of, points] = [index!.array, position.array as Float32Array]
  const faces = Uint32Array.from(skin.index!.array, vertex => 3 * of[vertex])
  return { of, points, faces, normals: smoothNormals(points, faces, new Float32Array(points.length)) }
}

// three's own version takes five times as long.
function smoothNormals(points: Float32Array, faces: Uint32Array, normals: Float32Array) {
  normals.fill(0)
  for (let i = 0; i < faces.length; i += 3) {
    const [a, b, c] = [faces[i], faces[i + 1], faces[i + 2]]
    const [ux, uy, uz] = [points[b] - points[a], points[b + 1] - points[a + 1], points[b + 2] - points[a + 2]]
    const [vx, vy, vz] = [points[c] - points[a], points[c + 1] - points[a + 1], points[c + 2] - points[a + 2]]
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    for (let j = 0; j < 3; j++) {
      const corner = faces[i + j]
      normals[corner] += x
      normals[corner + 1] += y
      normals[corner + 2] += z
    }
  }
  return normals
}

let restingPoints: ReturnType<typeof pointsOf>[] | undefined
/** Takes longer than a frame, so the game does it before the first crush. */
export const prepareCar = () => restingPoints ??= [0, panes].map(piece => pointsOf(precutPieces('toycar')[piece]))

function batch(pieces: readonly BufferGeometry[], material: MeshStandardMaterial) {
  const mesh = new BatchedMesh(pieces.length, pieces.reduce((sum, piece) => sum + piece.attributes.position.count, 0), 0, material)
  mesh.castShadow = mesh.receiveShadow = true
  mesh.frustumCulled = false
  for (const piece of pieces) mesh.setVisibleAt(mesh.addInstance(mesh.addGeometry(piece)), false)
  return mesh
}

/**
 * The casting is one skin that follows its dents, and that stretches over the crease once it has folded into two
 * bodies. The wheels and the splinters are rigid.
 */
export function crushedCar(scale: number, materials: MeshStandardMaterial[]) {
  const pieces = precutPieces('toycar')
  const layer = (piece: number) => materials[pieces[piece].groups[0].materialIndex!]
  const restingPoints = prepareCar()
  const skins = [pieces[0], pieces[panes]].map((rest, i) => {
    const mesh = new Mesh(rest.clone(), materials)
    mesh.matrixAutoUpdate = false
    mesh.frustumCulled = false
    mesh.castShadow = mesh.receiveShadow = true
    mesh.visible = false
    const resting = restingPoints[i]
    return { mesh, rest, ...resting, moved: resting.points.slice(), turned: resting.normals.slice() }
  })
  const wheels = batch(pieces.slice(firstWheel, panes), layer(firstWheel))
  const splinters = batch(pieces.slice(firstSplinter), layer(firstSplinter))
  const group = new Group().add(skins[0].mesh, skins[1].mesh, wheels, splinters)

  const size = one.clone().multiplyScalar(scale)
  const pose = ({ body }: RigidFragment, target = new Matrix4()) =>
    target.compose(new Vector3().copy(body.translation()), new Quaternion().copy(body.rotation()), size)
  const [p, n, before, after, other] = Array.from({ length: 5 }, () => new Vector3())
  const turn = new Quaternion()

  function shape(castings: readonly RigidFragment[], across: Matrix4 | undefined, shown: typeof skins) {
    const halves = castings.map(({ geometry, crush = untouched }) => ({ crush, half: geometry.toyCar!.half }))
    const crease = halves[0].half?.crease ?? 0
    const place = (point: Vector3) => {
      const share = across ? MathUtils.smoothstep(point.x, crease - bend, crease + bend) : 0
      if (share) crushPoint(other.copy(point), halves[1].crush, scale, halves[1].half).applyMatrix4(across!)
      return share === 1 ? point.copy(other) : crushPoint(point, halves[0].crush, scale, halves[0].half).lerp(other, share)
    }
    for (const { mesh: { geometry }, rest, of, points, faces, normals, moved, turned } of shown) {
      // Plain numbers, because the vector methods for attributes and arrays take five times as long here.
      for (let k = 0; k < moved.length; k += 3) {
        place(p.set(points[k], points[k + 1], points[k + 2]))
        moved[k] = p.x
        moved[k + 1] = p.y
        moved[k + 2] = p.z
      }
      smoothNormals(moved, faces, turned)
      const { position, normal } = geometry.attributes
      const own = rest.attributes.normal.array
      for (let i = 0, k = 0; i < of.length; i++, k += 3) {
        const from = 3 * of[i]
        // The normals from Blender turn along with the surface around them.
        turn.setFromUnitVectors(before.set(normals[from], normals[from + 1], normals[from + 2]).normalize(),
          after.set(turned[from], turned[from + 1], turned[from + 2]).normalize())
        n.set(own[k], own[k + 1], own[k + 2]).applyQuaternion(turn)
        position.array[k] = moved[from]
        position.array[k + 1] = moved[from + 1]
        position.array[k + 2] = moved[from + 2]
        normal.array[k] = n.x
        normal.array[k + 1] = n.y
        normal.array[k + 2] = n.z
      }
      position.needsUpdate = normal.needsUpdate = true
      geometry.computeBoundingSphere()
    }
  }

  let shaped: (readonly Dent[] | undefined)[] = []
  let folded = new Matrix4()
  const matrix = new Matrix4()
  function update(fragments: readonly RigidFragment[]) {
    const castings = fragments.filter(({ geometry }) => geometry.toyCar!.hulls)
    const [first, second] = castings
    const { has } = first.geometry.toyCar!
    const glazed = has === 'glass and wheels'
    const across = second && pose(first).scale(one.clone().divideScalar(scale)).invert()
      .multiply(pose(second).scale(one.clone().divideScalar(scale)))
    if (across) across.setPosition(new Vector3().setFromMatrixPosition(across).divideScalar(scale))
    skins[1].mesh.visible = glazed
    const dents = castings.map(({ crush }) => crush?.dents)
    if (dents.length !== shaped.length || dents.some((list, i) => list !== shaped[i])
      || across?.elements.some((value, i) => Math.abs(value - folded.elements[i]) > 2e-5)) {
      shape(castings, across, glazed ? skins : skins.slice(0, 1))
      shaped = dents
      if (across) folded = across
    }
    skins[0].mesh.visible = true
    for (const { mesh } of skins) {
      pose(first, mesh.matrix)
      mesh.matrixWorldNeedsUpdate = true
    }
    if (has) for (let i = 0; i < 4; i++) {
      const { x, y, z } = toyCarPieces[firstWheel + i].center
      wheels.setVisibleAt(i, true)
      wheels.setMatrixAt(i, pose(first, matrix).multiply(new Matrix4().makeTranslation(x, y + (first.crush?.sag ?? 0), z)))
    }
    const loose = new Set<number>()
    for (const fragment of fragments) {
      const { piece } = fragment.geometry.toyCar!
      if (piece === undefined) continue
      pose(fragment, matrix)
      if (piece < panes) {
        wheels.setVisibleAt(piece - firstWheel, true)
        wheels.setMatrixAt(piece - firstWheel, matrix)
      } else {
        loose.add(piece - firstSplinter)
        splinters.setMatrixAt(piece - firstSplinter, matrix)
      }
    }
    for (let i = 0; i < splinters.instanceCount; i++) splinters.setVisibleAt(i, loose.has(i))
  }
  return {
    group, update,
    dispose() {
      for (const { mesh } of skins) mesh.geometry.dispose()
      wheels.dispose()
      splinters.dispose()
    },
  }
}
