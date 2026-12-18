export const surfaceNoise = /* glsl */ `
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
