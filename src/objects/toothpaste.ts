import { Vector3 } from 'three'

// Centimetres in the Blender generator, enlarged to fill the press bed.
const unit = 0.09
export const tubeSize = Object.freeze({ width: 16.66 * unit, height: 3.5 * unit, depth: 5.5 * unit })
/** The ring where the sleeve ends. Two more steer the spout. */
export const shoulder = 10
export const lip = shoulder + 2
const fullSegments = 12
const compactSegments = 8

/** Where a tube's skin lies on a ring, from the crimp to the lip, at an angle measured from the underside. */
type TubeShape = (ring: number, angle: number) => readonly [x: number, y: number, z: number]

export type SqueezableTube = ReturnType<typeof squeezableTube>

/**
 * A squeezable tube of any shape. The compact mesh keeps the same folds along the sleeve and both rings of the spout.
 * `spout` is the rigid end of the model, with the root of its thread, as a share of the length.
 */
export function squeezableTube(spout: number, shape: TubeShape) {
  const surface = () => buildTube(fullSegments, shape)
  const compact = { vertexCount: (lip + 1) * compactSegments, geometry: () => buildTube(compactSegments, shape) }
  const full = filling(surface().vertices)
  const compactFull = filling(compact.geometry().vertices)
  return {
    surface, compact, spout,
    /** The share of the filling that has been pushed out. */
    expelled(points: Float32Array, scale: number) {
      const capacity = tubeSegments(points) === compactSegments ? compactFull : full
      return Math.max(0, 0.96 - filling(points) / (capacity * scale ** 2))
    },
  }
}

export function tubeSegments(points: ArrayLike<number>) {
  return points.length / (3 * (lip + 1))
}

/** The middle of the opening, and the direction it points in. */
export function tubeMouth(points: ArrayLike<number>) {
  const segments = tubeSegments(points)
  const at = new Vector3(), way = new Vector3(), point = new Vector3()
  for (let j = 0; j < segments; j++) {
    at.add(point.fromArray(points, 3 * (lip * segments + j)))
    way.sub(point.fromArray(points, 3 * ((lip - 1) * segments + j)))
  }
  way.add(at).normalize()
  return { at: at.divideScalar(segments), way }
}

/** Half the width of a sleeve this half as thick, keeping the perimeter of its round section. */
export function sleeveHalfWidth(halfHeight: number, radius: number) {
  let w = halfHeight
  for (let j = 0; j < 5; j++) {
    w += (2 * radius - 3 * (w + halfHeight) + Math.sqrt((3 * w + halfHeight) * (w + 3 * halfHeight))) * 0.76
  }
  return w
}

export const toothpasteTube = squeezableTube(1.23 / 16.66, (i, angle) => {
  const x = i <= shoulder ? i * 15 / shoulder : i === lip ? 16.66 : 15.55
  const t = Math.max(0, Math.min(1, (x - 0.7) / 10))
  const h = i > shoulder ? 0.64 : 0.14 + 1.61 * t * t * (3 - 2 * t)
  // Keep the perimeter of the laminate as the circular section tapers to the seal.
  const w = i < shoulder ? sleeveHalfWidth(h, 1.75) : h
  const y = (i <= shoulder ? 1.75 - 0.88 * (1.75 - h) : 1.75) - h * Math.cos(angle)
  return [(x - 8.33) * unit, y * unit, w * Math.sin(angle) * unit]
})

function buildTube(segments: number, shape: TubeShape) {
  const vertices: number[] = [], faces: number[] = [], braces: number[] = []
  for (let i = 0; i <= lip; i++) {
    for (let j = 0; j < segments; j++) {
      const angle = j * 2 * Math.PI / segments
      vertices.push(...shape(i, angle))
      const a = i * segments + j, b = i * segments + (j + 1) % segments
      if (i < lip) faces.push(a, a + segments, b, b, a + segments, b + segments)
      // The filling supports the sleeve until the cross ties yield under the head.
      if (i < shoulder && j < segments / 2 && j % 2 === 0) braces.push(a, a + segments / 2)
      // Tie opposite sides of the screw fitting and triangulate across its bore.
      if (i >= shoulder && j < segments / 2) {
        braces.push(a, a + segments / 2)
        if (i < lip) braces.push(a, a + segments * 1.5, a + segments / 2, a + segments)
      }
    }
  }
  return { vertices, faces, braces }
}

// Sum the areas of the cross sections in their own planes. Translation, rolling
// and bending the tube alone should not pump paste. Ignore small settling strains.
function filling(points: ArrayLike<number>) {
  const a = new Vector3(), b = new Vector3(), cross = new Vector3(), area = new Vector3()
  const segments = tubeSegments(points)
  let total = 0
  for (let i = 1; i < shoulder; i++) {
    area.setScalar(0)
    for (let j = 0; j < segments; j++) {
      a.fromArray(points, 3 * (i * segments + j))
      b.fromArray(points, 3 * (i * segments + (j + 1) % segments))
      area.add(cross.crossVectors(a, b))
    }
    total += area.length()
  }
  return total
}
