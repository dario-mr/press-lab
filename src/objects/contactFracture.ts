import { Quaternion, Vector3 } from 'three'
import { pressHeads, ramRadius, type PressHead } from '../simulation/pressHeads'
import { brickSections, concreteCores, createCoredBrickFracture, joinSections } from './brickCores'
import { bulbBase } from './bulb'
import { cratePattern, plankSplit, weakenPlank } from './crate'
import { createCuboidFracture, type FragmentGeometry } from './cuboidFracture'
import { applePattern, cutProfilePattern, handlePieces, melonPattern, randomSequence, splitSolid } from './curvedFracture'
import { ballGrid } from './magneticBalls'
import { discoPattern } from './discoBall'
import { dollPattern } from './dolls'
import { alarmClockPattern } from './alarmClock'
import { crayonPieces } from './crayons'
import { geodeHalves } from './geode'
import { keyboardPattern } from './keyboard'
import { laptopPattern } from './laptop'
import { lampPattern } from './lavaLamp'
import type { Lump } from './lavaWax'
import { bankCells } from './piggyBank'
import { soapPattern, type Dent } from './soap'
import { toyCarPattern } from './toyCar'
import { scaledWorkpiece, type WorkpieceDefinition } from './workpieceDefinitions'

// Stored in the unscaled model frame so scene snapshots need no generated meshes.
export interface ToolContact {
  head: PressHead
  point: [number, number, number]
  /** Lowest point of the tool, where it is not the middle of the contact. */
  tip?: [number, number, number]
  rotation: [number, number, number, number]
  /** Every mark on a bar of soap once this tool cracks it. */
  dents?: readonly Dent[]
  /** The loose wax in a lava lamp as its bottle burst. */
  wax?: readonly Lump[]
}

export type Split<T> = (part: T, normal: Vector3, distance: number) => [T, T] | undefined

