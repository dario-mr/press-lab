import { FrontSide, type MeshPhysicalMaterial, type MeshStandardMaterial } from 'three'
import { surfaceNoise } from './surfaceNoise'

// Keep the chipped edges fixed to the print while the wall buckles.
export function enamelFinish(layer: MeshStandardMaterial) {
  layer.onBeforeCompile = shader => {
    foldVaryings(shader)
    shader.fragmentShader = surfaceNoise + shader.fragmentShader
      .replace('#include <metalnessmap_fragment>', /* glsl */ `
        #include <metalnessmap_fragment>
        float chip = grain(vShell * 260.0);
        float scuff = smoothstep(0.55, 1.55, vWear);
        // Even a tight fold usually keeps its coating after one stroke.
        float bare = smoothstep(1.38, 1.75, vWear) * smoothstep(0.74, 0.91, chip);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.81, 0.83, 0.86), bare);
        metalnessFactor = mix(metalnessFactor, 0.94, bare);
        roughnessFactor = mix(roughnessFactor + 0.045 * scuff, 0.23 + 0.13 * chip, bare);
      `)
  }
}

export function petFinish(layer: MeshPhysicalMaterial, width: number) {
  layer.side = FrontSide
  layer.thickness = width * 0.055
  layer.transmission = 1
  layer.roughness = 0.035
  layer.onBeforeCompile = shader => {
    foldVaryings(shader)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        float frost = smoothstep(0.59, 1.47, vWear);
        // Filter the narrow mould parting line as it falls below a pixel.
        float pixel = max(fwidth(vShell.x), 0.0001);
        float seam = 1.0 - smoothstep(0.0, 0.001 + pixel, abs(vShell.x));
        roughnessFactor += 0.31 * frost + 0.16 * seam * min(1.0, 0.001 / pixel);
      `)
      .replace('#include <transmission_fragment>', /* glsl */ `
        vec3 scattered = totalDiffuse;
        #include <transmission_fragment>
        // The transmitted background bypasses the indirect light occlusion at the plates.
        float grazing = 1.0 - abs(dot(normal, normalize(vViewPosition)));
        // The bed mirror has a transparent background. Preserve a faint reflection
        // of the plastic itself even when the ray goes through to empty space.
        #ifdef USE_TRANSMISSION
          material.transmissionAlpha = max(material.transmissionAlpha, 0.20 + 0.46 * grazing + 0.24 * frost);
        #endif
        totalDiffuse *= exp(-grazing * vec3(1.65, 0.83, 0.57)) * visibility * nearby;
        totalDiffuse = mix(totalDiffuse, scattered, 0.44 * frost);
      `)
  }
}

function foldVaryings(shader: Parameters<MeshStandardMaterial['onBeforeCompile']>[0]) {
  const varyings = 'varying float vWear; varying vec3 vShell;\n'
  shader.vertexShader = 'attribute float wear; attribute vec3 restPosition;\n' + varyings + shader.vertexShader
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWear = wear; vShell = restPosition;')
  shader.fragmentShader = varyings + shader.fragmentShader
}
