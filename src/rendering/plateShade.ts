import { ambientShade } from './ambientLight'
import type { MeshStandardMaterial } from 'three'
import { openPlateY, plateHalfHeight, plateHalfWidth } from '../simulation/rig.mjs'

/** Height of the flat platen's underside. A narrow tool leaves the overhead light open. */
export const platenHeight = { value: openPlateY - plateHalfHeight }

/** The shadow map handles the key light. Also block light from the hall near either steel face. */
export function shadeBetweenPlates(material: MeshStandardMaterial) {
  const finish = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => 'plates-' + key
  material.onBeforeCompile = function (shader, renderer) {
    finish.call(this, shader, renderer)
    ambientShade(shader, 'visibility')
    shader.uniforms.platenHeight = platenHeight
    shader.fragmentShader = 'uniform float platenHeight;\n' + shader.fragmentShader.replace('#include <aomap_fragment>', /* glsl */ `
      #include <aomap_fragment>
      vec3 atPlate = cameraPosition - vViewPosition * mat3(viewMatrix);
      float plateEdge = ${plateHalfWidth.toFixed(2)} - max(abs(atPlate.x), abs(atPlate.z));
      float up = dot(geometryNormal, viewMatrix[1].xyz);
      // A face looking straight into the gap loses more light than a vertical side.
      float lower = (1.0 - smoothstep(0.0, 0.10, abs(atPlate.y))) * (0.50 - 0.40 * up);
      float upper = platenHeight > 0.0 ? (1.0 - smoothstep(0.0, 0.65, abs(platenHeight - atPlate.y))) * (0.36 + 0.34 * up) : 0.0;
      float visibility = 1.0 - smoothstep(-0.06, 0.06, plateEdge) * (lower + upper - lower * upper);
      reflectedLight.indirectDiffuse *= visibility;
      reflectedLight.indirectSpecular *= visibility;
      // The room probe cannot follow the moving steel. Intersect the reflected
      // ray with the two plates and soften the footprint on rough surfaces.
      {
        vec3 ray = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
        float plane = ray.y > 0.0 ? platenHeight : 0.0;
        float travel = (plane - atPlate.y) / (abs(ray.y) < 0.001 ? 0.001 : ray.y);
        if (travel > 0.0 && travel < 3.0 && atPlate.y > 0.0 && (ray.y < 0.0 || platenHeight > 0.0)) {
          vec2 hit = abs(atPlate.xz + travel * ray.xz);
          float spread = 0.025 + travel * material.roughness * material.roughness;
          float coverage = 1.0 - smoothstep(-spread, spread, max(hit.x, hit.y) - ${plateHalfWidth.toFixed(2)});
          vec3 steel = vec3(0.37, 0.39, 0.42) * (ray.y > 0.0 ? 0.58 : 1.0);
          vec3 brdf = EnvironmentBRDF(geometryNormal, geometryViewDir, material.specularColorBlended, material.specularF90, material.roughness);
          reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, steel * brdf * visibility,
            0.55 * coverage * (1.0 - smoothstep(0.55, 0.95, material.roughness)));
        }
      }
    `)
  }
  return material
}
