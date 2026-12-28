import { Group, LatheGeometry, Matrix4, Quaternion, Vector2, Vector3, type MeshStandardMaterial } from 'three'
import model from '../assets/models/alarm-clock.json'
import { clockCase } from '../objects/alarmClock'
import { caseSkin, centerOf, clockParts, firstRigid, firstSplinter, glassSkin, handleSkin } from '../objects/clockModel'
import { clockDeformation, untouched, type Bent } from '../objects/clockDeformation'
import type { RigidFragment } from '../objects/fracturePhysics'
import { batchPieces, bend, bentSkin, pointsOf } from './bentSkin'
import { precutPieces } from './workpieceAssets'

let silhouette: LatheGeometry | undefined
/** A closed case keeps the back-facing selection outline behind the dial, even through the glass. */
export function clockSilhouette() {
  const { drum, bezel, middle, front } = model
  return silhouette ??= new LatheGeometry([
    [0, drum[3][1]], ...drum.slice().reverse(), bezel[1], bezel[0], [0, bezel[0][1]],
  ].map(([radius, z]) => new Vector2(radius, z)), 64)
    .rotateX(Math.atan2(front[2], front[1])).translate(middle[0], middle[1], middle[2])
}

let restingPoints: ReturnType<typeof pointsOf>[] | undefined
/** Takes longer than a frame, so the game does it before the first crush. */
export const prepareClock = () => restingPoints ??= precutPieces('alarmclock').slice(0, firstSplinter).map(piece => pointsOf(piece))

/**
 * The sheet metal, the glass and the dial are skins that follow the dents of the case, and keep them once they are
 * loose. Everything else moves with the case until its layer comes off, and bends on its own after that.
 */
export function crushedClock(scale: number, materials: MeshStandardMaterial[]) {
  const pieces = precutPieces('alarmclock')
  const layer = (piece: number) => materials[pieces[piece].groups[0].materialIndex!]
  const resting = prepareClock()
  const skins = resting.map((points, piece) => ({ ...bentSkin(pieces[piece], materials, points), shaped: untouched }))
  const sheets = skins.slice(0, firstRigid)
  // The splinters use both halves of the glass picture, so one batch draws their faces and their pale edges.
  const fittings = batchPieces(pieces.slice(firstRigid, firstSplinter), layer(firstRigid))
  const splinters = batchPieces(pieces.slice(firstSplinter), layer(firstSplinter))
  const group = new Group().add(...sheets.map(({ mesh }) => mesh), fittings, splinters)

  const size = new Vector3().setScalar(scale)
  const position = new Vector3()
  const rotation = new Quaternion()
  const home = new Matrix4()
  const matrix = new Matrix4()
  function pose({ body }: RigidFragment, target: Matrix4) {
    return target.compose(position.copy(body.translation()), rotation.copy(body.rotation()), size)
  }

  /** Whether it had to change. */
  function shape(piece: number, bent: Bent) {
    const skin = skins[piece]
    if (piece === handleSkin ? skin.shaped === bent : skin.shaped.dents === bent.dents) return false
    bend(skin, clockDeformation(piece, bent, scale))
    skin.shaped = bent
    return true
  }

  function drawSkin(piece: number, matrix: Matrix4, bent: Bent) {
    const skin = skins[piece]
    shape(piece, bent)
    skin.mesh.visible = true
    skin.mesh.matrix.copy(matrix)
    skin.mesh.matrixWorldNeedsUpdate = true
  }

  // A split replaces the array. Between splits only poses and dents change.
  let previous: readonly RigidFragment[] | undefined
  const loose = new Array<RigidFragment | undefined>(pieces.length)
  let core: RigidFragment
  let shed: number
  let lastBend: Bent | undefined
  let moveWithCase: ReturnType<typeof clockDeformation>
  function update(fragments: readonly RigidFragment[]) {
    if (previous !== fragments) {
      const current = clockCase(fragments)
      core = current.core
      shed = current.shed
      loose.fill(undefined)
      for (const fragment of fragments) loose[fragment.geometry.clock!.piece] = fragment
      previous = fragments
    }
    const { bent = untouched } = core
    if (lastBend !== bent) {
      moveWithCase = clockDeformation(caseSkin, bent, scale)
      lastBend = bent
    }
    pose(core, home)
    for (let piece = 0; piece < pieces.length; piece++) {
      const own = loose[piece]
      const { layer } = clockParts[piece]
      // Show the movement once the front and back come off. Cracks replace the whole pane.
      let shown = !!own || (layer > shed && (layer < 4 || shed === 3))
      if (piece === glassSkin) shown = !bent.cracked && shed < 2
      if (piece >= firstSplinter) shown = !!own || bent.cracked
      if (piece < firstRigid) {
        if (shown) drawSkin(piece, own && own !== core ? pose(own, matrix) : home, own?.bent ?? bent)
        else skins[piece].mesh.visible = false
        continue
      }
      const fitting = piece < firstSplinter
      const mesh = fitting ? fittings : splinters
      const slot = piece - (fitting ? firstRigid : firstSplinter)
      mesh.setVisibleAt(slot, shown)
      if (!shown) continue
      if (fitting && shape(piece, own?.bent ?? untouched)) mesh.setGeometryAt(slot, skins[piece].mesh.geometry)
      if (own) mesh.setMatrixAt(slot, pose(own, matrix))
      else {
        const { x, y, z } = moveWithCase(position.copy(centerOf(piece)))
        mesh.setMatrixAt(slot, matrix.makeTranslation(x, y, z).premultiply(home))
      }
    }
  }
  return {
    group, update,
    dispose() {
      for (const { mesh } of skins) mesh.geometry.dispose()
      fittings.dispose()
      splinters.dispose()
    },
  }
}
