import type { MeshStandardMaterial, Texture } from 'three'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { depthMap, depthTexture, middle, size, tall } from './apple'
import { applyMasonry } from './masonryFinish'
import { surfaceNoise } from './surfaceNoise'
import { masonryMaps } from './workpieceAssets'

const float = (value: number) => value.toFixed(5)
const vector = (values: number[]) => `vec3(${values.map(float).join(', ')})`
let depths: Texture | undefined

/** Wet flesh around a five-part core. The seed hollows are traced along the view below a flat cut. */
export function applyAppleFlesh(material: MeshStandardMaterial, definition: WorkpieceDefinition) {
  const { width, height, depth } = (definition.size?.definition ?? definition).dimensions
  applyMasonry(material, {
    maps: { ...masonryMaps.apple, peelDepth: depths ??= depthTexture() }, key: 'appleFlesh', scale: definition.size?.factor ?? 1,
    declare: /* glsl */ `
      uniform sampler2D peelDepth;
      ${surfaceNoise}
      // To the model's units: 1 wide, with the height in proportion.
      const vec3 fruit = ${vector(size.map((value, i) => value / [width, height, depth][i]))};
      vec3 fruitPoint(vec3 q) { return q * fruit + ${vector(middle)}; }
      // Unlike smoothstep, also runs downwards.
      float fade(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }

      // As appleDepth in apple.ts.
      float appleDepth(vec3 q) {
        vec3 p = fruitPoint(q);
        float y = p.y / ${float(tall)}, radius = 2.0 * length(p.xz), level = y;
        for (int i = 0; i < 2; i++) {
          float inset = step(0.3, y) * max(0.0, 0.32 - radius) * 0.13;
          float lobe = cos(5.0 * atan(p.z, p.x + inset) + level);
          radius = 2.0 * length(vec2(p.x + inset, p.z)) / (1.0 + 0.014 * lobe);
          level = y - 0.009 * sin(min(1.0, radius) * 3.14159265) * clamp((y - 0.17) / 0.1, 0.0, 1.0) * lobe;
        }
        return textureLod(peelDepth, vec2(radius / ${float(2 * depthMap.radius)},
          (level * ${float(tall)} - ${float(depthMap.bottom)}) / ${float(depthMap.height)}), 0.0).r;
      }

      // Wall of the nearest hollow, negative inside, its seed, and the place on the seed.
      vec2 chamber(vec3 p, out vec3 at) {
        float a = atan(p.z, p.x) - 0.25;
        float sector = floor(a / 1.2566371 + 0.5);
        float turn = a - sector * 1.2566371, r = length(p.xz);
        vec3 c = vec3(r * cos(turn), p.y + 0.012, r * sin(turn));
        float id = mod(sector + 5.0, 5.0), vary = fract(id * 0.618 + 0.21) - 0.5, along = c.y / 0.112;
        // Widest a little below the middle, tapering to both ends.
        float reach = (0.054 + 0.006 * vary) * (1.0 - 0.18 * along);
        float across = (c.x - 0.017 - reach) / reach, q = across * across + along * along;
        float wide = 0.028 * sqrt(max(0.0, 1.0 - q)) * (1.12 - 2.6 * c.x) + 0.0008 * sin(p.y * 70.0 + 40.0 * r);
        float wall = max(abs(c.z) - wide, (sqrt(q) - 1.0) * 0.045);
        // A teardrop, attached by its point at the stem end and lying against one wall.
        float side = id > 1.5 && id < 3.5 ? -1.0 : 1.0;
        vec3 s = vec3(c.x - 0.047 - 0.14 * (c.y - 0.01), c.y - 0.012 - 0.02 * vary, c.z - 0.0085 * side);
        float t = s.y / 0.05, girth = max(0.12, 1.0 - 0.42 * t - 0.12 * t * t);
        at = vec3(s.xy, id);
        return vec2(wall, (length(vec3(s.x / (0.027 * girth), t, s.z / (0.0155 * girth))) - 1.0) * 0.012);
      }
      float solid(vec3 p) { vec3 at; vec2 c = chamber(p, at); return max(c.x, -c.y); }
      vec3 solidSlope(vec3 p) {
        vec2 e = vec2(0.002, 0.0);
        return vec3(solid(p + e.xyy) - solid(p - e.xyy), solid(p + e.yxy) - solid(p - e.yxy), solid(p + e.yyx) - solid(p - e.yyx)) + 1e-7;
      }
      float crumb(vec3 p) { return grain(p * 34.0 + 5.0) + 0.45 * grain(p * 88.0); }
      vec3 seedColor(vec3 at) {
        return mix(vec3(0.050, 0.0135, 0.0055), vec3(0.105, 0.032, 0.011), grain(vec3(at.x * 225.0, at.y * 45.0, at.z * 9.0)));
      }
    `,
    depth: 'appleDepth',
    shade: /* glsl */ `
      vec3 p = fruitPoint(vMasonry);
      float r = length(p.xz), a = atan(p.z, p.x);
      Masonry cell = sampleMasonry(breakNormal, breakNormal, p, vec3(0.0), meshNormal, 4.0, 6.0);
      float cloud = grain(p * 8.0 + 3.0), mid = grain(p * 27.0 + 8.0), fine = grain(p * 110.0);
      // Strands run from the core to the peel.
      float strand = grain(vec3(cos(a) * 28.0, p.y * 34.0, sin(a) * 28.0) + 2.5 * r);
      float glint = smoothstep(1.3, 1.8, cell.pores);
      float into = appleDepth(vMasonry) + 0.0012 * (fine - 0.5);

      vec3 body = mix(vec3(0.91, 0.80, 0.44), vec3(0.94, 0.87, 0.57), fade(0.15, 0.85, 0.75 * cloud + 0.25 * mid));
      body *= 0.95 + 0.08 * strand;
      // Air between the cells scatters white, juice between them reads darker and yellower.
      body *= mix(vec3(0.86, 0.82, 0.66), vec3(1.02, 1.02, 1.04), smoothstep(0.62, 0.98, cell.pores)) * mix(vec3(0.95, 0.93, 0.85), vec3(1.03), fine);
      // Greener under the peel.
      body = mix(body, vec3(0.70, 0.68, 0.27), 0.62 * fade(0.05, 0.006, into + 0.012 * (mid - 0.5)));

      // The core line: ten vascular strands around the ovary, joined at stem and calyx.
      float t = clamp((p.y + 0.40) / 0.67, 0.0, 1.0);
      float edge = 0.225 * pow(max(sin(PI * pow(t, 1.12)), 1e-4), 0.72) * (1.0 + 0.07 * cos(5.0 * (a - 0.25)));
      float off = r - edge + 0.012 * (mid - 0.5) + 0.003 * (fine - 0.5);
      float core = fade(0.012, -0.03, off);
      body *= mix(vec3(1.0), vec3(0.93, 0.945, 0.70), core);
      float bundle = 0.62 + 0.38 * pow(abs(cos(5.0 * (a - 0.25))), 6.0);
      float width = max(0.0038, 0.7 * fwidth(off));
      float line = exp(-off * off / (width * width)) * 0.0038 / width * bundle * fade(0.1, 0.7, grain(p * 20.0 + 31.0));
      body = mix(body, vec3(0.46, 0.48, 0.10), 0.8 * line);

      // Fibrous axis: green below the stalk, brown in the calyx tube.
      float axis = r + 0.007 * (fine - 0.5) + 0.006 * (mid - 0.5);
      float flare = 0.013 + 0.055 * fade(0.13, 0.31, p.y), tube = 0.004 + 0.014 * fade(-0.30, -0.41, p.y);
      body = mix(body, vec3(0.56, 0.52, 0.12), 0.72 * fade(0.075, 0.13, p.y) * fade(flare + 0.022, flare * 0.3, axis));
      body = mix(body, vec3(0.30, 0.17, 0.045), 0.8 * fade(0.23, 0.30, p.y) * fade(0.03, 0.008, axis));
      body = mix(body, vec3(0.58, 0.50, 0.15), 0.75 * fade(-0.115, -0.19, p.y) * fade(tube + 0.034, tube, axis));
      body = mix(body, vec3(0.26, 0.15, 0.05), 0.6 * fade(-0.24, -0.36, p.y) * fade(tube + 0.006, tube - 0.006, axis));

      vec3 at;
      vec2 hollow = chamber(p, at);
      // Parchment around each hollow.
      body = mix(body, vec3(0.55, 0.52, 0.13), 0.85 * fade(0.014, 0.001, hollow.x + 0.004 * (fine - 0.5)));
      // Peel seen edge on, stained slightly inwards. Never thinner than a pixel.
      float rim = clamp(fwidth(into), 0.0045, 0.012);
      body = mix(body, vec3(0.72, 0.36, 0.16), 0.5 * fade(2.2 * rim, 0.8 * rim, into));
      body = mix(body, vec3(0.30, 0.016, 0.012), fade(1.1 * rim, 0.7 * rim, into));

      // Deeper, or the lamps bleach it.
      body = pow(body, vec3(1.36, 1.42, 1.3));
      vec3 facing = meshNormal, inner = vec3(0.0), outer = vec3(0.0);
      float fresh = 0.0, wet = 0.42 - 0.22 * glint - 0.05 * core + 0.1 * (fine - 0.5);
      if (max(hollow.x, -hollow.y) < 0.0) {
        // Trace the hollow.
        vec3 ray = normalize((-vViewPosition * vMasonryToView) * fruit), q = p;
        float far = 0.0;
        for (int i = 0; i < 40; i++) {
          float near = min(-hollow.x, hollow.y);
          if (near < 0.0003 || far > 0.2) break;
          far += max(0.6 * near, 0.0004);
          q = p + ray * far;
          hollow = chamber(q, at);
        }
        float shade = mix(0.2, 1.0, exp(-55.0 * max(0.0, dot(p - q, meshNormal))));
        facing = -normalize(solidSlope(q));
        if (hollow.y < -hollow.x) {
          body = mix(seedColor(at), vec3(0.30, 0.17, 0.07), fade(0.036, 0.047, at.y)) * mix(0.7, 1.0, shade);
          wet = 0.34;
        } else {
          float rib = grain(vec3(q.y * 12.0 + q.x * 5.0, q.y * 45.0 - 150.0 * length(q.xz), at.z * 5.0));
          body = mix(vec3(0.40, 0.36, 0.09), vec3(0.53, 0.48, 0.16), rib) * shade;
          wet = 0.55;
        }
      } else if (hollow.y < 0.0 && hollow.x < 0.0) {
        // Seeds stay whole when the flesh around them breaks.
        facing = normalize(meshNormal - 1.3 * fade(-0.012, 0.0, hollow.y) * normalize(solidSlope(p)));
        body = seedColor(at);
        wet = 0.34;
      } else {
        // Crumbs too small for the mesh.
        vec2 e = vec2(0.004, 0.0);
        vec3 crumbs = vec3(crumb(p + e.xyy), crumb(p + e.yxy), crumb(p + e.yyx)) - crumb(p);
        outer = 0.5 * cell.slope + 0.4 * crumbs;
      }
      // The workshop lamps are brighter than daylight.
      diffuseColor.rgb = body * 0.58;
    `,
    roughness: 'wet',
  })
}
