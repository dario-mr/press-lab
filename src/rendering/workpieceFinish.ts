import { applyAppleFlesh } from './appleFlesh'
import { applyLampFinish } from './bulb'
import { applyClay } from './clay'
import { applyConcrete } from './concrete'
import { applyGeodeRind } from './geodeRind'
import { applyGlaze } from './glaze'
import { applyMugGlaze } from './mugGlaze'
import { cartonFinish, cartonFragment, cartonPrint, cartonVertex } from './carton'
import { pineFinish, pineFragment, pineVertex, plankChecks } from './crate'
import type { MeshStandardMaterial } from 'three'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { applySoap } from './soap'
import { surfaceNoise } from './surfaceNoise'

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
    // Juice fills the troughs between torn fibres. Break up highlights at
    // cell scale, smoothing the relief where liquid collects.
    float wet = (1.0 - rind) * smoothstep(-0.36, 0.29, -juice - 0.46 * fibre);
    float relief = (0.0019 * fibre + 0.00052 * pulp + 0.0036 * juice) * (1.0 - 0.8 * rind) * (1.0 - 0.44 * wet);
    float shade = 1.0 + (0.55 * juice + 0.45 * fibre + 0.26 * pulp) * (1.0 - 0.78 * rind);
    float gloss = mix(-0.56 + 0.09 * fibre - 0.21 * wet + 0.17 * rind, -0.69, pip);
    return vec4(shade, mix(relief, 0.003 * (1.0 - d), pip), gloss, pip);
  `,
  // Fine rings from the lathe that the metal was spun on.
  lavalamp: /* glsl */ `
    float around = p.y * 420.0 + length(p.xz) * 300.0;
    float ring = grain(vec3(around, 1.3 * cos(angle), 1.3 * sin(angle)));
    float fine = grain(vec3(around * 3.1, 3.0 * cos(angle), 3.0 * sin(angle)));
    // The cup under the bottle faces down, and the skirt hides the light from it towards the waist.
    float shade = p.y > -0.24 && p.y < 0.0 ? mix(0.42, 0.88, smoothstep(-0.24, -0.125, p.y)) : 1.0;
    return vec4((0.86 + 0.16 * ring + 0.08 * fine) * shade, 0.00007 * ring + 0.00003 * fine, 0.16 * (ring - 0.5) + 0.06 * fine, 0.0);
  `,
  crate: pineFinish(false),
  crateBreak: pineFinish(true),
  carton: cartonFinish,
  egg: /* glsl */ `
    if (vLining > 0.5) {
      pigment = vec3(0.78, 0.65, 0.49);
      return vec4(1., 0., -0.07, 0.);
    }
    float pores = grain(p * 230.);
    float spots = smoothstep(0.81, 0.96, grain(p * 66.) + 0.08 * pores);
    return vec4(0.82 + 0.18 * grain(p * 5.) + 0.06 * pores - 0.68 * spots, 0.00017 * pores, 0.04 * pores, 0.);
  `,
  stoneware: /* glsl */ `
    // The thin glaze ends at the outside and inside of the tapered wall.
    // Leave the handle and the heavy foot as exposed fired clay.
    vec3 q = vRest / finishScale;
    float grit = grain(q * 85.0);
    float footprint = max(length(dFdx(q)), length(dFdy(q)));
    float pore = smoothstep(0.69, 0.91, grain(q * 220.0)) * (1.0 - smoothstep(0.003, 0.009, footprint));
    float radius = length(vRest.xz + vec2(0.5 * (finishDimensions.x - finishDimensions.z), 0.0)) / finishDimensions.z;
    float taper = clamp((p.y + 0.35) / 0.815, 0.0, 1.0);
    float outer = mix(0.478, 0.5, taper) - radius;
    float inner = radius - mix(0.4315, 0.45, taper);
    float rim = min(outer, inner);
    float glaze = smoothstep(-0.006, -0.002, rim) * (1.0 - smoothstep(0.001, 0.006, rim + 0.009 * (grit - 0.5)))
      * smoothstep(-0.37, -0.33, p.y);
    pigment = mix(pigment * vec3(0.64, 0.86, 1.24) * (0.74 + 0.36 * grit - 0.32 * pore),
      outer < inner ? vec3(0.018, 0.029, 0.038) : vec3(0.78, 0.69, 0.55), glaze);
    return vec4(1.0, 0.00072 * grit - 0.00054 * pore, -0.58 * glaze, 0.0);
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
  const interiors: Record<string, string> = { melon: 'flesh', crate: 'crateBreak', mug: 'stoneware' }
  const name = fracture ? interiors[definition.id] ?? 'fracture' : definition.id
  if (definition.id === 'brick') return applyClay(material, definition.size?.factor ?? 1, fracture)
  if (definition.id === 'concrete') return applyConcrete(material, definition.size?.factor ?? 1, fracture)
  if (definition.id === 'tile') return applyGlaze(material, definition.size?.factor ?? 1, fracture)
  if (definition.id === 'soap') return applySoap(material, definition.size?.factor ?? 1, fracture)
  if (definition.id === 'apple') return applyAppleFlesh(material, definition)
  if (name === 'geode') return applyGeodeRind(material, definition.size?.factor ?? 1)
  if (name === 'bulb') return applyLampFinish(material, definition.dimensions)
  if (name === 'mug') return applyMugGlaze(material, definition.dimensions)
  const accents: Record<string, string> = {
    flesh: 'vec3(0.012, 0.004, 0.002)',
    melon: 'vec3(0.12, 0.045, 0.009)',
  }
  const accent = accents[name] ?? 'vec3(0.52, 0.43, 0.25)'
  const finish = finishes[name]
  if (!finish) return
  const { width, height, depth } = definition.dimensions
  const scale = definition.size?.factor ?? 1
  const wood = definition.id === 'crate'

  material.customProgramCacheKey = () => name
  material.onBeforeCompile = (shader) => {
    if (name === 'crate') shader.uniforms.checking = plankChecks(material)
    if (name === 'carton') shader.uniforms.cartonPrint = { value: cartonPrint() }
    shader.uniforms.finishDimensions = { value: [width, height, depth] }
    shader.uniforms.finishScale = { value: scale }
    shader.vertexShader = /* glsl */ `
      attribute vec3 restPosition;
      varying vec3 vRest;
      ${name === 'egg' ? 'varying float vLining;' : ''}
      ${wood ? pineVertex.declare : ''}
      ${name === 'carton' ? cartonVertex.declare : ''}
      ${shader.vertexShader}`.replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vRest = restPosition;
        ${name === 'egg' ? 'vLining = step(dot(normal, restPosition), 0.);' : ''}
        ${wood ? pineVertex.assign : ''}
        ${name === 'carton' ? cartonVertex.assign : ''}
      `)
    shader.fragmentShader = /* glsl */ `
      varying vec3 vRest;
      ${name === 'egg' ? 'varying float vLining;' : ''}
      ${wood ? pineFragment : ''}
      ${name === 'carton' ? cartonFragment : ''}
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
    if (name === 'flesh') shader.fragmentShader = shader.fragmentShader.replace('#include <transmission_fragment>', /* glsl */ `
      // Approximate light scattered across the pulp using the unperturbed
      // face and the local indirect illumination. Leave seeds and rind alone.
      float flesh = (1.0 - finish.w) * (1.0 - smoothstep(0.37, 0.44, length(vRest / finishDimensions)));
      float rim = 1.0 - saturate(dot(geometryNormal, geometryViewDir));
      float scatter = reflectedLight.indirectDiffuse.r * (0.17 + 0.62 * rim * rim);
      totalDiffuse += flesh * scatter * vec3(1.0, 0.115, 0.054);
      totalSpecular *= 1.0 - 0.19 * flesh;
    `)
  }
}
