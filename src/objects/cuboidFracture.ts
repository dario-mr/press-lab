import { Vector3 } from 'three'
import type { ClockPart } from './clockModel'
import type { CrayonPart } from './crayons'
import type { Plank } from './crate'
import type { KeyboardPart } from './keyboard'
import type { LampPart } from './lavaLamp'
import type { Dent, Squash } from './soap'
import type { CarPart } from './toyCar'

export interface FragmentGeometry {
  /** Inherit the parent's motion instead of the material's radial burst. Extra velocity is in the parent frame. */
  readonly release?: 'inherit' | {
    readonly velocity: Vector3
    readonly spin: Vector3
    readonly spinSpace: 'local' | 'world'
  }
  /** Scale about the fragment centre, used by both placement and physics. */
  readonly clearance?: number
  readonly damping?: { readonly linear?: number; readonly angular?: number }
  /** Relative height of an intact nested doll, independent of placement scale. */
  readonly dollScale?: number
  readonly magnet?: { radius: number; layer: number }
  readonly bulbBase?: 'stem' | 'bare' | 'folded'
  readonly footScale?: number
  /** The dents of the bar it broke from, and how it was pressed flat since, step by step. */
  readonly soap?: { readonly dents: readonly Dent[]; readonly squash: readonly Squash[] }
  readonly disco?: 'eye' | 'shell' | 'plastic' | 'mirror'
  readonly crayon?: CrayonPart
  readonly coin?: boolean
  readonly plank?: Plank
  /** Its faces so far come from a blade, so they are flat instead of torn. */
  readonly sliced?: boolean
  readonly keyboard?: KeyboardPart
  readonly toyCar?: CarPart
  readonly lamp?: LampPart
  readonly clock?: ClockPart
  readonly laptop?: 'deck' | 'screen' | 'case' | 'key' | 'part'
  readonly center: Readonly<{ x: number; y: number; z: number }>
  readonly parts?: readonly FragmentGeometry[]
  readonly children?: readonly FragmentGeometry[]
  readonly volume: number
  readonly vertices: readonly number[]
  readonly indices: readonly number[]
  readonly exteriorIndexCount: number
  /** Start of the newest cap in indices, after inherited fracture faces. */
  readonly freshCutIndex?: number
}

interface Plane {
  normal: Vector3
  distance: number
  interior?: boolean
}

// Leave a small clearance when adjoining cells become independent collision shapes.
export const fragmentHullScale = 0.94
const epsilon = 1e-8

// Each Voronoi cell is the intersection of the box and the bisectors facing its seed.
function cellVertices(planes: Plane[]) {
  const vertices: Vector3[] = []
  for (let i = 0; i < planes.length - 2; i++) {
    for (let j = i + 1; j < planes.length - 1; j++) {
      for (let k = j + 1; k < planes.length; k++) {
        const [a, b, c] = [planes[i], planes[j], planes[k]]
        const cross = new Vector3().crossVectors(b.normal, c.normal)
        const determinant = a.normal.dot(cross)
        if (Math.abs(determinant) < epsilon) continue
        const point = cross.multiplyScalar(a.distance)
          .addScaledVector(new Vector3().crossVectors(c.normal, a.normal), b.distance)
          .addScaledVector(new Vector3().crossVectors(a.normal, b.normal), c.distance)
          .divideScalar(determinant)
        if (planes.some(({ normal, distance }) => normal.dot(point) > distance + epsilon)) continue
        if (!vertices.some((vertex) => vertex.distanceToSquared(point) < epsilon ** 2)) vertices.push(point)
      }
    }
  }
  return vertices
}

