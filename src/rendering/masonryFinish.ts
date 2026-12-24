import type { MeshStandardMaterial } from 'three'
import type { MasonryMaps } from './workpieceAssets'

interface Finish {
  readonly maps: MasonryMaps
  /** Tells shaders with different code apart. */
  readonly key: string
  readonly scale: number
  readonly declare: string
  /** GLSL function in declare giving the depth below the unbroken surface. */
  readonly depth: string
  /**
   * Sets diffuseColor, the outer normal `facing`, the slope of its texture `outer` and of the break's `inner`,
   * and `fresh`, the share of break. Starts from meshNormal and vMasonry, both in the unbroken object's frame.
   */
  readonly shade: string
  /** GLSL roughness, if it varies. May use variables from shade. */
  readonly roughness?: string
}

const varyings = /* glsl */ `
  varying vec3 vMasonry;
  varying vec3 vMasonryNormal;
  varying mat3 vMasonryToView;
`

/** Projects tiling maps onto brick or concrete in its rest frame, so the surface carries over when it breaks. */
export function applyMasonry(material: MeshStandardMaterial, { maps, key, scale, declare, depth, shade, roughness }: Finish) {
  material.customProgramCacheKey = () => key
  material.onBeforeCompile = shader => {
    for (const [name, value] of Object.entries(maps)) shader.uniforms[name] = { value }
    shader.uniforms.masonryScale = { value: scale }
    shader.vertexShader = varyings + /* glsl */ `
      attribute vec3 restPosition;
      uniform float masonryScale;
    ` + shader.vertexShader.replace('#include <begin_vertex>', /* glsl */ `
      #include <begin_vertex>
      vMasonry = restPosition / masonryScale;
      vMasonryNormal = normal;
      vMasonryToView = normalMatrix;
      #ifdef USE_BATCHING
        vMasonryToView *= mat3(batchingMatrix);
      #endif
    `)
    shader.fragmentShader = varyings + /* glsl */ `
      uniform sampler2D skinColor;
      uniform sampler2D skinNormal;
      uniform sampler2D breakColor;
      uniform sampler2D breakNormal;
      struct Masonry { vec3 color; vec3 slope; float pores; };
      // Opposite faces and hollows show different parts of a tile, so the
      // texture filter needs gradients from before that jump.
      Masonry sampleMasonry(sampler2D colors, sampler2D normals, vec3 q, vec3 jump, vec3 n, float tile, float sharpness) {
        vec3 w = pow(abs(n), vec3(sharpness));
        w /= w.x + w.y + w.z;
        vec3 side = sign(n), dx = dFdx(q) * tile, dy = dFdy(q) * tile;
        q += jump;
        vec2 x = q.zy * tile + vec2(0.31, 0.17) + 0.23 * side.x;
        vec2 y = q.xz * tile + vec2(0.62, 0.55) + 0.29 * side.y;
        vec2 z = q.xy * tile + vec2(0.08, 0.71) + 0.21 * side.z;
        vec3 a = textureGrad(normals, x, dx.zy, dy.zy).rgb, b = textureGrad(normals, y, dx.xz, dy.xz).rgb, c = textureGrad(normals, z, dx.xy, dy.xy).rgb;
        return Masonry(
          textureGrad(colors, x, dx.zy, dy.zy).rgb * w.x + textureGrad(colors, y, dx.xz, dy.xz).rgb * w.y + textureGrad(colors, z, dx.xy, dy.xy).rgb * w.z,
          vec3(0.0, a.yx * 2.0 - 1.0) * w.x + vec3(b.x * 2.0 - 1.0, 0.0, b.y * 2.0 - 1.0) * w.y
            + vec3(c.xy * 2.0 - 1.0, 0.0) * w.z,
          2.0 * (a.b * w.x + b.b * w.y + c.b * w.z));
      }
      float eased(float a, float b, float k) {
        float h = clamp(0.5 + 0.5 * (a - b) / k, 0.0, 1.0);
        return mix(b, a, h) + k * h * (1.0 - h);
      }
      ${declare}
      // The original surface's own normal keeps its edge against a fresh break crisp.
      vec3 skinDirection(vec3 q) {
        vec2 e = vec2(0.002, 0.0);
        return -normalize(vec3(
          ${depth}(q + e.xyy) - ${depth}(q - e.xyy),
          ${depth}(q + e.yxy) - ${depth}(q - e.yxy),
          ${depth}(q + e.yyx) - ${depth}(q - e.yyx)) + 1e-6);
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', /* glsl */ `
      vec3 meshNormal = normalize(vMasonryNormal);
      ${shade}
    `).replace('#include <roughnessmap_fragment>', /* glsl */ `
      #include <roughnessmap_fragment>
      ${roughness ? `roughnessFactor = ${roughness};` : ''}
    `).replace('#include <normal_fragment_maps>', /* glsl */ `
      vec3 masonryNormal = normalize(mix(facing, meshNormal, fresh));
      vec3 slope = mix(outer, inner, fresh);
      normal = normalize(vMasonryToView * (masonryNormal - slope + masonryNormal * dot(slope, masonryNormal)));
    `)
  }
}
