import { applyLampFinish } from './bulb'
import { applyGeodeRind } from './geodeRind'
import { applyMugGlaze } from './mugGlaze'
import { cartonPrint } from './carton'
import type { MeshStandardMaterial } from 'three'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { concreteBreakTexture, pineTexture } from './workpieceAssets'
import { surfaceNoise } from './surfaceNoise'

// Ink coverage from the right half of the print sheet, placed by its centre
// and size on a wall. The region is given in canvas pixels.
const cartonPreamble = /* glsl */ `
  uniform sampler2D cartonPrint;
  vec3 cartonAccent;
  float stamp(vec2 at, vec2 centre, vec2 size, vec4 region) {
    vec2 uv = (at - centre) / size + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 0.0;
    vec2 from = vec2(768.0 + region.x, 512.0 - region.y) / vec2(1536.0, 512.0);
    vec2 to = vec2(768.0 + region.z, 512.0 - region.w) / vec2(1536.0, 512.0);
    return texture2D(cartonPrint, mix(from, to, uv)).r;
  }
`

// Finish returns pigment multiplier, surface relief in scene units, roughness offset, and accent coverage.
const finishes: Record<string, string> = {
  dolls: /* glsl */ `
    vec3 q = p * vec3(130.0, 9.0, 130.0);
    float fibres = grain(q + grain(q * 0.13));
    float rings = sin(4.0 * length(q.xz) + 2.0 * fibres);
    return vec4(0.52 + 0.46 * fibres + 0.07 * rings, 0.00055 * fibres, 0.1 * fibres, 0.0);
  `,
  melon: /* glsl */ `
    // The stripe axis leans toward the stem. Integer harmonics meet across atan's seam.
    vec3 q = 2.0 * p;
    float latitude = 0.96 * q.y - 0.28 * q.x;
    float longitude = atan(0.96 * q.x + 0.28 * q.y, q.z);
    float cloud = grain(q * 8.0) - 0.5;
    float fleck = grain(q * 42.0) - 0.5;
    float pores = grain(q * 118.0) - 0.5;
    float phase = 10.0 * longitude + 2.0 * cloud + 1.4 * (grain(q * 19.0) - 0.5) + fleck + 0.62 * pores;
    float bands = cos(phase) + 0.27 * sin(2.0 * phase + 5.0 * latitude) + grain(q * 4.0) - 0.5;
    pigment = mix(vec3(0.009, 0.044, 0.011), pigment, smoothstep(-0.56, 0.52, bands));
    float field = dot(q, vec3(0.39, -0.86, 0.33)) + 0.06 * cloud + 0.04 * fleck;
    pigment = mix(pigment, vec3(0.65, 0.42, 0.08), smoothstep(0.84, 0.966, field));
    float scar = smoothstep(0.994, 0.999, abs(latitude) + 0.002 * fleck);
    return vec4(1.0 + 0.58 * cloud + 0.59 * fleck + 0.35 * pores,
      0.00025 * pores + 0.00031 * fleck - 0.002 * scar, 0.12 * pores, scar);
  `,
  apple: /* glsl */ `
    float pore = grain(p * 112.0);
    float stripe = grain(p * vec3(24.0, 3.0, 24.0));
    float blush = grain(p * 4.5) + 0.45 * (stripe - 0.5);
    float gold = smoothstep(0.70, 1.02, blush + 0.16 * abs(p.y));
    pigment = mix(vec3(0.16, 0.001, 0.004), vec3(0.51, 0.008, 0.005), blush);
    pigment = mix(pigment, vec3(0.79, 0.2, 0.016), gold);
    pigment = mix(pigment, vec3(0.88, 0.53, 0.22), 0.78 * smoothstep(0.80, 0.94, pore));
    if (p.y > 0.302 && length(p.xz + vec2(0.038, 0.0)) < 0.018 + 0.30 * (p.y - 0.302)) {
      pigment = vec3(0.105, 0.041, 0.012) * (0.6 + pore);
      return vec4(1.0, 0.00034 * pore, 0.29, 0.0);
    }
    return vec4(0.89 + 0.16 * pore, 0.00014 * pore, 0.04 * stripe, 0.0);
  `,
  appleCore: /* glsl */ `
    // Isotropic flesh in the intact fruit's frame, independent of cut triangulation.
    float pulp = grain(p * 130.0) - 0.5;
    float heart = length((p + vec3(0.0, 0.06, 0.0)) / vec3(0.145, 0.3, 0.145));
    float core = 1.0 - smoothstep(0.78, 1.15, heart + 0.21 * grain(p * 17.0));
    pigment = mix(vec3(0.56, 0.44, 0.24), vec3(0.34, 0.205, 0.078), core);
    float pip = 0.0;
    for (int i = 0; i < 5; i++) {
      float a = float(i) * 1.256637;
      vec2 axis = vec2(cos(a), sin(a));
      vec2 q = vec2(dot(p.xz, axis) - 0.072, dot(p.xz, vec2(-axis.y, axis.x)));
      float y = (p.y + 0.06 + 0.02 * sin(3.0 * a)) / 0.065;
      float radius = clamp(1.0 - 0.38 * y, 0.45, 1.45);
      float d = length(vec3(q / (vec2(0.032, 0.048) * radius), y));
      pigment *= 0.72 + 0.28 * smoothstep(1.05, 1.55, d);
      pip = max(pip, 1.0 - smoothstep(0.85, 1.0, d));
    }
    return vec4(1.0 + 0.22 * pulp, 0.00028 * pulp + 0.0006 * pip, -0.39 - 0.18 * pip, pip);
  `,
  flesh: /* glsl */ `
    // Evaluate the fruit in its original volume, including secondary cuts.
    float juice = grain(p * 15.0) - 0.5;
    float fibre = grain(p * 65.0) - 0.5;
    float pulp = grain(p * 230.0) - 0.5;
    float r = length(p) + 0.014 * juice + 0.006 * fibre;
    float rind = smoothstep(0.424, 0.458, r);
    pigment = mix(pigment, vec3(0.76, 0.29, 0.18), smoothstep(0.399, 0.45, r));
    pigment = mix(pigment, vec3(0.79, 0.81, 0.48), rind);
    pigment = mix(pigment, vec3(0.21, 0.39, 0.036), smoothstep(0.466, 0.489, r));
    pigment = mix(pigment, vec3(0.013, 0.075, 0.012), smoothstep(0.485, 0.498, r));

    // Six curving rows of tapered pips, offset along the tilted stem axis.
    vec3 q = vec3(0.96 * p.x + 0.28 * p.y, 0.96 * p.y - 0.28 * p.x, p.z);
    float sector = floor(atan(q.z, q.x) * 0.95493 + 0.5);
    float a = sector * 1.047198;
    vec2 axis = vec2(cos(a), sin(a));
    vec3 cell = vec3(dot(q.xz, axis), q.y, dot(q.xz, vec2(-axis.y, axis.x))) * vec3(14.0, 17.0, 14.0);
    cell.z += 0.55 * sin(9.0 * q.y + a);
    vec3 id = floor(cell) + mod(sector, 6.0) * 11.0;
    vec3 seed = fract(cell) - 0.5 + 0.28 * (vec3(gritHash(id), gritHash(id + 17.0), gritHash(id + 37.0)) - 0.5);
    seed.x += seed.y * (gritHash(id + 3.0) - 0.5);
    seed.yz *= 1.0 + 0.75 * seed.x;
    float d = length(seed * vec3(2.7, 4.2, 5.0));
    float row = step(abs(cell.z), 1.0) * step(0.14, length(q.xz)) * step(r, 0.385);
    float pip = row * step(0.22, gritHash(id + 7.0)) * (1.0 - smoothstep(0.83, 1.0, d));
    float relief = (0.003 * fibre + 0.0014 * pulp + 0.005 * juice) * (1.0 - 0.8 * rind);
    float shade = 1.0 + (0.72 * juice + 0.67 * fibre + 0.54 * pulp) * (1.0 - 0.78 * rind);
    return vec4(shade, mix(relief, 0.004 * (1.0 - d), pip), -0.61 + 0.17 * fibre + 0.22 * rind - 0.1 * pip, pip);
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
    vec3 extent = 0.5 * finishDimensions / finishScale;
    vec3 m = p * finishDimensions / finishScale;
    vec3 inset = extent - abs(m);
    float fibres = grain(m * vec3(310.0, 120.0, 310.0));
    float mottle = grain(m * 7.0) + 0.6 * grain(m * 19.0);
    cartonAccent = vec3(0.0);
    // Inside the box: the unprinted inner liner in shadow.
    if (!gl_FrontFacing) return vec4(0.7 + 0.12 * fibres, 0.0, 0.04, 0.0);
    bool top = inset.y <= min(inset.x, inset.z);
    bool end = !top && inset.x <= inset.z;
    // Flutes run up the walls and across the flaps, faintly visible through the liner.
    float flute = cos((end ? m.z : m.x) * 661.0);
    float edge = 1.0 - smoothstep(0.004, 0.03, end ? min(inset.y, inset.z) : top ? min(inset.x, inset.z) : min(inset.x, inset.y));
    // Packing tape closes the flap seam and runs down both ends.
    float tape = (1.0 - smoothstep(0.062, 0.0635, abs(m.z))) * (top ? 1.0 : end ? step(extent.y - 0.16, m.y) : 0.0);
    float seam = top ? band(m.z, 0.0018) : 0.0;
    // Printed marks, read from outside each wall.
    vec2 face = top ? vec2(m.x, -m.z) : end ? vec2(-sign(m.x) * m.z, m.y) : vec2(sign(m.z) * m.x, m.y);
    float ink = 0.0;
    if (end) {
      ink = stamp(face, vec2(-0.2, 0.04), vec2(0.17, 0.196), vec4(0.0, 334.0, 260.0, 30.0));
      if (m.x < 0.0) ink += stamp(face, vec2(0.2, -0.15), vec2(0.17, 0.17), vec4(510.0, 320.0, 770.0, 60.0));
    } else if (!top) {
      ink = stamp(face, vec2(0.33, -0.21), vec2(0.116, 0.126), vec4(275.0, 320.0, 505.0, 70.0));
      if (m.z < 0.0) ink += stamp(face, vec2(0.0, 0.04), vec2(0.36, 0.054), vec4(195.0, 458.0, 575.0, 400.0));
    }
    ink *= 0.88 - 0.35 * fibres - 0.2 * mottle;
    cartonAccent = vec3(0.11, 0.075, 0.05);
    vec2 label = (face - vec2(-0.183, 0.0)) / vec2(0.348, 0.232) + 0.5;
    float labelled = !top && !end && m.z > 0.0 && all(greaterThan(label, vec2(0.0))) && all(lessThan(label, vec2(1.0))) ? 1.0 : 0.0;
    if (labelled > 0.0) cartonAccent = texture2D(cartonPrint, vec2(0.5 * label.x, label.y)).rgb;
    // Clear tape takes on the board's colour, so tint and gloss it instead of covering it.
    if (tape > 0.0) cartonAccent = vec3(0.8, 0.62, 0.4);
    float shade = 0.8 + 0.16 * fibres + 0.1 * mottle - 0.03 * flute + 0.1 * edge - 0.45 * seam;
    return vec4(shade, 0.00012 * flute + 0.0003 * fibres - 0.0008 * seam + 0.0003 * tape,
      0.06 * edge - 0.55 * tape - 0.2 * labelled, max(clamp(ink, 0.0, 1.0) * (1.0 - tape), max(labelled, 0.45 * tape)));
  `,
  egg: /* glsl */ `
    if (vLining > 0.5) {
      pigment = vec3(0.78, 0.65, 0.49);
      return vec4(1., 0., -0.07, 0.);
    }
    float pores = grain(p * 230.);
    float spots = smoothstep(0.81, 0.96, grain(p * 66.) + 0.08 * pores);
    return vec4(0.82 + 0.18 * grain(p * 5.) + 0.06 * pores - 0.68 * spots, 0.00017 * pores, 0.04 * pores, 0.);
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
  clayCore: /* glsl */ `
    // Break up the fired clay at several scales in the original brick frame.
    // Fade detail below pixel size so the grit stays quiet as shards move.
    vec3 q = p * finishDimensions / finishScale;
    float footprint = max(length(dFdx(q)), length(dFdy(q)));
    float clay = grain(q * vec3(24.0, 61.0, 29.0)) - 0.5;
    q += 0.008 * clay;
    vec3 r = vec3(q.x + q.y, q.y - q.z, q.z - q.x);
    float grit = (grain(r * 94.0) - 0.5) * (1.0 - smoothstep(0.004, 0.012, footprint));
    float sand = (grain(q * 370.0) - 0.5) * (1.0 - smoothstep(0.0015, 0.005, footprint));
    float dust = (grain(r * 585.0) - 0.5) * (1.0 - smoothstep(0.0007, 0.0025, footprint));
    float pores = smoothstep(0.28, 0.55, -sand - 0.47 * grit + 0.32 * dust);
    float shade = 0.68 + 0.09 * clay + 0.23 * grit + 0.39 * sand + 0.29 * dust - 0.16 * pores;
    float relief = 0.0022 * grit + 0.0009 * sand + 0.00032 * dust - 0.00035 * pores;
    return vec4(shade, relief, 0.04 * sand, 0.0);
  `,
  concreteCore: /* glsl */ `
    // Photographed broken concrete (Poly Haven, CC0), a 1 m tile at the block's real scale,
    // projected along the break face's dominant rest-frame axis so the grit stays sharp.
    vec3 q = p * finishDimensions / finishScale;
    vec3 n = abs(cross(dFdx(q), dFdy(q)));
    vec2 uv = n.x > max(n.y, n.z) ? q.zy : n.y > n.z ? q.xz : q.xy;
    uv = uv * (0.39 / 1.12) + 0.5;
    // Keep only the photo's brightness variation; the material sets the colour the lighting is tuned for.
    vec3 luma = vec3(0.3, 0.59, 0.11);
    float tone = dot(texture2D(concreteBreak, uv).rgb, luma);
    float shade = mix(1.0, tone / dot(textureLod(concreteBreak, uv, 12.0).rgb, luma), 0.65);
    return vec4(shade, 0.0025 * tone, 0.0, 0.0);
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
  const interiors: Record<string, string> = { melon: 'flesh', apple: 'appleCore', brick: 'clayCore', concrete: 'concreteCore' }
  const name = fracture ? interiors[definition.id] ?? 'fracture' : definition.id
  if (name === 'geode') return applyGeodeRind(material, definition.size?.factor ?? 1)
  if (name === 'bulb') return applyLampFinish(material, definition.dimensions)
  if (name === 'mug') return applyMugGlaze(material, definition.dimensions)
  if (fracture && definition.id === 'mug') return
  const accents: Record<string, string> = {
    appleCore: 'vec3(0.078, 0.025, 0.009)',
    flesh: 'vec3(0.012, 0.004, 0.002)',
    melon: 'vec3(0.12, 0.045, 0.009)',
    carton: 'cartonAccent',
  }
  const accent = accents[name] ?? 'vec3(0.52, 0.43, 0.25)'
  const finish = finishes[name]
  if (!finish) return
  const { width, height, depth } = definition.dimensions
  const scale = definition.size?.factor ?? 1

  material.customProgramCacheKey = () => name
  material.onBeforeCompile = (shader) => {
    if (name === 'crate') shader.uniforms.woodBoards = { value: pineTexture }
    if (name === 'carton') shader.uniforms.cartonPrint = { value: cartonPrint() }
    if (name === 'concreteCore') shader.uniforms.concreteBreak = { value: concreteBreakTexture }
    shader.uniforms.finishDimensions = { value: [width, height, depth] }
    shader.uniforms.finishScale = { value: scale }
    shader.vertexShader = /* glsl */ `
      attribute vec3 restPosition;
      varying vec3 vRest;
      ${name === 'egg' ? 'varying float vLining;' : ''}
      ${shader.vertexShader}`.replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vRest = restPosition;
        ${name === 'egg' ? 'vLining = step(dot(normal, restPosition), 0.);' : ''}
      `)
    shader.fragmentShader = /* glsl */ `
      varying vec3 vRest;
      ${name === 'egg' ? 'varying float vLining;' : ''}
      ${name === 'crate' ? 'uniform sampler2D woodBoards;' : ''}
      ${name === 'carton' ? cartonPreamble : ''}
      ${name === 'concreteCore' ? 'uniform sampler2D concreteBreak;' : ''}
      uniform vec3 finishDimensions;
      uniform float finishScale;
      ${surfaceNoise}
      vec4 materialFinish(vec3 p, inout vec3 pigment) {
        float angle = atan(p.z, p.x);
        ${finish}
      }
      ${shader.fragmentShader}`.replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec4 finish = materialFinish(vRest / finishDimensions, diffuseColor.rgb);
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