function cellGeometry(planes: Plane[], seed: Vector3): FragmentGeometry {
  const vertices = cellVertices(planes)
  const exterior: number[] = []
  const interior: number[] = []
  const centroid = new Vector3()
  let volume = 0
  for (const plane of planes) {
    const face = vertices.map((point, index) => ({ point, index }))
      .filter(({ point }) => Math.abs(plane.normal.dot(point) - plane.distance) < epsilon)
    if (face.length < 3) continue

    const center = face.reduce((sum, { point }) => sum.add(point), new Vector3()).divideScalar(face.length)
    const u = face[0].point.clone().sub(center).normalize()
    const v = new Vector3().crossVectors(plane.normal, u)
    face.sort((a, b) => {
      const first = a.point.clone().sub(center)
      const second = b.point.clone().sub(center)
      return Math.atan2(first.dot(v), first.dot(u)) - Math.atan2(second.dot(v), second.dot(u))
    })

    const triangles = plane.interior ? interior : exterior
    const a = face[0].point.clone().sub(seed)
    for (let i = 1; i < face.length - 1; i++) {
      const b = face[i].point.clone().sub(seed)
      const c = face[i + 1].point.clone().sub(seed)
      const tetraVolume = a.dot(new Vector3().crossVectors(b, c)) / 6
      volume += tetraVolume
      centroid.addScaledVector(a.clone().add(b).add(c), tetraVolume / 4)
      triangles.push(face[0].index, face[i].index, face[i + 1].index)
    }
  }
  if (volume <= epsilon) throw new Error('Fracture produced a degenerate cell')
  centroid.divideScalar(volume).add(seed)
  return Object.freeze({
    center: Object.freeze({ x: centroid.x, y: centroid.y, z: centroid.z }),
    volume,
    vertices: Object.freeze(vertices.flatMap((vertex) => vertex.sub(centroid).toArray())),
    indices: Object.freeze([...exterior, ...interior]),
    exteriorIndexCount: exterior.length,
  })
}

export function createCuboidFracture(
  { width, height, depth }: { width: number; height: number; depth: number },
  seed: number,
  fragmentCount: number,
  interiorFaces: readonly ('top' | 'bottom' | 'front' | 'back')[] = [],
  splitLarge = false,
): readonly FragmentGeometry[] {
  let state = seed >>> 0
  function sample() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32 - 0.5
  }

  const seeds: Vector3[] = []
  const separationSquared = (Math.min(width, height, depth) * 0.35) ** 2 * 12 / fragmentCount
  for (let attempt = 0; seeds.length < fragmentCount && attempt < fragmentCount * 44; attempt++) {
    const point = new Vector3(width * sample(), height * sample(), depth * sample())
    if (seeds.every((other) => point.distanceToSquared(other) > separationSquared)) seeds.push(point)
  }
  if (seeds.length < fragmentCount) throw new Error('Could not distribute fracture seeds')

  const bounds: Plane[] = [
    { normal: new Vector3(1, 0, 0), distance: width / 2 },
    { normal: new Vector3(-1, 0, 0), distance: width / 2 },
    { normal: new Vector3(0, 1, 0), distance: height / 2, interior: interiorFaces.includes('top') },
    { normal: new Vector3(0, -1, 0), distance: height / 2, interior: interiorFaces.includes('bottom') },
    { normal: new Vector3(0, 0, 1), distance: depth / 2, interior: interiorFaces.includes('front') },
    { normal: new Vector3(0, 0, -1), distance: depth / 2, interior: interiorFaces.includes('back') },
  ]

  return Object.freeze(seeds.map((point) => {
    const planes = [...bounds]
    for (const other of seeds) {
      if (other === point) continue
      const normal = other.clone().sub(point).normalize()
      planes.push({ normal, distance: normal.dot(point.clone().lerp(other, 0.5)), interior: true })
    }
    const cell = cellGeometry(planes, point)
    if (!splitLarge || cell.volume < width * height * depth * 1.2 / fragmentCount) return cell
    // An inclined plane across the larger shards lets them shear under
    // renewed compression. Both children stay in the original model frame.
    const normal = new Vector3(sample(), 0.6, sample()).normalize()
    const children = [1, -1].map(sign => {
      const cut = normal.clone().multiplyScalar(sign)
      return cellGeometry([...planes, { normal: cut, distance: cut.dot(cell.center), interior: true }],
        new Vector3().copy(cell.center))
    })
    return { ...cell, children }
  }))
}

export function scaleFragment(cell: FragmentGeometry, factor: number): FragmentGeometry {
  const { center, volume, vertices, children } = cell
  return {
    ...cell,
    center: { x: center.x * factor, y: center.y * factor, z: center.z * factor },
    volume: volume * factor ** 3,
    footScale: cell.footScale && cell.footScale * factor,
    magnet: cell.magnet && { ...cell.magnet, radius: cell.magnet.radius * factor },
    vertices: vertices.map(coordinate => coordinate * factor),
    parts: cell.parts?.map(part => scaleFragment(part, factor)),
    children: children?.map(child => scaleFragment(child, factor)),
  }
}

export function flatten(cell: FragmentGeometry): FragmentGeometry[] {
  return [cell, ...cell.children?.flatMap(flatten) ?? []]
}
