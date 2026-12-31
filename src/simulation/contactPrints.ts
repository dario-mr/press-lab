import { Color, Quaternion, Vector3 } from 'three'
import { lubricate, type RigidFragment } from '../objects/fracturePhysics'
import type { WorkpieceId } from '../objects/workpieceDefinitions'
import { pressHeads } from './pressHeads'
import { bedTop } from './rig.mjs'
import { addMark, type Mark, type Trial } from './trial'

// Loose brick dust on the blade is lighter than the compacted print on the bed.
const bladePigments = { melon: 0x951328, apple: 0xd8af63, brick: 0xb76038, concrete: 0x827a6e }
const pigments: Partial<Record<WorkpieceId, number>> = {
  ...bladePigments, brick: 0x712e19,
  glass: 0x568577, tile: 0xbc795b, mug: 0xd6c6b5,
}

/** At rupture the halves can spring clear before their first solver contact.
 * Sample the strip of flesh swept up each blade face during indentation. */
export function printMelonCut(marks: Mark[], centre: { x: number; y: number; z: number }, radius: number, gap: number) {
  const { halfLength, halfWidth, length } = pressHeads.wedge
  const width = halfLength / 5
  // Centred cuts wet both faces. On a grazing cut the far face misses the flesh.
  for (const side of [-1, 1]) {
    if (side * centre.x < -halfWidth) continue
    for (let i = -4; i <= 4; i++) {
      const z = i * width
      const section = radius ** 2 - centre.x ** 2 - (z - centre.z) ** 2
      if (section <= 0) continue
      const depth = Math.min(length, centre.y + Math.sqrt(section) - gap)
      if (depth < 0.01) continue
      // The patch runs from the cutting edge up the face. Keep its corners inside the blade.
      bladePrint(marks, 'melon', side, depth / 2, z, width, depth / 2)
    }
  }
}

function bladePrint(marks: Mark[], id: keyof typeof bladePigments, side: number, y: number, z: number, size: number, reach: number) {
  const { halfWidth, length } = pressHeads.wedge
  const slope = Math.atan2(length, halfWidth)
  addMark(marks, {
    kind: id === 'apple' || id === 'melon' ? 'pulp' : 'powder', head: 'wedge', color: bladePigments[id],
    x: side * y * halfWidth / length, y, z, turn: side * slope, size,
    stretch: reach / (size * Math.sin(slope)),
  })
}

/** Broken apple and masonry slide up the blade. Keep each streak on its face
 * and skip repeated contacts over the same patch of steel. */
export function printBladeContact({ world, controller, residue }: Trial, shard: RigidFragment, id: WorkpieceId) {
  if (id !== 'apple' && id !== 'brick' && id !== 'concrete') return
  const { headCollider, gap } = controller
  if (!headCollider) return
  const { halfLength, length } = pressHeads.wedge
  const size = Math.min(0.035, Math.cbrt(shard.geometry.volume) * 0.35)
  world.contactPair(shard.collider, headCollider, manifold => {
    const normal = manifold.normal()
    if (Math.abs(normal.x) < 0.8) return
    for (let i = 0; i < manifold.numSolverContacts(); i++) {
      const point = manifold.solverContactPoint(i)
      if (!point) continue
      const side = Math.sign(point.x)
      const y = point.y - gap
      const reach = Math.min(size * 1.4, y, length - y)
      if (!side || reach < 0.005) continue
      const z = Math.max(size - halfLength, Math.min(halfLength - size, point.z))
      if (residue.marks.some(m => m.head === 'wedge' && m.color === bladePigments[id] && side * m.x > 0
        && Math.abs(m.y - y) < size && Math.abs(m.z - z) < size)) continue
      bladePrint(residue.marks, id, side, y, z, size, reach)
    }
  })
}

/** A sliding contact picks up some of the previous deposit. Snapshots share
 * the old marks, so leave those intact and put the mixture in the new stroke. */
