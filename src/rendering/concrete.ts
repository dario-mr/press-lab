import type { MeshStandardMaterial } from 'three'
import shape from '../assets/models/concrete.json'
import { applyMasonry } from './masonryFinish'
import { surfaceNoise } from './surfaceNoise'
import { masonryMaps } from './workpieceAssets'

const { half, cores, wall, taper, round, ease, lip, recess, flange } = shape
const float = (value: number) => value.toFixed(4)
const center = cores.map(([left, right]) => (left + right) / 2)
const reach = cores.map(([left, right]) => (right - left) / 2)
const web = (cores[0][1] + cores[1][0]) / 2

/** Dry-cast concrete: paste over the stones on every cast face, cores included, and bare stones in a break. */
export function applyConcrete(material: MeshStandardMaterial, scale: number, broken: boolean) {
  applyMasonry(material, {
    maps: masonryMaps.concrete, key: broken ? 'concreteBreak' : 'concrete', scale,
    declare: /* glsl */ `
      ${surfaceNoise}
      float eased(float a, float b, float k) {
        float h = clamp(0.5 + 0.5 * (a - b) / k, 0.0, 1.0);
        return mix(b, a, h) + k * h * (1.0 - h);
      }
      // Distance into the nearer core.
      float coreDepth(vec3 q) {
        vec2 side = q.x < ${float(web)} ? vec2(${float(center[0])}, ${float(reach[0])}) : vec2(${float(center[1])}, ${float(reach[1])});
        float inset = ${float(taper)} * clamp(0.5 + q.y / ${float(2 * half[1])}, 0.0, 1.0) + ${float(round)};
        vec2 e = vec2(abs(q.x - side.x) - side.y, abs(q.z) - ${float(wall)}) + inset;
        return ${float(round)} - length(max(e, 0.0)) - min(max(e.x, e.y), 0.0);
      }
      float concreteDepth(vec3 q) {
        vec3 e = abs(q) - vec3(${half.map(h => float(h - ease)).join(', ')});
        float box = length(max(e, 0.0)) + min(max(e.x, max(e.y, e.z)), 0.0) - ${float(ease)};
        float into = abs(q.x) - ${float(half[0] - recess)};
        float notch = min(into, (${float(flange)} + 0.5 * into - abs(q.z)) * 0.9);
        return -eased(eased(box, coreDepth(q), ${float(lip)}), notch, ${float(lip)});
      }
      // The original surface's own normal keeps its edge against a fresh break crisp.
      vec3 skinDirection(vec3 q) {
        vec2 e = vec2(0.002, 0.0);
        return -normalize(vec3(
          concreteDepth(q + e.xyy) - concreteDepth(q - e.xyy),
          concreteDepth(q + e.yxy) - concreteDepth(q - e.yxy),
          concreteDepth(q + e.yyx) - concreteDepth(q - e.yyx)) + 1e-6);
      }
    `,
    shade: /* glsl */ `
      // A tile is 348 mm wide.
      float depth = concreteDepth(vMasonry);
      Masonry cut = sampleMasonry(breakColor, breakNormal, vMasonry, vec3(0.0), meshNormal, 1.0, 4.0);
      float fresh = smoothstep(0.0045, 0.0085, depth + 0.003 * (cut.pores - 1.0));
      vec3 facing = normalize(mix(skinDirection(vMasonry), meshNormal, 0.3));
      float cored = smoothstep(-0.012, 0.0, coreDepth(vMasonry));
      vec3 jump = step(0.5, cored) * vec3(0.37, 0.0, 0.37);
      Masonry skin = sampleMasonry(skinColor, skinNormal, vMasonry, jump, facing, 1.0, 8.0);

      // Damp and dust vary across the block more slowly than the tile repeats.
      float cloud = grain(vMasonry * 2.7 + 21.0) * 0.6 + grain(vMasonry * 7.0 + 5.0) * 0.4;
      vec3 outside = skin.color * mix(vec3(0.74, 0.79, 0.8), vec3(1.04, 1.08, 1.05), cloud);
      outside *= mix(1.0, skin.pores, 0.8);
      // Squared, so the stones stand out from the paste under the lamps.
      vec3 inside = cut.color * cut.color * vec3(2.25, 2.22, 2.12) * mix(0.55, 1.0, cut.pores);
      // The workshop lamps are brighter than daylight.
      diffuseColor.rgb = mix(outside, inside, fresh) * 0.36;
      ${broken ? '' : /* glsl */ `
        diffuseColor.rgb *= 1.0 - 0.6 * cored * smoothstep(0.0, 0.3, ${float(half[1])} - abs(vMasonry.y));
      `}
      vec3 outer = 5.0 * skin.slope, inner = 4.5 * cut.slope;
    `,
  })
}
