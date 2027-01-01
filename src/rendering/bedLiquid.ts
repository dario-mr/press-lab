import {
  DataTexture, DataUtils, HalfFloatType, InstancedMesh, LinearFilter, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, RedFormat, SphereGeometry,
  type CustomBlending,
} from 'three'
import { liquidCell, liquidCells, shore, type BedLiquid } from '../simulation/bedLiquid'
import type { BroomSweep } from './broomSweep'
import { shadeBetweenPlates } from './plateShade'

let blurred = new Float32Array(0), smooth = new Float32Array(0)

/** Along the rows (a step of 1 square) or the columns. */
function blur(from: Float32Array, to: Float32Array, step: number, length: number, count: number) {
  for (let i = 0; i < count; i++) {
    const place = step === 1 ? i % length : Math.floor(i / step)
    to[i] = (2 * from[i] + (place > 0 ? from[i - step] : 0) + (place < length - 1 ? from[i + step] : 0)) / 4
  }
}

const liquidShader = /* glsl */ `
  uniform sampler2D liquidMap;
  uniform float sweepEdge;
  uniform vec2 sweepDirection;
  varying vec2 onBed;

  // A cubic B-spline from four linear samples, so the squares never show.
  float liquidDepth(vec2 at) {
    vec2 size = vec2(textureSize(liquidMap, 0));
    vec2 cell = (at / ${liquidCell.toFixed(8)} + size * 0.5) - 0.5;
    vec2 f = fract(cell), g = 1.0 - f;
    cell -= f;
    vec2 w0 = g * g * g / 6.0, w3 = f * f * f / 6.0;
    vec2 w1 = 2.0 / 3.0 - f * f * (2.0 - f) / 2.0;
    vec2 near = w0 + w1, far = 1.0 - near;
    vec2 a = (cell - 0.5 + w1 / near) / size, b = (cell + 1.5 + w3 / far) / size;
    return near.y * (near.x * texture2D(liquidMap, a).r + far.x * texture2D(liquidMap, vec2(b.x, a.y)).r)
      + far.y * (near.x * texture2D(liquidMap, vec2(a.x, b.y)).r + far.x * texture2D(liquidMap, b).r);
  }
`

/** A pool of liquid as one sheet. The shader finds its outline and its rounded edge from the depths. */
export class LiquidDisplay {
  private readonly map: DataTexture
  readonly mesh: Mesh<PlaneGeometry, MeshStandardMaterial>
  private source?: BedLiquid
  private drawn = -1

  constructor(sweep: BroomSweep, blending: { blending: typeof CustomBlending }, private readonly width = liquidCells, private readonly height = liquidCells) {
    this.map = new DataTexture(new Uint16Array(width * height), width, height, RedFormat, HalfFloatType)
    this.map.minFilter = this.map.magFilter = LinearFilter
    const material = new MeshStandardMaterial({ color: '#280c78', roughness: 0.08, ...blending, depthWrite: false })
    material.polygonOffset = true
    material.polygonOffsetFactor = material.polygonOffsetUnits = -1
    material.onBeforeCompile = shader => {
      shader.uniforms.liquidMap = { value: this.map }
      shader.uniforms.sweepEdge = sweep.edge
      shader.uniforms.sweepDirection = { value: sweep.direction }
      shader.vertexShader = 'varying vec2 onBed;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        onBed = position.xz;
      `)
      shader.fragmentShader = liquidShader + shader.fragmentShader.replace('#include <color_fragment>', `
        float depth = liquidDepth(onBed);
        float rim = depth - ${shore};
        float cover = clamp(rim / max(fwidth(rim), 1e-6) + 0.5, 0.0, 1.0);
        // The broom takes everything behind its bristles.
        if (cover <= 0.0 || (sweepEdge > -2.0 && dot(onBed, sweepDirection) < sweepEdge)) discard;
        diffuseColor.a = cover * mix(0.5, 0.88, smoothstep(${shore}, 0.011, depth));
      `).replace('#include <normal_fragment_begin>', `
        vec2 ahead = vec2(${liquidCell.toFixed(8)}, 0.0);
        vec2 slope = vec2(liquidDepth(onBed + ahead.xy) - liquidDepth(onBed - ahead.xy), liquidDepth(onBed + ahead.yx) - liquidDepth(onBed - ahead.yx)) / (2.0 * ahead.x);
        vec3 normal = normalize((viewMatrix * vec4(-slope.x, 1.0, -slope.y, 0.0)).xyz);
        vec3 nonPerturbedNormal = normal;
      `)
    }
    this.mesh = new Mesh(new PlaneGeometry(width * liquidCell, height * liquidCell).rotateX(-Math.PI / 2).translate(0, 0.0015, 0), shadeBetweenPlates(material))
    this.mesh.renderOrder = 2
    this.mesh.receiveShadow = true
    this.mesh.visible = false
  }

  update(liquid?: BedLiquid, y = 0) {
    if (liquid === this.source && liquid?.revision === this.drawn) return
    this.source = liquid
    this.drawn = liquid?.revision ?? -1
    this.mesh.visible = !!liquid
    if (!liquid) return
    const { width, height, depths } = liquid, count = depths.length
    this.mesh.position.set((liquid.x + width / 2) * liquidCell, y, (liquid.z + height / 2) * liquidCell)
    if (blurred.length < count) {
      blurred = new Float32Array(count)
      smooth = new Float32Array(count)
    }
    blur(depths, blurred, 1, width, count)
    blur(blurred, smooth, width, height, count)
    const texels = this.map.image.data as Uint16Array
    for (let i = 0; i < count; i++) texels[i] = smooth[i] ? DataUtils.toHalfFloat(smooth[i]) : 0
    this.map.needsUpdate = true
  }

  /** Dabs of the liquid for the vacuum to take, and for the broom to flick up. */
  dabs() {
    const { width, height } = this
    const spots: number[] = []
    const depths = this.source?.depths
    if (depths) for (let z = 1; z < height; z += 3) for (let x = 1; x < width; x += 3) if (depths[z * width + x] > shore) spots.push(z * width + x)
    const mesh = new InstancedMesh(new SphereGeometry(1, 10, 6), new MeshStandardMaterial({ roughness: 0.08 }), Math.max(1, spots.length))
    mesh.count = spots.length
    const matrix = new Matrix4()
    const { x, y, z } = this.mesh.position
    spots.forEach((spot, i) => {
      const uneven = Math.sin(spot * 12.9898), size = (2.6 + uneven) * liquidCell
      matrix.makeScale(size, 0.004, size)
        .setPosition(x + (spot % width + 0.5 - width / 2) * liquidCell, y + 0.001, z + (Math.floor(spot / width) + 0.5 - height / 2) * liquidCell)
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, this.mesh.material.color)
    })
    return mesh
  }

  dispose() {
    this.map.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
