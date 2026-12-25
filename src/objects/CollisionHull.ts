import { ConvexPolyhedron, Cuboid } from '@dimforge/rapier3d-compat'

/**
 * Rapier's raw convexHull can return undefined even for a solid shard with
 * positive volume. Handle that here, before either a collider or a compound
 * consumes the raw shape. The normal path still builds the hull just once.
 */
export class CollisionHull extends ConvexPolyhedron {
  constructor(vertices: Float32Array) {
    super(vertices)
  }

  override intoRaw() {
    const hull = super.intoRaw()
    if (hull) return hull

    // Nearly coincident points can make the hull builder sensitive to input
    // order. Reverse whole xyz triples without changing the model or its scale.
    const points = this.vertices
    const reversed = new Float32Array(points.length)
    for (let i = 0; i < points.length; i += 3) {
      const j = points.length - i - 3
      reversed[j] = points[i]
      reversed[j + 1] = points[i + 1]
      reversed[j + 2] = points[i + 2]
    }
    const retry = new ConvexPolyhedron(reversed).intoRaw()
    if (retry) return retry

    // A collapsed sliver still needs a solid collider. Keep its assigned
    // mass and local origin, with a small minimum thickness on each axis.
    const extent = [0.0001, 0.0001, 0.0001]
    for (let i = 0; i < points.length; i++) {
      extent[i % 3] = Math.max(extent[i % 3], Math.abs(points[i]))
    }
    return new Cuboid(extent[0], extent[1], extent[2]).intoRaw()
  }
}
