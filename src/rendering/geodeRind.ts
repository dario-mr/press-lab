import type { MeshStandardMaterial } from 'three'
import { rockColor, rockNormal } from './workpieceAssets'

// Project the same scanned surface across all sectors before they separate.
// Only the lighting frame follows the moving fragment, including in BatchedMesh.
export function applyGeodeRind(material: MeshStandardMaterial, scale: number) {
  material.vertexColors = false
  material.customProgramCacheKey = () => 'geodeRind'
  material.onBeforeCompile = shader => {
    shader.uniforms.rindColor = { value: rockColor }
    shader.uniforms.rindNormal = { value: rockNormal }
    shader.uniforms.rindScale = { value: scale }
    const varyings = /* glsl */ `
      varying vec3 vStone;
      varying vec3 vStoneNormal;
      varying mat3 vStoneToView;
    `
    shader.vertexShader = varyings + /* glsl */ `
      attribute vec3 restPosition;
      uniform float rindScale;
    ` + shader.vertexShader.replace('#include <begin_vertex>', /* glsl */ `
      #include <begin_vertex>
      vStone = restPosition / rindScale;
      vStoneNormal = normal;
      vStoneToView = normalMatrix;
      #ifdef USE_BATCHING
        vStoneToView *= mat3(batchingMatrix);
      #endif
    `)
    shader.fragmentShader = varyings + /* glsl */ `
      uniform sampler2D rindColor;
      uniform sampler2D rindNormal;
      vec2 slopes(vec2 uv) {
        return texture2D(rindNormal, uv).rg * 2.0 - 1.0;
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', /* glsl */ `
      vec3 p = 0.5 + vStone * 0.98;
      vec3 n = normalize(vStoneNormal);
      vec3 w = pow(abs(n + normalize(vStone) * 0.65), vec3(6.0));
      w /= w.x + w.y + w.z;
      vec3 stone = texture2D(rindColor, 1.0 - p.zy).rgb * w.x
                 + texture2D(rindColor, p.xz).rgb * w.y
                 + texture2D(rindColor, p.xy).rgb * w.z;
      diffuseColor.rgb = stone * 0.72;
    `).replace('#include <normal_fragment_maps>', /* glsl */ `
      // Blend slopes in object space and remove the component along the
      // smooth normal so flat texels preserve the shape of the whole stone.
      vec3 slope = vec3(-slopes(1.0 - p.zy), 0.0).zyx * w.x
                 + vec3(slopes(p.xz), 0.0).xzy * w.y
                 + vec3(slopes(p.xy), 0.0) * w.z;
      normal = normalize(vStoneToView * (n + 2.5 * (slope - n * dot(slope, n))));
    `)
  }
}
