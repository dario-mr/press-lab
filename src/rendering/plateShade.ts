import { contactShade } from './contactShade'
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
    contactShade(shader)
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
    `)
  }
  return material
}
