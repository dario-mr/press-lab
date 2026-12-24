import type { MeshStandardMaterial } from 'three'
import shape from '../assets/models/tile.json'
import { applyMasonry } from './masonryFinish'
import { surfaceNoise } from './surfaceNoise'
import { masonryMaps } from './workpieceAssets'

const { half: [half, top], round, slope, pillow } = shape
const float = (value: number) => value.toFixed(4)

/** Painted tin glaze over clay. The glaze is a layer with a thickness, so chips and breaks cut through it. */
export function applyGlaze(material: MeshStandardMaterial, scale: number, broken: boolean) {
  applyMasonry(material, {
    maps: masonryMaps.tile, key: broken ? 'glazeBreak' : 'glaze', scale,
    declare: /* glsl */ `
      ${surfaceNoise}
      float tileDepth(vec3 q) {
        vec2 e = abs(q.xz) - ${float(half - round)};
        float side = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0) - ${float(round)} + ${float(slope)} * (${float(top)} - q.y);
        return -eased(eased(side, q.y - ${float(top)}, ${float(pillow)}), ${float(-top)} - q.y, 0.008);
      }
    `,
    depth: 'tileDepth',
    shade: /* glsl */ `
      float depth = tileDepth(vMasonry);
      float mid = grain(vMasonry * 24.0 + 8.0);
      Masonry cut = sampleMasonry(breakColor, breakNormal, vMasonry, vec3(0.0), meshNormal, 1.0, 4.0);

      // The dipped glaze ends in an uneven line partway down the sides and thins out towards it.
      float above = vMasonry.y + 0.006 - 0.022 * (grain(vMasonry * 9.0 + 40.0) - 0.5) - 0.012 * (grain(vMasonry * 38.0 + 17.0) - 0.5);
      float thick = 0.005 * (0.85 + 0.3 * mid) * smoothstep(0.0, 0.012, above);
      float soft = max(0.0005, 0.7 * fwidth(depth));
      float glazed = smoothstep(-soft, soft, thick - depth) * smoothstep(0.0, 0.001, above);
      float exposed = smoothstep(0.0022, 0.0036, depth);

      // Dusty where the clay was moulded, with a pale skin where the glaze fused to it.
      vec3 clay = mix(mix(cut.color, vec3(0.6, 0.36, 0.23), 0.35 + 0.2 * mid), cut.color * mix(0.7, 1.0, cut.pores), smoothstep(0.003, 0.008, depth));
      clay = mix(clay, vec3(0.68, 0.47, 0.33), 0.55 * step(0.0, above) * (1.0 - smoothstep(0.0, 0.0045, depth - thick)));
      vec3 white = vec3(0.76, 0.735, 0.66);
      vec3 paint = texture2D(skinColor, vec2(0.5 + vMasonry.x / ${float(2 * half)}, 0.5 - vMasonry.z / ${float(2 * half)})).rgb;
      paint = mix(paint, white * (0.94 + 0.1 * mid), 0.92 * (1.0 - smoothstep(0.022, 0.04, vMasonry.y)));
      paint = mix(paint, vec3(0.62, 0.42, 0.29), 0.5 * (1.0 - smoothstep(0.001, 0.007, above)));
      // The workshop lamps are brighter than daylight.
      diffuseColor.rgb = mix(clay * vec3(0.38, 0.345, 0.34), mix(paint, white * 0.95, exposed) * 0.54, glazed);

      float fresh = exposed;
      vec3 facing = skinDirection(vMasonry);
      // Glaze settles in soft waves.
      vec3 wave = vMasonry * 13.0 + 5.0;
      vec2 e = vec2(0.1, 0.0);
      vec3 ripple = 0.07 * (vec3(grain(wave + e.xyy), grain(wave + e.yxy), grain(wave + e.yyx)) - grain(wave));
      vec3 inner = mix(cut.slope, vec3(0.0), glazed), outer = mix(cut.slope, ripple, glazed);
    `,
    roughness: 'mix(0.92, 0.14 + 0.07 * mid + 0.15 * exposed, glazed)',
  })
}
