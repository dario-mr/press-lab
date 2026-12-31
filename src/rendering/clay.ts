import type { MeshStandardMaterial } from 'three'
import shape from '../assets/models/brick.json'
import { applyMasonry } from './masonryFinish'
import { surfaceNoise } from './surfaceNoise'
import { masonryMaps } from './workpieceAssets'

const { half, bores, bore, ease, lip } = shape
const float = (value: number) => value.toFixed(4)

/**
 * Photographed clay. The depth below the original skin tells fired faces from fresh ones.
 */
export function applyClay(material: MeshStandardMaterial, scale: number, broken: boolean) {
  applyMasonry(material, {
    maps: masonryMaps.brick, key: broken ? 'clayBreak' : 'clay', scale,
    declare: /* glsl */ `
      ${surfaceNoise}
      float boreAxis(float x) {
        return ${float(bores[2])} * clamp(floor(x / ${float(bores[2])} + 0.5), -1.0, 1.0);
      }
      float clayDepth(vec3 q) {
        vec3 e = abs(q) - vec3(${half.map(h => float(h - ease)).join(', ')});
        float box = length(max(e, 0.0)) + min(max(e.x, max(e.y, e.z)), 0.0) - ${float(ease)};
        float hole = ${float(bore)} - length(vec2(q.x - boreAxis(q.x), q.z));
        float h = clamp(0.5 + 0.5 * (box - hole) / ${float(lip)}, 0.0, 1.0);
        return -mix(hole, box, h) - ${float(lip)} * h * (1.0 - h);
      }
      // One angular grain per lattice cell: coverage and a random kind.
      vec2 grog(vec3 p, float soft) {
        p = mat3(0.36, 0.48, -0.8, -0.8, 0.6, 0.0, 0.48, 0.64, 0.6) * p;
        vec3 cell = floor(p);
        vec3 r = vec3(gritHash(cell + 19.0), gritHash(cell + 41.0), gritHash(cell + 83.0));
        float size = 0.07 + 0.3 * r.y * r.y * r.y;
        vec3 v = p - cell - mix(vec3(size), vec3(1.0 - size), r.zxy);
        vec3 a = normalize(r - 0.45), b = normalize(r.yzx - vec3(0.7, 0.2, 0.5));
        float d = max(max(abs(dot(v, a)) * 1.5, abs(dot(v, b))), length(v) * 0.85);
        return vec2(1.0 - smoothstep(size - soft, size + soft, d), gritHash(cell + 7.0));
      }
    `,
    depth: 'clayDepth',
    shade: /* glsl */ `
      // A tile is 250 mm wide.
      float depth = clayDepth(vMasonry);
      Masonry cut = sampleMasonry(breakColor, breakNormal, vMasonry, vec3(0.0), meshNormal, 0.8, 4.0);
      Masonry lumps = sampleMasonry(breakColor, breakNormal, vMasonry, vec3(0.37), meshNormal, 0.27, 4.0);
      float fresh = smoothstep(0.004, 0.0075, depth + 0.0035 * (cut.pores - 1.0) + 0.002 * (lumps.pores - 1.0));
      vec3 facing = normalize(mix(skinDirection(vMasonry), meshNormal, 0.3));
      float bored = length(vec2(vMasonry.x - boreAxis(vMasonry.x), vMasonry.z));
      vec3 jump = step(bored, 0.088) * vec3(0.0, 0.5 + 1.7 * boreAxis(vMasonry.x), 0.4);
      Masonry skin = sampleMasonry(skinColor, skinNormal, vMasonry, jump, facing, 0.8, 8.0);

      // Uneven heat in the kiln: dark flashes, ochre patches and a dull core.
      float cloud = grain(vMasonry * 3.1 + 21.0) * 0.65 + grain(vMasonry * 8.0 + 5.0) * 0.35;
      float flash = smoothstep(0.42, 0.85, cloud + 0.42 * vMasonry.x);
      float ochre = smoothstep(0.5, 0.8, grain(vMasonry * vec3(3.7, 6.0, 3.7) + 47.0));
      vec3 outside = skin.color * vec3(0.98, 0.76, 0.76) * mix(vec3(1.0), vec3(0.46, 0.54, 0.74), 0.85 * flash);
      outside *= mix(vec3(1.0), vec3(1.04, 1.3, 1.25), 0.6 * ochre);
      float core = smoothstep(0.05, 0.12, depth + 0.05 * (grain(vMasonry * 9.0 + 77.0) - 0.5));
      vec3 inside = cut.color * mix(vec3(1.08, 0.76, 0.72), vec3(0.8, 0.66, 0.74), 0.75 * core);
      inside *= mix(1.0, lumps.pores, 0.45) * mix(1.0, cut.pores, 0.3);
      float footprint = max(length(dFdx(vMasonry)), length(dFdy(vMasonry)));
      vec2 stone = grog(vMasonry * 38.0 + 30.0, clamp(footprint * 38.0, 0.04, 0.3));
      vec3 kind = stone.y < 0.3 ? vec3(0.42, 0.4, 0.44) : stone.y < 0.5 ? vec3(0.72, 0.62, 0.62) : vec3(1.15, 1.45, 1.6);
      inside *= mix(vec3(1.0), kind, stone.x * step(stone.y, 0.7) * 0.7);
      // Old chips have dulled. Clean clay shows further in.
      inside *= mix(vec3(0.72, 0.74, 0.8), vec3(1.0), smoothstep(0.01, 0.03, depth));
      ${broken ? /* glsl */ `
        // Pale crushed fines lodge on the shoulders of a break. Keep the
        // deeper pores and the kiln-fired outer face clear of the powder.
        float shoulder = 1.0 - smoothstep(0.012, 0.044, depth);
        float fines = shoulder * smoothstep(0.68, 1.22, cut.pores) * (0.28 + 0.30 * cloud);
        inside = mix(inside, vec3(0.64, 0.30, 0.16) * lumps.pores, fines);
      ` : ''}
      // The workshop lamps are brighter than daylight.
      diffuseColor.rgb = mix(outside, inside, fresh) * 0.42;
      ${broken ? '' : /* glsl */ `
        diffuseColor.rgb *= 1.0 - 0.72 * (1.0 - smoothstep(0.088, 0.094, bored)) * smoothstep(0.0, 0.13, 0.24 - abs(vMasonry.y));
      `}
      vec3 outer = 1.4 * skin.slope, inner = 1.2 * cut.slope + 1.1 * lumps.slope;
    `,
  })
}
