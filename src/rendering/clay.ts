import type { MeshStandardMaterial } from 'three'
import shape from '../assets/models/brick.json'
import { surfaceNoise } from './surfaceNoise'
import { clayMaps } from './workpieceAssets'

const { half, bores, bore, ease, lip } = shape
const float = (value: number) => value.toFixed(4)

/**
 * Projects photographed clay onto the brick in its rest frame, so the surface carries over when
 * it breaks. The depth below the original skin tells fired faces from fresh ones.
 */
export function applyClay(material: MeshStandardMaterial, scale: number, broken: boolean) {
  material.customProgramCacheKey = () => broken ? 'clayBreak' : 'clay'
  material.onBeforeCompile = shader => {
    for (const [name, value] of Object.entries(clayMaps)) shader.uniforms[name] = { value }
    shader.uniforms.clayScale = { value: scale }
    const varyings = /* glsl */ `
      varying vec3 vClay;
      varying vec3 vClayNormal;
      varying mat3 vClayToView;
    `
    shader.vertexShader = varyings + /* glsl */ `
      attribute vec3 restPosition;
      uniform float clayScale;
    ` + shader.vertexShader.replace('#include <begin_vertex>', /* glsl */ `
      #include <begin_vertex>
      vClay = restPosition / clayScale;
      vClayNormal = normal;
      vClayToView = normalMatrix;
      #ifdef USE_BATCHING
        vClayToView *= mat3(batchingMatrix);
      #endif
    `)
    shader.fragmentShader = varyings + /* glsl */ `
      uniform sampler2D skinColor;
      uniform sampler2D skinNormal;
      uniform sampler2D breakColor;
      uniform sampler2D breakNormal;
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
      // The original surface's own normal keeps its edge against a fresh break crisp.
      vec3 skinDirection(vec3 q) {
        vec2 e = vec2(0.002, 0.0);
        return -normalize(vec3(
          clayDepth(q + e.xyy) - clayDepth(q - e.xyy),
          clayDepth(q + e.yxy) - clayDepth(q - e.yxy),
          clayDepth(q + e.yyx) - clayDepth(q - e.yyx)) + 1e-6);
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
      struct Clay { vec3 color; vec3 slope; float pores; };
      // A tile is 250 mm wide. Opposite faces and bores show different parts of it, so the
      // texture filter needs gradients from before that jump.
      Clay sampleClay(sampler2D colors, sampler2D normals, vec3 q, vec3 jump, vec3 n, float tile, float sharpness) {
        vec3 w = pow(abs(n), vec3(sharpness));
        w /= w.x + w.y + w.z;
        vec3 side = sign(n), dx = dFdx(q) * tile, dy = dFdy(q) * tile;
        q += jump;
        vec2 x = q.zy * tile + vec2(0.31, 0.17) + 0.23 * side.x;
        vec2 y = q.xz * tile + vec2(0.62, 0.55) + 0.29 * side.y;
        vec2 z = q.xy * tile + vec2(0.08, 0.71) + 0.21 * side.z;
        vec3 a = textureGrad(normals, x, dx.zy, dy.zy).rgb, b = textureGrad(normals, y, dx.xz, dy.xz).rgb, c = textureGrad(normals, z, dx.xy, dy.xy).rgb;
        return Clay(
          textureGrad(colors, x, dx.zy, dy.zy).rgb * w.x + textureGrad(colors, y, dx.xz, dy.xz).rgb * w.y + textureGrad(colors, z, dx.xy, dy.xy).rgb * w.z,
          vec3(0.0, a.yx * 2.0 - 1.0) * w.x + vec3(b.x * 2.0 - 1.0, 0.0, b.y * 2.0 - 1.0) * w.y
            + vec3(c.xy * 2.0 - 1.0, 0.0) * w.z,
          2.0 * (a.b * w.x + b.b * w.y + c.b * w.z));
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', /* glsl */ `
      vec3 meshNormal = normalize(vClayNormal);
      float depth = clayDepth(vClay);
      Clay cut = sampleClay(breakColor, breakNormal, vClay, vec3(0.0), meshNormal, 0.8, 4.0);
      Clay lumps = sampleClay(breakColor, breakNormal, vClay, vec3(0.37), meshNormal, 0.27, 4.0);
      float fresh = smoothstep(0.004, 0.0075, depth + 0.0035 * (cut.pores - 1.0) + 0.002 * (lumps.pores - 1.0));
      vec3 fired = normalize(mix(skinDirection(vClay), meshNormal, 0.3));
      float bored = length(vec2(vClay.x - boreAxis(vClay.x), vClay.z));
      vec3 jump = step(bored, 0.088) * vec3(0.0, 0.5 + 1.7 * boreAxis(vClay.x), 0.4);
      Clay skin = sampleClay(skinColor, skinNormal, vClay, jump, fired, 0.8, 8.0);

      // Uneven heat in the kiln: dark flashes, ochre patches and a dull core.
      float cloud = grain(vClay * 3.1 + 21.0) * 0.65 + grain(vClay * 8.0 + 5.0) * 0.35;
      float flash = smoothstep(0.42, 0.85, cloud + 0.42 * vClay.x);
      float ochre = smoothstep(0.5, 0.8, grain(vClay * vec3(3.7, 6.0, 3.7) + 47.0));
      vec3 outside = skin.color * vec3(0.98, 0.76, 0.76) * mix(vec3(1.0), vec3(0.46, 0.54, 0.74), 0.85 * flash);
      outside *= mix(vec3(1.0), vec3(1.04, 1.3, 1.25), 0.6 * ochre);
      float core = smoothstep(0.05, 0.12, depth + 0.05 * (grain(vClay * 9.0 + 77.0) - 0.5));
      vec3 inside = cut.color * mix(vec3(1.08, 0.76, 0.72), vec3(0.8, 0.66, 0.74), 0.75 * core);
      inside *= mix(1.0, lumps.pores, 0.45) * mix(1.0, cut.pores, 0.3);
      float footprint = max(length(dFdx(vClay)), length(dFdy(vClay)));
      vec2 stone = grog(vClay * 38.0 + 30.0, clamp(footprint * 38.0, 0.04, 0.3));
      vec3 kind = stone.y < 0.3 ? vec3(0.42, 0.4, 0.44) : stone.y < 0.5 ? vec3(0.72, 0.62, 0.62) : vec3(1.15, 1.45, 1.6);
      inside *= mix(vec3(1.0), kind, stone.x * step(stone.y, 0.7) * 0.7);
      // Old chips have dulled. Clean clay shows further in.
      inside *= mix(vec3(0.72, 0.74, 0.8), vec3(1.0), smoothstep(0.01, 0.03, depth));
      // The workshop lamps are brighter than daylight.
      diffuseColor.rgb = mix(outside, inside, fresh) * 0.42;
      ${broken ? '' : /* glsl */ `
        diffuseColor.rgb *= 1.0 - 0.72 * (1.0 - smoothstep(0.088, 0.094, bored)) * smoothstep(0.0, 0.13, 0.24 - abs(vClay.y));
      `}
    `).replace('#include <normal_fragment_maps>', /* glsl */ `
      vec3 clayNormal = normalize(mix(fired, meshNormal, fresh));
      vec3 slope = mix(1.4 * skin.slope, 1.2 * cut.slope + 1.1 * lumps.slope, fresh);
      normal = normalize(vClayToView * (clayNormal - slope + clayNormal * dot(slope, clayNormal)));
    `)
  }
}
