import {
  Color, ImageBitmapLoader, Mesh, MeshBasicMaterial, MeshStandardMaterial, MirroredRepeatWrapping, PlaneGeometry, PMREMGenerator, Scene,
  SRGBColorSpace, Texture, type Group, type WebGLRenderer,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import hallUrl from '../assets/models/hall.glb?url'
import floorLightUrl from '../assets/textures/floor-light.webp'
import floorUrl from '../assets/textures/floor.webp'
import wallsUrl from '../assets/textures/hall.webp'
import { ambientShade } from './ambientLight'
import { defocus, focusDistance, viewportHeight } from './hallFocus'
import type { Quality } from './quality'
import { floorY } from '../simulation/rig.mjs'

// From scripts/preview/workshop.py: half the width of the hall, one bay between columns, the lamps' height.
const half = 32.6
const bay = half * 2 / 5
const lampY = floorY + 13.7
// Brings the light of the Blender scene to the exposure and tone curve of the game.
const exposure = 0.7
// Lower quality levels soften just the wall atlas without an extra render target.
export const hallDefocus = { value: 0 }
export const dustTime = { value: 0 }

// Back-project along the daylight to the left clerestory. Coordinates are relative
// to the centre of its rearmost bay and the bottom of the glass.
const clerestory = /* glsl */ `
  vec2 windowAt(vec3 point) {
    return vec2(-point.z - ${(2 * bay).toFixed(2)}, point.y - (${floorY.toFixed(2)}) - 8.8)
      + (point.x + ${half.toFixed(2)}) * vec2(0.48, 0.36);
  }
`

// A single draw of suspended dust in the shaft. Only simulation ticks move it.
export const dustVertex = /* glsl */ `
  uniform float seconds;
  varying float intensity;
  ${clerestory}
  void main() {
    float phase = position.x * 17.0 + position.z;
    vec3 at = position + 0.24 * sin(vec3(0.44, 0.62, 0.35) * seconds + phase * vec3(1., 3., 5.));
    vec2 edge = abs(windowAt(at) - vec2(0., 1.7));
    vec2 lit = 1. - smoothstep(vec2(5., 1.1), vec2(6.2, 1.7), edge);
    vec4 view = modelViewMatrix * vec4(at, 1.);
    gl_Position = projectionMatrix * view;
    gl_PointSize = clamp((48. + 22. * cos(phase)) / max(1., -view.z), 1., 6.);
    intensity = lit.x * lit.y * smoothstep(1., 5., -view.z) * (0.32 + 0.2 * sin(phase + seconds));
  }
`
export const dustFragment = /* glsl */ `
  varying float intensity;
  void main() {
    float fade = 1. - smoothstep(0., 0.5, length(gl_PointCoord - 0.5));
    gl_FragColor = vec4(1., 0.93, 0.78, intensity * fade);
  }
`


async function picture(url: string, options: ImageBitmapOptions = {}) {
  const loader = new ImageBitmapLoader().setOptions({ premultiplyAlpha: 'none', ...options })
  const texture = new Texture(await loader.loadAsync(url))
  texture.colorSpace = SRGBColorSpace
  texture.flipY = false
  texture.anisotropy = 8
  texture.needsUpdate = true
  return texture
}

let loading: Promise<{ hall: Group; floor: Mesh<PlaneGeometry, MeshStandardMaterial> }> | undefined

/** The workshop from scripts/preview/workshop.py. Its light is baked in, apart from what moves on the floor. */
export function loadHall() {
  // A phone shows too few pixels to need the full picture, which takes 85 MB of its memory.
  const small: ImageBitmapOptions = { resizeWidth: 2048, resizeHeight: 2048, resizeQuality: 'high' }
  return loading ??= Promise.all([
    new GLTFLoader().loadAsync(hallUrl),
    picture(wallsUrl, Math.min(screen.width, screen.height) < 720 ? small : {}),
    picture(floorUrl, { imageOrientation: 'flipY' }),
    picture(floorLightUrl, { imageOrientation: 'flipY' }),
  ]).then(([{ scene: hall }, walls, slab, light]) => {
    // The picture has been through Blender's tone curve already.
    const baked = new MeshBasicMaterial({ map: walls, toneMapped: false })
    baked.onBeforeCompile = shader => {
      shader.uniforms.hallDefocus = hallDefocus
      shader.fragmentShader = 'uniform float hallDefocus;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
        diffuseColor *= texture2D(map, vMapUv, hallDefocus);
        // Perspective depth in hall units. Keep the nearer service stations distinct.
        float haze = 0.115 * smoothstep(12., 49., 1. / gl_FragCoord.w);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.22, 0.29, 0.36), haze);
      `)
    }
    hall.traverse(part => {
      if (!(part instanceof Mesh)) return
      const { emissive, emissiveIntensity }: MeshStandardMaterial = part.material
      part.material = part.name === 'hall' ? baked : new MeshBasicMaterial({ color: emissive.multiplyScalar(emissiveIntensity * exposure), toneMapped: false })
      part.raycast = () => {}
    })
    slab.wrapS = slab.wrapT = MirroredRepeatWrapping
    return { hall, floor: concreteFloor(slab, light) }
  })
}

/** Compiled in, because a loop that can change its length costs High over a millisecond a frame. */
export function detailFloor(floor: Mesh<PlaneGeometry, MeshStandardMaterial>, { lampPoints, rays }: Quality['floor']) {
  Object.assign(floor.material.defines!, { LAMP_POINTS: lampPoints, FLOOR_RAYS: rays })
  floor.material.needsUpdate = true
}

/** Captures the hall for the floor to reflect. Its lamps are left out, since the floor draws those itself. */
export function reflectInFloor(renderer: WebGLRenderer, hall: Group, floor: Mesh<PlaneGeometry, MeshStandardMaterial>) {
  const scene = new Scene()
  scene.background = new Color(0.05, 0.053, 0.055)
  const copy = hall.clone()
  copy.getObjectByName('Lamp')!.visible = false
  scene.add(copy)
  const generator = new PMREMGenerator(renderer)
  const target = generator.fromScene(scene, 0, 0.1, 100)
  generator.dispose()
  floor.material.envMap = target.texture
  floor.material.needsUpdate = true
  return target
}

function concreteFloor(slab: Texture, light: Texture) {
  const material = new MeshStandardMaterial()
  material.onBeforeCompile = (shader, renderer) => {
    shader.uniforms.slabMap = { value: slab }
    shader.uniforms.focusDistance = focusDistance
    shader.uniforms.viewportHeight = viewportHeight
    shader.uniforms.floorLight = { value: light }
    shader.vertexShader = 'varying vec2 floorAt;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nfloorAt = position.xy;')
    shader.fragmentShader = floorFunctions + shader.fragmentShader
      .replace('#include <map_fragment>', floorColor)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = floorRoughness;')
      .replace('#include <lights_fragment_end>', floorShine)
    ambientShade(shader, renderer, 'floor')
  }
  const floor = new Mesh(new PlaneGeometry(half * 2, half * 2), material)
  floor.rotation.x = -Math.PI / 2
  floor.position.y = floorY
  floor.receiveShadow = true
  floor.raycast = () => {}
  return floor
}

const floorFunctions = /* glsl */ `
  ${defocus}
  ${clerestory}
  uniform float viewportHeight;
  uniform sampler2D slabMap; // roughness, shade, stains
  uniform sampler2D floorLight; // light of the hall, light of the lamp over the press, broad shade
  varying vec2 floorAt;
  const float SLAB = ${(bay / 2).toFixed(4)};
`

const floorColor = /* glsl */ `
  vec2 p = floorAt;
  vec3 baked = texture2D(floorLight, p / ${(half * 2).toFixed(4)} + 0.5).rgb;

  // Every slab is the same pour, turned or mirrored. Gradients of the whole floor keep its edges sharp.
  vec2 slab = floor(p / SLAB + 0.5);
  float pick = slab == vec2(0.0) ? 0.0 : fract(sin(dot(slab, vec2(12.99, 78.23))) * 43758.55);
  mat2 turn = pick < 0.5 ? mat2(1.0, 0.0, 0.0, 1.0) : mat2(0.0, 1.0, 1.0, 0.0);
  turn[0] *= fract(pick * 2.0) < 0.5 ? 1.0 : -1.0;
  turn[1] *= fract(pick * 4.0) < 0.5 ? 1.0 : -1.0;
  // Broaden the footprint of the distant floor grain and painted seams
  // without blurring the press or the shadows at its feet.
  float floorBlur = blurRadius(gl_FragCoord.w) * viewportHeight;
  float filterWidth = sqrt(1.0 + min(16.0, floorBlur * floorBlur));
  vec3 pour = textureGrad(slabMap, turn * (p / SLAB - slab) + 0.5, turn * dFdx(p) * filterWidth / SLAB, turn * dFdy(p) * filterWidth / SLAB).rgb;
  float shade = pour.g * (0.75 + 0.5 * baked.b) * (1.0 - 0.16 * fract(pick * 8.0));
  // The same picture again, much smaller, keeps the grain sharp up close.
  shade *= clamp(texture2D(slabMap, p / 1.3, log2(filterWidth)).g / textureLod(slabMap, p / 1.3, 5.0).g, 0.6, 1.5);
  diffuseColor.rgb = shade * vec3(0.93, 1.05, 1.12);

  // Oil and water have dried where people work, and dirt gathers along the saw cuts.
  float away = length(p);
  vec2 cuts = (0.5 - abs(p / SLAB - slab)) * SLAB;
  float cut = min(cuts.x, cuts.y);
  float grime = 0.5 * smoothstep(0.24, 0.0, cut + pour.g * 0.7);
  float stain = pour.b * (0.18 + 0.5 * smoothstep(9.0, 1.5, away));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.036, 0.034, 0.031), 0.75 * max(grime, stain));
  vec2 aa = max(filterWidth * fwidth(p), vec2(0.0001));
  vec2 seams = (1.0 - smoothstep(vec2(0.0), aa + 0.008, cuts - 0.008)) * min(vec2(1.0), 0.03 / aa);
  float seam = max(seams.x, seams.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.018), 0.85 * seam);

  // The painted outline of the press's cell, scuffed through to the slab.
  vec2 edge = abs(p) - vec2(2.15, 1.74);
  float d = max(edge.x, edge.y);
  float width = max(filterWidth * fwidth(d), 0.002);
  float line = 1.0 - smoothstep(0.049 - width * 0.5, 0.049 + width * 0.5, abs(d));
  float wear = texture2D(slabMap, p * 0.41).g / textureLod(slabMap, p * 0.1, 5.0).g;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.52, 0.29, 0.035), line * (0.08 + 0.85 * smoothstep(0.84, 0.93, wear)));

  // Faded white edges of the loading aisle with a gap at the cross aisle.
  float lane = abs(abs(p.x) - 8.7);
  float stripe = 1.0 - smoothstep(0.06 - aa.x, 0.06 + aa.x, lane);
  float run = smoothstep(3.9, 3.95, abs(p.y)) * (1.0 - smoothstep(18.9, 19.0, abs(p.y)));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.52, 0.51, 0.44), stripe * run * smoothstep(0.89, 1.07, wear) * 0.68);

  float floorRoughness = pour.r + 0.4 * max(seam, grime);
  // The press stands in its own shade.
  float foot = 0.42 + 0.58 * smoothstep(0.0, 0.34, length(max(abs(p - vec2(0.0, 0.04)) - vec2(1.53, 1.07), 0.0)));