function deposit(marks: Mark[], print: Mark, id: WorkpieceId) {
  let pick: Mark | undefined
  for (let i = marks.length - 1; i >= 0; i--) {
    const old = marks[i]
    if (old.head !== print.head || (old.kind !== 'pulp' && old.kind !== 'powder')) continue
    const distance = Math.max(Math.abs(print.x - old.x), Math.abs(print.z - old.z))
    if (distance > print.size + old.size) continue
    if (old.kind === print.kind && distance < 0.82 * Math.max(old.size, print.size)) return
    if (old.kind !== print.kind && distance < old.size) pick ??= old
  }
  if (pick) print.color = new Color(print.color).lerp(new Color(pick.color), 0.35).getHex()
  addMark(marks, print)
  // The press traps grains and loose pulp at the trailing edge. Their size
  // is below the rigid-body cutoff. Keep them in the same bounded history.
  if (!print.head) {
    const wet = print.kind === 'pulp'
    for (let i = 0; i < (wet ? 2 : 4); i++) {
      const turn = print.turn + i * 2.4
      const x = print.x + Math.cos(turn) * print.size * 0.76
      const z = print.z - Math.sin(turn) * print.size * 0.76
      if (Math.max(Math.abs(x), Math.abs(z)) > bedTop / 2 - 0.015) continue
      const seed = id === 'melon' && !i && Math.sin(turn * 71) > 0
      const size = Math.min(0.017, print.size * (0.08 + 0.12 * Math.abs(Math.sin(turn * 35))))
      addMark(marks, { kind: wet ? 'juice' : 'fragment', x, y: 0.001, z, turn,
        size: seed ? 0.005 : size, color: seed ? 0x251912 : print.color })
    }
  }
  return pick
}

/** The solver gives the real footprint, including off-centre hits and piles.
 * Never project an airborne or supported fragment onto the bed beneath it. */
export function printContact({ world, controller, plateCollider, residue }: Trial, shard: RigidFragment, id: WorkpieceId) {
  const color = pigments[id]
  if (!color) return
  const at = shard.body.translation()
  const previous = shard.rub
  if (previous && Math.abs(at.x - previous.x) + Math.abs(at.z - previous.z) < 0.045
    && Math.abs(at.y - previous.y) < 0.015) return
  const wet = id === 'apple' || id === 'melon'
  const { x: vx, z: vz } = shard.body.linvel()
  const speed = Math.hypot(vx, vz)
  const size = Math.min(0.16, Math.cbrt(shard.geometry.volume) * (wet ? 0.69 : 0.51))
  const wasWet = shard.pickup?.wet
  world.contactPairsWith(shard.collider, other => {
    const top = other.handle === plateCollider.handle
    if (top ? controller.head !== 'flat' : !other.parent()?.isFixed()) return
    world.contactPair(shard.collider, other, manifold => {
      let x = 0, z = 0, count = 0
      for (let i = 0; i < manifold.numSolverContacts(); i++) {
        const p = manifold.solverContactPoint(i)
        if (!p || Math.abs(p.y - (top ? controller.gap : 0)) > 0.025 || Math.max(Math.abs(p.x), Math.abs(p.z)) > bedTop / 2) continue
        x += p.x
        z += p.z
        count++
      }
      if (!count) return
      shard.rub = { x: at.x, y: at.y, z: at.z }
      x /= count
      z /= count
      const turn = speed > 0.04 ? Math.atan2(-vz, vx) : x * 71 + z * 43
      const pick = deposit(residue.marks, {
        kind: wet ? 'pulp' : 'powder', head: top ? 'flat' : undefined,
        x, y: 0, z, color, size, turn, stretch: 1.15 + Math.min(1.3, speed * 0.55),
      }, id)
      if (pick && !shard.pickup) {
        const inverse = new Quaternion().copy(shard.body.rotation()).invert()
        const point = new Vector3(x, top ? controller.gap : 0, z).sub(at).applyQuaternion(inverse)
        if (shard.compression) point.applyMatrix4(shard.compression.clone().invert())
        shard.pickup = { color: pick.color, wet: pick.kind === 'pulp', size: Math.min(size, pick.size) * 0.4,
          point: point.toArray(), rotation: inverse.toArray() }
      }
    })
  })
  if (!wasWet && shard.pickup?.wet) lubricate(shard)
}
