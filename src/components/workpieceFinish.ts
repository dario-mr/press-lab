import { applyMugGlaze } from './mugGlaze'
import { shippingLabel } from './carton'
import type { MeshStandardMaterial } from 'three'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { pineTexture } from './workpieceAssets'
import { surfaceNoise } from './surfaceNoise'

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
  appleCore: /* glsl */ `
    // Five seed chambers encircle the stem. Sample the unbroken frame so
    // adjacent wedges expose matching halves of the same tapered pip.
    float pulp = grain(p * 130.0);
    float core = 1.0 - smoothstep(0.10, 0.18, length(p.xz) + 0.02 * pulp);
    float pip = 0.0;
    for (int i = 0; i < 5; i++) {
      float a = float(i) * 1.256637;
      vec2 axis = vec2(cos(a), sin(a));
      vec2 q = vec2(dot(p.xz, axis) - 0.085, dot(p.xz, vec2(-axis.y, axis.x)));
      float y = (abs(p.y + 0.012 * sin(3.0 * a)) - 0.067) / 0.058;
      float radius = clamp(1.0 - 0.38 * y, 0.45, 1.45);
      float d = length(vec3(q / (vec2(0.028, 0.039) * radius), y));
      pip = max(pip, 1.0 - smoothstep(0.82, 1.0, d));
    }
    return vec4(0.86 + 0.18 * pulp - 0.16 * core, 0.0007 * pulp + 0.0015 * pip, -0.39 - 0.27 * pip, pip);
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
    // Sample one photographed plank per board, keeping the grain attached
    // to the rest pose when boards split. Avoid the seams in the source.
    bool lid = abs(p.y) >= 0.415;
    bool side = !lid && abs(p.z) < 0.5 - 0.085 * finishDimensions.y / finishDimensions.z;
    float along = side ? p.z : p.x;
    float across = lid ? p.z * 3.0 : p.y * (3.0 / 0.83);
    float row = floor(across + 0.5);
    float face = lid ? sign(p.y) : side ? sign(p.x) * 2.0 : sign(p.z) * 3.0;
    float seed = gritHash(vec3(row, face, 17.0));
    float strip = mod(row + 3.0 * face + 16.0, 8.0);
    // Continue the grain around the narrow edges instead of stretching
    // the outermost texel through the full thickness of the plank.
    float inset = 0.5 - abs(lid ? p.y : side ? p.x : p.z);
    float v = (across - row) * 0.071 + inset * 0.17 * (row - across) * 2.0;
    vec2 uv = vec2(0.5 + along * 0.54 + (seed - 0.5) * 0.42 + inset * 0.38,
      0.112 + strip * 0.105 + v);
    vec3 pine = texture2D(woodBoards, uv).rgb;
    float wood = dot(pine, vec3(0.55, 0.35, 0.1));
    float dist = length(vec2(abs(along) - (side ? 0.355 : 0.434), (across - row) * 0.2));
    float nail = 1.0 - smoothstep(0.006, 0.011, dist);
    float shade = 0.27 + wood * 1.91 + (seed - 0.5) * 0.12;
    return vec4(shade * (1.0 - 0.78 * nail), 0.0014 * wood - 0.002 * nail, -0.46 * nail, 0.0);
  `,
  carton: /* glsl */ `
    p.y -= 0.5;
    float paper = grain(p * 154.0);
    float tape = (1.0 - smoothstep(0.082, 0.084, abs(p.x))) * step(0.27, abs(p.y));
    float seam = band(p.x, 0.005) * step(0.49, abs(p.y));
    float label = step(0.49, p.z) * step(abs(p.x + 0.195), 0.185) * step(abs(p.y), 0.17);
    return vec4(0.85 + 0.21 * paper - 0.46 * seam + 0.16 * tape, 0.0005 * paper + tape * 0.001, -0.56 * tape, label);
  `,
  egg: /* glsl */ `
    float pores = grain(p * 190.0);
    float spots = smoothstep(0.73, 0.9, grain(p * 56.0) + 0.12 * pores);
    return vec4(0.89 + 0.14 * pores - 0.46 * spots, 0.00034 * pores, 0.08 * pores, 0.0);
  `,
  bulb: /* glsl */ `
    float base = 1.0 - step(-0.263, p.y);
    float thread = 0.5 + 0.5 * cos(145.0 * p.y - angle);
    return vec4(0.94, base * thread * 0.003, -0.15 * base, base);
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
  const interior = definition.id === 'melon' ? 'flesh' : definition.id === 'apple' ? 'appleCore' : 'fracture'
  const name = fracture ? interior : definition.id
  if (name === 'mug') return applyMugGlaze(material, definition.dimensions)
  const accents: Record<string, string> = {
    appleCore: 'vec3(0.078, 0.025, 0.009)',
    flesh: 'vec3(0.88, 0.94, 0.53)',
    melon: 'vec3(0.52, 0.39, 0.085)',
    carton: 'texture2D(parcelLabel, (vRest.xy / finishDimensions.xy - vec2(-0.195, 0.5)) / vec2(0.37, 0.34) + 0.5).rgb',
    bulb: 'vec3(0.18, 0.16, 0.13) * (1.0 + 0.66 * cos(145.0 * vRest.y / finishDimensions.y - atan(vRest.z, vRest.x)))',
  }
  const accent = accents[name] ?? 'vec3(0.52, 0.43, 0.25)'
  const finish = finishes[name]
  if (!finish) return
  const { width, height, depth } = definition.dimensions
  const scale = definition.size?.factor ?? 1

  material.customProgramCacheKey = () => name
  material.onBeforeCompile = (shader) => {
    if (name === 'crate') shader.uniforms.woodBoards = { value: pineTexture }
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
      ${name === 'crate' ? 'uniform sampler2D woodBoards;' : ''}
      ${name === 'carton' ? 'uniform sampler2D parcelLabel;' : ''}
      uniform vec3 finishDimensions;
      uniform float finishScale;
      ${surfaceNoise}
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