export function contactFracture(definition: WorkpieceDefinition, contact: ToolContact) {
  const scale = definition.size?.factor ?? 1
  const base = definition.size?.definition ?? definition
  if (base.representation !== 'rigid' || !base.material.fracture) return definition
  const { dimensions: size, geometry } = base
  const point = new Vector3().fromArray(contact.point)
  const rotation = new Quaternion().fromArray(contact.rotation)
  const inverse = rotation.clone().invert()
  const radius = ramRadius / scale
  const { head } = contact
  const perimeter = head === 'cylinder' || head === 'flat'
  const count = { wedge: 1, point: 3, cylinder: 8, flat: 4 }[head]
  const planes = Array.from({ length: count }, (_, i) => {
    const angle = i * Math.PI * (perimeter ? 2 : 1) / count
    const normal = new Vector3(Math.cos(angle), 0, Math.sin(angle)).applyQuaternion(rotation)
    const inset = head === 'flat' ? pressHeads.flat.footprint[i % 2] / scale : head === 'cylinder' ? radius : 0
    return { normal, distance: normal.dot(point) + inset }
  })
  // Irregular crushing and wall tessellation are reproducible from the hit,
  // independent of placement order. Quantize away solver noise.
  const seed = [...contact.point, ...contact.rotation, scale].reduce(
    (state, value) => Math.imul(state ^ Math.round(value * 1000), 16777619), count,
  )
  const axis = new Vector3(0, 1, 0).applyQuaternion(rotation)
  const flat = head === 'flat'
  const melonRandom = randomSequence(seed)

  function cut<T>(part: T, cell: FragmentGeometry, split: Split<T>): T[] {
    // Limit radial cracks to the neighbourhood of the tip. A wedge instead
    // drives a through-crack in the plane containing the edge and travel.
    if (head === 'point') {
      const offset = new Vector3().copy(cell.center).sub(point).applyQuaternion(inverse)
      const reach = radius * 1.6
      let extent = 0
      const v = cell.vertices
      for (let i = 0; i < v.length; i += 3) extent = Math.max(extent, Math.hypot(v[i], v[i + 1], v[i + 2]))
      if (Math.hypot(offset.x, offset.z) > reach + extent) return [part]
    }
    if (!perimeter) {
      let parts = [part]
      for (const { normal, distance } of planes) {
        parts = parts.flatMap(p => split(p, normal, distance) ?? [p])
      }
      return parts
    }
    // Clip only the remaining plug. Reject cells entirely outside a facet
    // before cutting, so the punch does not score the surrounding material.
    const vertex = new Vector3()
    for (const { normal, distance } of planes) {
      let inside = false
      for (let i = 0; i < cell.vertices.length; i += 3) {
        if (normal.dot(vertex.fromArray(cell.vertices, i).add(cell.center)) < distance) {
          inside = true
          break
        }
      }
      if (!inside) return [part]
    }
    const outside: T[] = []
    let plug = part
    for (const { normal, distance } of planes) {
      const halves = split(plug, normal, distance)
      if (!halves) continue
      plug = halves[0]
      outside.push(halves[1])
    }
    return [...outside, plug]
  }

  const solids = (cell: FragmentGeometry) => cut(cell, cell, splitSolid)
  // Repeated compression can shear a large piece across the loading axis.
  function secondary(cell: FragmentGeometry, depth: number): FragmentGeometry {
    if (!depth || cell.volume < 0.001) return cell
    const normal = axis.clone().addScaledVector(planes[depth % count].normal, 0.45).normalize()
    const children = splitSolid(cell, normal, normal.dot(cell.center))
    return children ? { ...cell, children: children.map(child => secondary(child, depth - 1)) } : cell
  }

  // The longest of a shard's widths in twelve directions across the plate.
  function longestSide({ vertices: v }: FragmentGeometry) {
    let length = 0
    let angle = 0
    for (let step = 0; step < 12; step++) {
      const cos = Math.cos(step * Math.PI / 12)
      const sin = Math.sin(step * Math.PI / 12)
      let min = Infinity
      let max = -Infinity
      for (let i = 0; i < v.length; i += 3) {
        const along = v[i] * cos + v[i + 2] * sin
        min = Math.min(min, along)
        max = Math.max(max, along)
      }
      if (max - min > length) [length, angle] = [max - min, step * Math.PI / 12]
    }
    return { length, angle }
  }

  // A plate snaps across its longest side, through its thickness, down to stubby bits.
  function snap(cell: FragmentGeometry): FragmentGeometry {
    if (cell.volume < 0.0016) return cell
    const { x, z } = cell.center
    const { length, angle } = longestSide(cell)
    const turned = angle + 0.5 * Math.sin(x * 37 + z * 53)
    const normal = new Vector3(Math.cos(turned), 0.15 * Math.sin(x * 61 - z * 29), Math.sin(turned)).normalize()
    const children = splitSolid(cell, normal, normal.dot(cell.center) + 0.1 * length * Math.sin(x * 43 + z * 71))
    return children ? { ...cell, children: children.map(snap) } : cell
  }

  // A narrow tool shatters the plate finely beside it and leaves larger shards further out.
  function shatter(cell: FragmentGeometry): FragmentGeometry[] {
    return cell.children && longestSide(cell).length > 0.4 + point.distanceTo(cell.center)
      ? cell.children.flatMap(shatter) : [cell]
  }

  // Once overloaded, a hollow section loses its web joints and shears
  // diagonally across the walls. Further splits require renewed load.
  function crushMasonry(cell: FragmentGeometry, depth: number): FragmentGeometry {
    // Fired clay breaks into larger chips than the concrete aggregate.
    if (!depth || cell.volume < (definition.id === 'brick' ? 0.0056 : 0.0025)) return cell
    const { x, y, z } = cell.center
    const angle = x * 17 + y * 31 + z * 23 + depth * 2.4
    const normal = new Vector3(Math.cos(angle), 0.8, Math.sin(angle)).applyQuaternion(rotation).normalize()
    // Later failures spall a corner off the loaded chunk instead of halving it again.
    const offset = cell.parts || cell.volume > 0.011 ? 0.12 : 0.29
    const distance = normal.dot(cell.center) + offset * Math.cbrt(cell.volume) * Math.sin(angle * 3)
    const fragments = cell.parts
      ? cell.parts.flatMap(part => splitSolid(part, normal, distance) ?? [part])
      : splitSolid(cell, normal, distance)
    if (!fragments || fragments.length < 2) return cell
    return { ...cell, children: fragments.map(part => crushMasonry(part, depth - 1)) }
  }

  // Start with material boundaries only. The flat platen distributes
  // compression across the footprint, while narrow heads cut whole solids.
  function generate(): readonly FragmentGeometry[] {
    switch (geometry) {
      case 'glass': case 'egg': case 'bulb': case 'mug': case 'lavalamp': {
        const density = (surface: Vector3) => {
          const local = surface.sub(point).applyQuaternion(inverse)
          const radial = Math.hypot(local.x, local.z)
          const distance = head === 'wedge' ? Math.abs(local.x)
            : head === 'cylinder' ? Math.abs(radial - radius) : head === 'point' ? local.length() : Math.abs(local.y)
          return 0.18 + 0.82 * Math.exp(-distance / radius)
        }
        const samples = { flat: 28, wedge: 10, point: 17, cylinder: 14 }[head]
        const walls = cutProfilePattern(size, geometry, seed, samples, density, cut)
        if (geometry === 'bulb') walls.push(bulbBase(size))
        if (geometry === 'lavalamp') walls.unshift(...lampPattern(contact.wax ?? []))
        if (geometry === 'mug') walls.push(...handlePieces(size, 2).flatMap(solids).map(cell => secondary(cell, 1)))
        return walls
      }
      case 'ice': {
        const chunks = createCuboidFracture(size, seed, head === 'cylinder' ? 12 : flat ? 14 : 8)
        return (flat ? chunks : chunks.flatMap(solids)).map(cell => secondary(cell, 2))
      }
      case 'soap': return soapPattern(contact.dents ?? [{ head, tip: contact.tip ?? contact.point, rotation: contact.rotation, scale }])
      case 'disco': return discoPattern
      case 'magnets': return ballGrid(size.width)
      case 'dolls': return dollPattern
      case 'crayons': return crayonPieces
      case 'geode': return geodeHalves
      case 'piggy': return bankCells
      case 'chip': return []
      case 'laptop': return laptopPattern
      case 'keyboard': return keyboardPattern(contact, scale)
      case 'toycar': return toyCarPattern(contact)
      case 'alarmclock': return alarmClockPattern
      case 'sphere': return melonPattern(size, rotation, flat ? melonRandom : undefined).flatMap(solids)
      case 'apple': return applePattern(size, flat ? seed : undefined).flatMap(solids)
      case 'crate': {
        const random = randomSequence(seed)
        return cratePattern(random, flat).flatMap(cell => cut(cell, cell, plankSplit(point)))
          .map(cell => weakenPlank(cell, random))
      }
      case 'cored-brick': {
        const cores = definition.id === 'concrete' ? concreteCores : undefined
        if (flat) return createCoredBrickFracture(size, seed, cores).flatMap(solids)
        const sections = brickSections(size, cores).flatMap((section, index) => {
          const [wall] = createCuboidFracture(section, seed, 1, index < 2 ? [] : ['front', 'back'])
          return solids({ ...wall, center: section.center })
        })
        return joinSections(sections, cell => {
          const outside = ({ normal, distance }: typeof planes[number]) => normal.dot(cell.center) > distance
          if (head === 'cylinder') return planes.findIndex(outside)
          return planes.reduce((mask, plane) => mask * 2 + Number(outside(plane)), 0)
        })
      }
      case 'cuboid': return createCuboidFracture(size, seed, flat ? 24 : 1).flatMap(solids)
    }
  }

  // Cut the tool footprint first so even pieces clipped by the plate can
  // tear again. Shear flesh off the rind, then crumble the exposed heart.
  function tearMelon(cell: FragmentGeometry, depth: number): FragmentGeometry {
    const skin = cell.exteriorIndexCount > 0
    if (!depth || cell.volume < (skin ? 0.018 : 0.006)) return cell
    const normal = new Vector3(melonRandom() - 0.5, melonRandom() - 0.5, melonRandom() - 0.5).normalize()
    if (skin && depth === 3) {
      // Thick shoulders shed flesh. Long side strips snap across their
      // span rather than peeling into thin parallel sheets.
      const pole = Math.abs(axis.dot(cell.center))
      if (pole > size.width * 0.2) normal.addScaledVector(cell.center, 6).normalize()
      else normal.addScaledVector(axis, 1.45).normalize()
    }
    const offset = (melonRandom() - 0.5) * 0.32 * Math.cbrt(cell.volume)
    const parts = splitSolid(cell, normal, normal.dot(cell.center) + offset)
    return parts ? { ...cell, children: parts.map(part => tearMelon(part, depth - 1)) } : cell
  }

  let pattern = generate()
  if (pattern.length === 1 && !pattern[0].parts) {
    // At a grazing hit the cutting plane may miss the bulk of the solid.
    // Propagate an oblique crack from the contact toward its centre.
    const cell = pattern[0]
    const normal = new Vector3().copy(cell.center).sub(point).cross(axis).normalize()
    if (!normal.lengthSq()) normal.copy(planes[0].normal)
    pattern = splitSolid(cell, normal, normal.dot(cell.center)) ?? pattern
  }
  if (geometry === 'cored-brick') {
    pattern = pattern.map(cell => crushMasonry(cell, definition.id === 'brick' ? 3 : 4))
  } else if (geometry === 'apple') {
    pattern = pattern.map(cell => ({ ...secondary(cell, 2), sliced: head === 'wedge' }))
  } else if (geometry === 'sphere') {
    pattern = pattern.map(cell => tearMelon(cell, 3))
  } else if (geometry === 'cuboid') {
    pattern = pattern.map(snap)
    if (!flat) pattern = pattern.flatMap(shatter)
  }
  return scaledWorkpiece({ ...base, fracturePattern: pattern }, scale)
}
