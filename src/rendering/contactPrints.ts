import { DoubleSide, InstancedMesh, MeshStandardMaterial, PlaneGeometry } from 'three'
import { bedTop } from '../simulation/rig.mjs'
import { markLimit } from '../simulation/trial'
import { surfaceNoise } from './surfaceNoise'

/** Powder scatters light, crushed flesh leaves a glossy, ragged film.
 * Use local UVs so each deposit follows the platen and broom. */
export function contactPrints(wet: boolean) {
  const material = new MeshStandardMaterial({
    roughness: wet ? 0.19 : 0.96, transparent: true, depthWrite: false, side: DoubleSide,
    forceSinglePass: true,
  })
  material.customProgramCacheKey = () => wet ? 'pulp' : 'powder'
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec2 patchAt, steelAt;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      patchAt = uv * 2.0 - 1.0;
      steelAt = (instanceMatrix * vec4(transformed, 1.0)).xz;
    `)
    shader.fragmentShader = 'varying vec2 patchAt, steelAt;\n' + surfaceNoise + shader.fragmentShader.replace('#include <map_fragment>', `
      if (max(abs(steelAt.x), abs(steelAt.y)) > ${bedTop / 2}) discard;
      float clump = grain(vec3(steelAt * 56.0, 0.5));
      float grit = grain(vec3(steelAt * 195.0, 1.2));
      float edge = length(patchAt) + 0.48 * (clump - 0.5) + 0.24 * (grit - 0.5);
      float streak = grain(vec3(patchAt * vec2(3.0, 29.0), 0.5));
      float pulp = 1.0 - smoothstep(0.62, 0.77, edge + 0.28 * (streak - 0.5));
      float dust = 1.0 - smoothstep(0.13, 0.98, edge);
      diffuseColor.a = roughness < 0.5 ? pulp * (0.36 + 0.52 * clump) : dust * (0.32 + 0.5 * grit + 0.24 * streak);
      diffuseColor.rgb *= 0.6 + 0.65 * clump + 0.3 * grit;
    `).replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      roughnessFactor *= 0.75 + 0.5 * streak;
    `)
    if (wet) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', /* glsl */ `
      #include <color_fragment>
      // Red pulp releases a thinner film beyond the dragged fibres. The
      // instance colour distinguishes it from the pale apple deposits.
      float melon = 1.0 - smoothstep(0.12, 0.32, diffuseColor.g / max(diffuseColor.r, 0.001));
      float film = melon * (1.0 - smoothstep(0.88, 1.0, max(edge, length(patchAt))));
      diffuseColor.a = mix(diffuseColor.a, 0.19 + 0.08 * streak, film * (1.0 - pulp));
    `).replace('#include <lights_physical_fragment>', /* glsl */ `
      roughnessFactor = mix(roughnessFactor, 0.095 + 0.05 * grit, film);
      #include <lights_physical_fragment>
    `)
  }
  const mesh = new InstancedMesh(new PlaneGeometry(2, 2).rotateX(-Math.PI / 2), material, markLimit)
  mesh.receiveShadow = true
  return mesh
}
