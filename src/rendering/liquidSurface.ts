import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, type MeshStandardMaterial } from 'three'
import type { LampPour } from '../objects/lampPour'

// Draws the particles of a pour as one smooth skin. Each spreads over a coarse grid, and the skin lies where they add up
// to `surface`. Every grid cell that it crosses gets one corner of the mesh, at the middle of the crossings.

const cell = 0.8
/** How far a particle spreads, to the sides and up. One that lies on the bed is flatter. */
const blur = 1.9
const flatWide = 2.5, flatTall = 1
/** How far a particle sinks into the bed as the puddle takes it in. The bed hides that, so the film only gets thinner. */
const sinks = 1.3
const surface = 0.6

let density = new Float32Array(150_000), corner = new Int32Array(150_000)
/** The two ends of each edge of a cell, by the offset of the corner in x, y and z as bits 1, 2 and 4. */
const edges = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7]

/** Thick liquid is a deep violet. Its thin edges, and the film on the bed, let the steel show through. */
const clear: MeshStandardMaterial['onBeforeCompile'] = shader => {
  shader.vertexShader = 'varying float above;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
    #include <begin_vertex>
    above = position.y;
  `)
  shader.fragmentShader = 'varying float above;\n' + shader.fragmentShader.replace('#include <normal_fragment_maps>', `
    #include <normal_fragment_maps>
    float facing = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
    diffuseColor.a *= mix(0.45, 1.0, smoothstep(0.0, 0.8, facing)) * mix(0.45, 1.0, smoothstep(0.02, 0.08, above));
  `)
}

export class LiquidSurface {
  readonly mesh: Mesh
  private corners = 0
  private faces = 0

  constructor(private readonly material: MeshStandardMaterial) {
    material.onBeforeCompile = clear
    this.mesh = new Mesh(new BufferGeometry(), material)
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    // Enough for two lamps. Growing takes too long to do it in the frame where one bursts.
    this.grow(14000)
  }

  update(pours: readonly LampPour[]) {
    this.mesh.visible = pours.some(pour => pour.count > 0)
    if (!this.mesh.visible) return
    this.corners = this.faces = 0
    for (const pour of pours) if (pour.count) this.cover(pour)
    const { geometry } = this.mesh
    geometry.setDrawRange(0, this.faces)
    const { position, normal } = geometry.attributes
    for (const [buffer, used] of [[position, 3 * this.corners], [normal, 3 * this.corners], [geometry.index!, this.faces]] as const) {
      // Upload only what this frame draws.
      ;(buffer as BufferAttribute).clearUpdateRanges()
      ;(buffer as BufferAttribute).addUpdateRange(0, used)
      buffer.needsUpdate = true
    }
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.material.dispose()
  }

  /** Makes room for more corners. The renderer needs a new geometry when a buffer changes its length. */
  private grow(size: number) {
    const old = this.mesh.geometry
    const geometry = new BufferGeometry()
    for (const name of ['position', 'normal']) {
      const array = new Float32Array(3 * size)
      if (old.attributes[name]) array.set(old.attributes[name].array)
      geometry.setAttribute(name, new BufferAttribute(array, 3).setUsage(DynamicDrawUsage))
    }
    const index = new Uint32Array(9 * size)
    if (old.index) index.set(old.index.array)
    geometry.setIndex(new BufferAttribute(index, 1).setUsage(DynamicDrawUsage))
    old.dispose()
    this.mesh.geometry = geometry
  }

  private cover({ positions: p, left, count, unit, x: atX, y: atY, z: atZ }: LampPour) {
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < 3 * count; i++) {
      low[i % 3] = Math.min(low[i % 3], p[i])
      high[i % 3] = Math.max(high[i % 3], p[i])
    }
    // On a fixed lattice, or the skin would shimmer as the box grows.
    const from = low.map(value => Math.floor((value - flatWide) / cell) - 2)
    const [nx, ny, nz] = high.map((value, axis) => Math.ceil((value + flatWide) / cell) + 3 - from[axis])
    const size = nx * ny * nz
    if (density.length < size) {
      density = new Float32Array(size)
      corner = new Int32Array(size)
    } else density.fill(0, 0, size)

    for (let i = 0; i < count; i++) {
      const flat = Math.min(1, Math.max(0, 2 - p[3 * i + 1]))
      const wide = (blur + (flatWide - blur) * flat) / cell, tall = (blur + (flatTall - blur) * flat) / cell
      const x = p[3 * i] / cell - from[0], y = (p[3 * i + 1] - sinks * (1 - left[i])) / cell - from[1], z = p[3 * i + 2] / cell - from[2]
      for (let k = Math.ceil(z - wide); k <= z + wide; k++) {
        const c = 1 - ((k - z) / wide) ** 2
        for (let j = Math.ceil(y - tall); j <= y + tall; j++) {
          const b = c - ((j - y) / tall) ** 2
          if (b <= 0) continue
          const row = nx * (j + ny * k)
          for (let h = Math.ceil(x - wide); h <= x + wide; h++) {
            const near = b - ((h - x) / wide) ** 2
            if (near > 0) density[row + h] += near * near * near
          }
        }
      }
    }

    const layer = nx * ny
    const steps = [0, 1, nx, nx + 1, layer, layer + 1, layer + nx, layer + nx + 1]
    const around = [[nx, layer], [layer, 1], [1, nx]]
    const at = new Float32Array(8)
    let { position, normal } = this.mesh.geometry.attributes
    let index = this.mesh.geometry.index!.array
    for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) {
      let here = nx * (j + ny * k)
      // The corners of one cell on the side it shares with the next, as bits 1, 3, 5 and 7.
      let side = 0
      for (let i = 0; i < nx - 1; i++, here++) {
        let mask = side >> 1
        side = 0
        if (density[here + 1] > surface) side |= 2
        if (density[here + nx + 1] > surface) side |= 8
        if (density[here + layer + 1] > surface) side |= 32
        if (density[here + layer + nx + 1] > surface) side |= 128
        mask |= side
        if (mask === 0 || mask === 255) continue
        if (3 * (this.corners + 1) > position.array.length || this.faces + 18 > index.length) {
          this.grow(position.array.length / 3 * 2)
          ;({ position, normal } = this.mesh.geometry.attributes)
          index = this.mesh.geometry.index!.array
        }
        for (let c = 0; c < 8; c++) at[c] = density[here + steps[c]]
        let x = 0, y = 0, z = 0, crossings = 0
        for (let e = 0; e < 24; e += 2) {
          const a = edges[e], b = edges[e + 1]
          if ((mask >> a & 1) === (mask >> b & 1)) continue
          const t = (surface - at[a]) / (at[b] - at[a])
          x += (a & 1) + t * ((b & 1) - (a & 1))
          y += (a >> 1 & 1) + t * ((b >> 1 & 1) - (a >> 1 & 1))
          z += (a >> 2) + t * ((b >> 2) - (a >> 2))
          crossings++
        }
        x /= crossings
        y /= crossings
        z /= crossings
        // The slope across two cells at each corner, or the grid would show in the shine.
        let nxAt = 0, nyAt = 0, nzAt = 0
        for (let c = 0; c < 8; c++) {
          const share = (c & 1 ? x : 1 - x) * (c & 2 ? y : 1 - y) * (c & 4 ? z : 1 - z), to = here + steps[c]
          nxAt += share * (density[to - 1] - density[to + 1])
          nyAt += share * (density[to - nx] - density[to + nx])
          nzAt += share * (density[to - layer] - density[to + layer])
        }
        const long = Math.hypot(nxAt, nyAt, nzAt) || 1
        const vertex = corner[here] = this.corners++
        position.setXYZ(vertex, atX + (from[0] + i + x) * cell * unit, atY + (from[1] + j + y) * cell * unit, atZ + (from[2] + k + z) * cell * unit)
        normal.setXYZ(vertex, nxAt / long, nyAt / long, nzAt / long)
        // Two faces for each edge from the first corner that the skin crosses, between the four cells around that edge.
        const inside = mask & 1
        for (let axis = 0; axis < 3; axis++) {
          if (inside === (mask >> (1 << axis) & 1)) continue
          // The face turns the other way when the liquid lies beyond the edge.
          const u = around[axis][inside ? 0 : 1], w = around[axis][inside ? 1 : 0]
          const [a, b, c, d] = [vertex, corner[here - u], corner[here - u - w], corner[here - w]]
          for (const value of [a, b, c, a, c, d]) index[this.faces++] = value
        }
      }
    }
  }
}
