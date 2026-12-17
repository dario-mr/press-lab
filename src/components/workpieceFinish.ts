import { shippingLabel } from './carton'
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
  melon: /* glsl */ `
    float freckles = grain(p * 175.0);
    float mottling = grain(p * 20.0) + 0.6 * grain(p * 58.0);
    float warp = grain(p * vec3(7.0, 4.0, 7.0)) + 0.5 * mottling;
    float veins = sin(8.0 * angle + 4.1 * warp) + 0.4 * sin(13.0 * angle + warp);
    float stripes = smoothstep(-0.74, 0.88, veins + mottling - 0.65);
    float scar = 1.0 - smoothstep(0.013, 0.034, length(p.xz) + 0.01 * freckles);
    float field = smoothstep(0.34, 0.51, dot(p, vec3(0.32, -0.91, 0.25)) + 0.055 * mottling);
    return vec4(0.16 + 0.66 * stripes + 0.28 * mottling + 0.15 * freckles,
      0.00032 * freckles - 0.002 * scar, 0.09 * freckles, max(scar, 0.59 * field));
  `,
  flesh: /* glsl */ `
    float pulp = grain(p * 120.0);
    float juice = grain(p * 29.0);
    float rind = smoothstep(0.432, 0.481, length(p) + 0.017 * juice);
    vec3 pit = p * 13.0;
    vec3 cell = floor(pit);
    vec3 offset = vec3(gritHash(cell), gritHash(cell + 23.0), gritHash(cell + 47.0));
    vec3 seed = (fract(pit) - 0.25 - 0.5 * offset) * vec3(1.0, 0.57, 1.1);
    float seeds = step(0.39, offset.z) * (1.0 - smoothstep(0.085, 0.128, length(seed)));
    return vec4((0.55 + 0.52 * pulp + 0.35 * juice) * (1.0 - 0.97 * seeds),
       0.002 * pulp + 0.0015 * juice, -0.68 + 0.15 * pulp, rind);
  `,
  glass: /* glsl */ `
    float rib = smoothstep(0.45, 0.95, cos(angle * 44.0)) * band(p.y + 0.43, 0.05);
    return vec4(0.87 + 0.08 * rib, 0.0014 * rib, 0.02 * rib, 0.0);
  `,
  crate: /* glsl */ `
    vec3 q = abs(p.x) > 0.49 && abs(p.y) < 0.415 ? p.zyx : p.xyz;
    float board = floor(q.y * 3.61 + 0.5);
    float t = abs(p.y) > 0.49 ? q.z : q.y;
    float wood = grain(vec3(q.x * 2.4, t * 38.0, board));
    float fibre = grain(vec3(q.x * 10.0, 190.0 * t + wood * 4.0, board));
    float nails = (1.0 - smoothstep(0.009, 0.014, length(vec2(abs(q.x) - 0.434, mod(t + 0.138, 0.276) - 0.138))));
    float shade = 0.55 + wood * 0.6 + fibre * 0.35;
    return vec4(shade * (1.0 - 0.8 * nails), 0.0016 * fibre - 0.003 * nails, -0.5 * nails, 0.0);
  `,
  carton: /* glsl */ `
    p.y -= 0.5;
    float paper = grain(p * 154.0);
    float tape = (1.0 - smoothstep(0.082, 0.084, abs(p.x))) * step(0.27, abs(p.y));
    float seam = band(p.x, 0.005) * step(0.49, abs(p.y));
    float label = step(0.49, p.z) * step(abs(p.x + 0.195), 0.185) * step(abs(p.y), 0.17);
    return vec4(0.85 + 0.21 * paper - 0.46 * seam + 0.16 * tape, 0.0005 * paper + tape * 0.001, -0.56 * tape, label);
  `,
  phone: /* glsl */ `
    float screen = step(0.492, p.y) * step(abs(p.x), 0.401) * step(abs(p.z), 0.442);
    float rim = band(abs(p.y) - 0.24, 0.035);
    float lens = 1.0 - smoothstep(0.032, 0.035, length(vec2(p.x, (p.z + 0.404) * 1.9)));
    return vec4(0.85 + rim * 2.7, 0.0005 * rim, -0.09 * screen, screen * (1.0 - lens));
  `,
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
  const name = fracture ? (definition.id === 'melon' ? 'flesh' : 'fracture') : definition.id
  const accents: Record<string, string> = {
    flesh: 'vec3(0.88, 0.94, 0.53)',
    melon: 'vec3(0.52, 0.39, 0.085)',
    carton: 'texture2D(parcelLabel, (vRest.xy / finishDimensions.xy - vec2(-0.195, 0.5)) / vec2(0.37, 0.34) + 0.5).rgb',
    phone: 'mix(vec3(0.018, 0.09, 0.35), vec3(0.11, 0.77, 0.87), smoothstep(-0.33, 0.33, sin(13.0 * vRest.z + 5.0 * vRest.x) + 1.9 * vRest.x))',
  }
  const accent = accents[name] ?? 'vec3(0.52, 0.43, 0.25)'
  const finish = finishes[name]
  if (!finish) return
  const { width, height, depth } = definition.dimensions
  const scale = definition.size?.factor ?? 1

  material.customProgramCacheKey = () => name
  material.onBeforeCompile = (shader) => {
    if (name === 'carton') shader.uniforms.parcelLabel = { value: shippingLabel() }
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
      ${name === 'carton' ? 'uniform sampler2D parcelLabel;' : ''}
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
        diffuseColor.rgb = mix(diffuseColor.rgb, ${accent}, finish.w);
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
