import type { MeshStandardMaterial } from 'three'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'

const noise = /* glsl */ `
float gritHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float grain(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(gritHash(i), gritHash(i + vec3(1,0,0)), f.x),
        mix(gritHash(i + vec3(0,1,0)), gritHash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(gritHash(i + vec3(0,0,1)), gritHash(i + vec3(1,0,1)), f.x),
        mix(gritHash(i + vec3(0,1,1)), gritHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float band(float distance, float width) {
  return 1.0 - smoothstep(width * 0.38, width, abs(distance));
}
`

// Finish returns pigment multiplier, surface relief in scene units, roughness offset, and accent coverage.
const finishes: Record<string, string> = {
  ball: /* glsl */ `
    float pebbles = grain(p * 155.0);
    float seam = band(p.y + 0.013 * sin(angle * 2.0), 0.006);
    float valve = distance(p.xz, vec2(0.20, 0.22));
    float recess = band(valve, 0.045) * smoothstep(0.32, 0.38, p.y);
    float lip = band(valve - 0.047, 0.008) * smoothstep(0.32, 0.38, p.y);
    return vec4(0.88 + 0.19 * pebbles - 0.52 * recess, 0.0007 * pebbles + 0.0019 * seam
       + 0.0015 * lip - 0.003 * recess, 0.08 * pebbles, 0.0);
  `,
  spring: /* glsl */ `
    float brush = grain(vec3(p.x * 46.0, p.y * 340.0, p.z * 46.0));
    float temper = grain(p * 15.0);
    float ground = band(p.y, 0.025) + band(p.y - 1.0, 0.025);
    return vec4(0.68 + 0.26 * brush + 0.17 * temper + 0.2 * ground,
      0.00032 * brush, 0.20 * ground + 0.08 * brush, 0.0);
  `,
  // Broken faces: fine mineral grit sampled in scene units, continuous across pieces.
  fracture: /* glsl */ `
    vec3 q = p * finishDimensions * 42.0;
    float grit = grain(q);
    float fine = grain(q * 3.7);
    return vec4(0.8 + 0.24 * grit + 0.12 * fine, 0.0009 * grit + 0.0003 * fine, 0.06 * fine, 0.0);
  `,
}

export function applyWorkpieceFinish(material: MeshStandardMaterial, definition: WorkpieceDefinition, fracture = false) {
  const name = fracture ? 'fracture' : definition.id
  const finish = finishes[name]
  if (!finish) return
  const { width, height, depth } = definition.dimensions
  const scale = definition.size?.factor ?? 1

  material.customProgramCacheKey = () => name
  material.onBeforeCompile = (shader) => {
    shader.uniforms.finishDimensions = { value: [width, height, depth] }
    shader.uniforms.finishScale = { value: scale }
    shader.vertexShader = /* glsl */ `
      attribute vec3 restPosition;
      varying vec3 vRest;
      ${shader.vertexShader}`.replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vRest = restPosition;
      `)
    shader.fragmentShader = /* glsl */ `
      varying vec3 vRest;
      uniform vec3 finishDimensions;
      uniform float finishScale;
      ${noise}
      vec4 materialFinish(vec3 p) {
        float angle = atan(p.z, p.x);
        ${finish}
      }
      ${shader.fragmentShader}`.replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec4 finish = materialFinish(vRest / finishDimensions);
        diffuseColor.rgb *= finish.x;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.52, 0.43, 0.25), finish.w);
      `).replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + finish.z, 0.08, 1.0);
      `).replace('#include <normal_fragment_maps>', /* glsl */ `
        #include <normal_fragment_maps>
        vec3 dpdx = dFdx(-vViewPosition);
        vec3 dpdy = dFdy(-vViewPosition);
        vec3 sx = cross(dpdy, normal);
        vec3 sy = cross(normal, dpdx);
        float det = dot(dpdx, sx);
        vec3 relief = sign(det) * (dFdx(finish.y) * sx + dFdy(finish.y) * sy) * finishScale;
        normal = normalize(max(abs(det), 1e-8) * normal - relief);
      `)
  }
}
