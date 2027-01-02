import { ShaderChunk } from 'three'

/** The box in front of the main light that casts shadows. */
export const shadowBox = { half: 3.5, near: 0.5, far: 18 }

// Half the lamp's width over its distance: how fast a shadow blurs away from what casts it.
const lamp = 0.05
// The furthest a shadow falls inside the box: from the top of the press to the floor.
const longest = 5
const depth = shadowBox.far - shadowBox.near
const width = shadowBox.half * 2

const softShadow = /* glsl */ `
  // An even edge, one pixel of the map wide.
  float plainShadow(sampler2D map, vec3 at, float texel) {
    vec2 pixel = at.xy / texel - 0.5;
    vec2 near = (floor(pixel) + 0.5) * texel, far = near + texel, part = fract(pixel);
    vec4 light = step(at.zzzz, vec4(texture2D(map, near).r, texture2D(map, vec2(far.x, near.y)).r,
      texture2D(map, vec2(near.x, far.y)).r, texture2D(map, far).r));
    vec2 row = mix(light.xz, light.yw, part.x);
    return mix(row.x, row.y, part.y);
  }

  vec2 spiral(int i, float turn) {
    float angle = float(i) * 2.399963 + turn;
    return vec2(cos(angle), sin(angle));
  }

  // The shadow of a broad lamp is sharp where an object stands and softer the further it falls.
  float softShadow(sampler2D map, vec3 at, float texel) {
    // A sloping surface comes closer to the lamp under some samples. Follow it, or it would shade itself.
    vec3 dx = dFdx(at), dy = dFdy(at);
    float area = dx.x * dy.y - dx.y * dy.x;
    vec2 slope = abs(area) < 1e-14 ? vec2(0.0) : clamp(vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / area, -2.0, 2.0);
    float turn = 6.283185 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

    // Look for casters mostly close by, starting right here, so that no small one is missed.
    float gap = 0.0, found = 0.0;
    for (int i = 0; i < 12; i++) {
      vec2 aside = spiral(i, turn) * float(i) / 11.0 * ${(lamp * longest / width).toFixed(5)};
      float closer = at.z + dot(aside, slope) - texture2D(map, at.xy + aside).r;
      if (closer > 0.0) { gap += closer; found++; }
    }
    if (found == 0.0) return 1.0;

    float blur = max(gap / found * ${(lamp * depth / width).toFixed(5)}, texel);
    float light = 0.0;
    for (int i = 0; i < 16; i++) {
      vec2 aside = spiral(i, turn) * sqrt((float(i) + 0.5) / 16.0) * blur;
      light += step(at.z + dot(aside, slope), texture2D(map, at.xy + aside).r) / 16.0;
    }
    return light;
  }
`

/**
 * Every shadow is drawn this way. It needs basic shadow maps, the only kind that tells a shader how far away the caster is.
 * They ignore the light's radius, so 0 asks for plain shadows. Three's own plain kind would leave programs of the other kind
 * on materials outside the scene, such as a press head that isn't fitted.
 */
const hardShadow = 'shadow = step( shadowCoord.z, depth );'
if (!ShaderChunk.shadowmap_pars_fragment.includes(hardShadow)) throw new Error('three.js has changed its basic shadows')
ShaderChunk.shadowmap_pars_fragment = `#ifdef USE_SHADOWMAP\n${softShadow}\n#endif\n`
  + ShaderChunk.shadowmap_pars_fragment.replace(hardShadow, /* glsl */ `
    // Only High has an area light, and its shadows are always soft. Even a branch that is never taken would slow it down.
    #if NUM_RECT_AREA_LIGHTS == 0
      if (shadowRadius == 0.0) shadow = plainShadow(shadowMap, shadowCoord.xyz, 1.0 / shadowMapSize.x);
      else
    #endif
    shadow = softShadow(shadowMap, shadowCoord.xyz, 1.0 / shadowMapSize.x);
  `)