`

const floorShine = /* glsl */ `
  // The hall's own light is baked, and the lamp over the press only reaches the floor around it.
  // Their strengths are matched to the renders by measuring both on screen.
  reflectedLight.directDiffuse *= foot * baked.g * 2.3;
  reflectedLight.indirectDiffuse = diffuseColor.rgb * vec3(1.03, 1.0, 0.94) * foot * baked.r * ${(1.5 * exposure).toFixed(2)};

  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 here = vec3(p.x, ${floorY.toFixed(2)}, -p.y);
  // Soft projection of six panes and the transom through dusty glass.
  vec2 windowUV = windowAt(here);
  vec2 pane = 1.0 - smoothstep(vec2(5.45, 1.38), vec2(6.7, 2.02), abs(windowUV - vec2(0., 1.7)));
  float bar = abs(mod(windowUV.x + 1.02, 2.04) - 1.02);
  float sun = pane.x * pane.y * (0.60 + 0.40 * smoothstep(0., 0.53, bar))
    * (0.67 + 0.33 * smoothstep(0., 0.31, abs(windowUV.y - 2.11)));
  reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(1.54, 1.33, 1.02) * sun;
  vec3 eye = inverseTransformDirection(geometryViewDir, viewMatrix);
  float alpha = material.roughness * material.roughness, a2 = alpha * alpha;
  float nv = max(eye.y, 0.001);

  // Walls, windows and roof, met where the ray leaves the hall. Tilted copies draw the image out towards the eye.
  vec3 towards = vec3(normalize(eye.xz + 0.0001), 0.0).xzy;
  // Between polished and dull spots the captured image would jump from one blur to the next, so it hardly varies.
  float blur = 0.24 + 0.25 * material.roughness;
  vec3 seen = vec3(0.0);
  for (int i = -FLOOR_RAYS / 2; i <= FLOOR_RAYS / 2; i++) {
    vec3 ray = reflect(-eye, normalize(up + towards * alpha * float(i)));
    ray.y = max(ray.y, 0.002);
    vec3 exits = (sign(ray) * vec3(${half.toFixed(2)}, 0.0, ${half.toFixed(2)}) + vec3(0.0, ${(floorY + 16.7).toFixed(2)}, 0.0) - here) / ray;
    seen += textureCubeUV(envMap, normalize(here + ray * min(exits.x, min(exits.y, exits.z))), blur).rgb / float(FLOOR_RAYS);
  }
  seen *= EnvironmentBRDF(geometryNormal, geometryViewDir, material.specularColorBlended, material.specularF90, material.roughness);

  // The hanging lamps, each as up to three points along its length, the middle one first. Their glare stretches over the floor, which a blurred image cannot do.
  float glare = 0.0;
  for (int point = 0; point < LAMP_POINTS; point++) for (int row = -2; row <= 2; row++) for (int column = -1; column <= 1; column++) {
    vec3 to = vec3(float(column) * ${bay.toFixed(3)}, ${lampY.toFixed(2)}, float(row) * ${bay.toFixed(3)} + float((point + 1) % 3 - 1) * 1.13) - here;
    float reach = dot(to, to);
    to /= sqrt(reach);
    vec3 middle = normalize(to + eye);
    float spread = middle.y * middle.y * (a2 - 1.0) + 1.0;
    float shadowing = 0.5 / (to.y * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(to.y * to.y * (1.0 - a2) + a2));
    float fresnel = 0.04 + 0.96 * pow(1.0 - dot(middle, eye), 5.0);
    glare += a2 / (PI * spread * spread) * shadowing * fresnel * to.y * to.y / reach;
  }
  glare *= 3.0 / float(LAMP_POINTS);

  // The press hides part of the hall, more softly the further its image spreads.
  vec2 along = -normalize(eye.xz + 0.0001);
  float ahead = max(-dot(here.xz, along), 0.0);
  float soft = 0.2 + 2.0 * alpha * ahead;
  float aside = abs(here.x * along.y - here.z * along.x) - 1.4 * abs(along.y) - 0.6 * abs(along.x);
  float above = here.y + eye.y / length(eye.xz + 0.0001) * ahead - 2.4;
  float hidden = 0.6 * smoothstep(0.0, 1.0, ahead) * smoothstep(soft, -soft, aside) * smoothstep(soft, -soft, above);
  reflectedLight.directSpecular = vec3(0.0);
  reflectedLight.indirectSpecular = foot * (1.0 - hidden) * (seen + glare * vec3(1.0, 0.86, 0.68) * ${(120 * 3.4 * 0.62 / 3 * exposure).toFixed(1)});
`
