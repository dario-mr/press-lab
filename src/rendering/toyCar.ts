import {
  BatchedMesh, Group, MathUtils, Matrix4, Quaternion, Vector3, type BufferGeometry, type MeshStandardMaterial,
} from 'three'
import type { RigidFragment } from '../objects/fracturePhysics'
import { crushPoint, toyCarPieces, type Crush, type Dent } from '../objects/toyCar'
import { bend, bentSkin, pointsOf } from './bentSkin'
import { precutPieces } from './workpieceAssets'

/** How far on either side of the crease the sheet metal bends from one half into the other. */
const crumple = 0.045
const untouched: Crush = { sag: 0, dents: [], spent: false }
const one = new Vector3(1, 1, 1)

/** The wheels, the whole panes and their splinters in the order of the model's meshes. */
const [firstWheel, panes, firstSplinter] = [1, 5, 6]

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
  const skins = [pieces[0], pieces[panes]].map((rest, i) => bentSkin(rest, materials, restingPoints[i]))
  const wheels = batch(pieces.slice(firstWheel, panes), layer(firstWheel))
  const splinters = batch(pieces.slice(firstSplinter), layer(firstSplinter))
  const group = new Group().add(skins[0].mesh, skins[1].mesh, wheels, splinters)

  const size = one.clone().multiplyScalar(scale)
  const pose = ({ body }: RigidFragment, target = new Matrix4()) =>
    target.compose(new Vector3().copy(body.translation()), new Quaternion().copy(body.rotation()), size)
  const other = new Vector3()

  function shape(castings: readonly RigidFragment[], across: Matrix4 | undefined, shown: typeof skins) {
    const halves = castings.map(({ geometry, crush = untouched }) => ({ crush, half: geometry.toyCar!.half }))
    const crease = halves[0].half?.crease ?? 0
    const place = (point: Vector3) => {
      const share = across ? MathUtils.smoothstep(point.x, crease - crumple, crease + crumple) : 0
      if (share) crushPoint(other.copy(point), halves[1].crush, scale, halves[1].half).applyMatrix4(across!)
      return share === 1 ? point.copy(other) : crushPoint(point, halves[0].crush, scale, halves[0].half).lerp(other, share)
    }
    for (const skin of shown) bend(skin, place)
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
