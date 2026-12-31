import { perRenderer } from './perRenderer'
import {
  DepthTexture, HalfFloatType, Light, LinearMipmapLinearFilter, Matrix4, Mesh, MeshDepthMaterial, MeshPhysicalMaterial, ShaderMaterial,
  WebGLRenderTarget, type Camera, type Material, type MeshStandardMaterial, type Object3D, type Scene, type Texture, type WebGLRenderer,
} from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

const viewDistance = /* glsl */ `
  uniform highp sampler2D ambientDepth;
  uniform mat4 ambientLens;
  float distanceAt(ivec2 at) {
    return ambientLens[3][2] / (2.0 * texelFetch(ambientDepth, at, 0).r - 1.0 + ambientLens[2][2]);
  }
`

const quad = {
  depthTest: false, depthWrite: false,
  vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
}

// Ground-truth ambient occlusion (Jimenez et al. 2016). Each slice through the view ray finds how far the scene
// rises on either side. Whatever raises that horizon also replaces the hall's light with its own.
const gather = /* glsl */ `
  uniform sampler2D litScene;
  ${viewDistance}
  const float RADIUS = 0.5;
  const int SLICES = 2;
  const int STEPS = 4;

  ivec2 last;
  vec2 size;
  vec3 viewAt(ivec2 at) {
    at = clamp(at, ivec2(0), last);
    vec2 screen = (vec2(at) + 0.5) / size * 2.0 - 1.0;
    return vec3((screen + ambientLens[2].xy) / vec2(ambientLens[0][0], ambientLens[1][1]), -1.0) * distanceAt(at);
  }
  // The cosine-weighted share of a slice between the view ray and a horizon.
  float arc(float horizon, float tilt) {
    return 0.25 * (cos(tilt) + 2.0 * horizon * sin(tilt) - cos(2.0 * horizon - tilt));
  }

  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy);
    last = textureSize(ambientDepth, 0) - 1;
    size = vec2(last + 1);
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    if (texelFetch(ambientDepth, at, 0).r == 1.0) return;
    vec3 p = viewAt(at);
    float reach = RADIUS * 0.5 * ambientLens[1][1] * size.y / -p.z;
    if (reach < 2.0) return;
    reach = min(reach, 0.2 * size.y);

    // The nearer neighbour on each axis lies on the same face. The border has only one.
    vec3 left = p - viewAt(at - ivec2(1, 0)), right = viewAt(at + ivec2(1, 0)) - p;
    vec3 below = p - viewAt(at - ivec2(0, 1)), above = viewAt(at + ivec2(0, 1)) - p;
    bvec2 start = equal(at, ivec2(0)), end = equal(at, last);
    vec3 normal = normalize(cross(
      end.x || (!start.x && abs(left.z) < abs(right.z)) ? left : right,
      end.y || (!start.y && abs(below.z) < abs(above.z)) ? below : above));
    vec3 eye = normalize(-p);
    // Clear the steps of the depth buffer, or a distant floor would shade itself.
    p -= normal * 0.0006 * p.z;

    // A 4 x 4 pattern, which the blur below averages out exactly.
    float turn = float((((at.x + at.y) & 3) << 2) + (at.x & 3)) / 16.0;
    float shift = (float((at.y - at.x) & 3) + 0.5) / 4.0;
    float open = 0.0, whole = 0.0;
    vec3 bounce = vec3(0.0);
    for (int i = 0; i < SLICES; i++) {
      float angle = PI * (float(i) + turn) / float(SLICES);
      vec3 along = vec3(cos(angle), sin(angle), 0.0);
      vec3 side = along - dot(along, eye) * eye;
      vec3 axis = normalize(cross(side, eye));
      vec3 facing = normal - axis * dot(normal, axis);
      float weight = max(length(facing), 0.0001);
      float tilt = sign(dot(side, facing)) * acos(clamp(dot(facing, eye) / weight, 0.0, 1.0));
      for (int way = -1; way <= 1; way += 2) {
        float direction = float(way);
        float lowest = cos(tilt + direction * PI * 0.5);
        float highest = lowest;
        float visible = arc(direction * acos(lowest), tilt);
        whole += weight * visible;
        for (int j = 0; j < STEPS; j++) {
          float t = (float(j) + shift) / float(STEPS);
          float away = 1.5 + t * t * reach;
          ivec2 there = at + ivec2(round(along.xy * direction * away));
          if (any(lessThan(there, ivec2(0))) || any(greaterThan(there, last))) break;
          vec3 to = viewAt(there) - p;
          float d = length(to);
          // Fade out at the edge of the radius, so nothing pops in.
          float height = mix(lowest, dot(to / d, eye), 1.0 - smoothstep(0.5 * RADIUS, RADIUS, d));
          if (height <= highest) continue;
          highest = height;
          float remaining = arc(direction * acos(min(height, 1.0)), tilt);
          vec4 lit = textureLod(litScene, (vec2(there) + 0.5) / size, max(1.0, log2(away / 6.0)));
          // Highlights reach the eye, not the neighbouring surface.
          bounce += weight * (visible - remaining) * min(lit.rgb / max(lit.a, 0.01), 1.0);
          visible = remaining;
        }
        open += weight * visible;
      }
    }
    // Few slices add up to slightly less than one, even in the open.
    gl_FragColor = vec4(bounce, open) / whole;
  }
`

// Four pixels wide, so it leans to one side. A second pass leans back and clears the grain left beside silhouettes.
const blur = /* glsl */ `
  uniform sampler2D ambientLight;
  uniform int lean;
  ${viewDistance}
  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy), last = textureSize(ambientDepth, 0) - 1;
    // Reciprocal distance is linear across any plane, so follow its slope from the nearer neighbour.
    float here = 1.0 / distanceAt(at);
    vec4 around = 1.0 / vec4(distanceAt(max(at - ivec2(1, 0), 0)), distanceAt(min(at + ivec2(1, 0), last)),
      distanceAt(max(at - ivec2(0, 1), 0)), distanceAt(min(at + ivec2(0, 1), last))) - here;
    vec2 slope = vec2(abs(around.x) < abs(around.y) ? -around.x : around.y, abs(around.z) < abs(around.w) ? -around.z : around.w);
    vec4 sum = vec4(0.0);
    float total = 0.0;
    for (int i = 0; i < 16; i++) {
      ivec2 offset = lean * (ivec2(i & 3, i >> 2) - 1);
      ivec2 there = clamp(at + offset, ivec2(0), last);
      float off = abs(1.0 / distanceAt(there) - here - dot(vec2(offset), slope)) / (here * here);
      float weight = max(0.0, 1.0 - off / 0.03) + 0.0001;
      sum += weight * texelFetch(ambientLight, there, 0);
      total += weight;
    }
    gl_FragColor = sum / total;
  }
`

// Glass, and overlays such as crack lines. The depth override would draw an overlay's bare geometry as a solid panel.
const leavesNoDepth = (material: Material) =>
  !material.depthWrite || (material instanceof MeshPhysicalMaterial && material.transmission > 0)

/** Measures the light around the press and its load before the scene itself is drawn. */
export const ambientPass = perRenderer(gl => {
  // Light bounced off nearby surfaces in rgb, the share of the hall left open in alpha.
  const light = { value: null as Texture | null }
  const depth = { value: null as DepthTexture | null }
  const lens = { value: new Matrix4() }
  const enabled = { value: false }

  const shape = new WebGLRenderTarget(1, 1, { depthTexture: new DepthTexture(1, 1) })
  const lit = new WebGLRenderTarget(1, 1, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter })
  const rough = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false })
  const smooth = rough.clone()
  const material = new MeshDepthMaterial({ colorWrite: false })
  const shared = { ambientDepth: { value: shape.depthTexture }, ambientLens: lens }
  const steps = [
    { target: rough, quad: new FullScreenQuad(new ShaderMaterial({ ...quad, fragmentShader: '#include <common>\n' + gather, uniforms: { ...shared, litScene: { value: lit.texture } } })) },
    { target: smooth, quad: new FullScreenQuad(new ShaderMaterial({ ...quad, fragmentShader: blur, uniforms: { ...shared, ambientLight: { value: rough.texture }, lean: { value: 1 } } })) },
    { target: rough, quad: new FullScreenQuad(new ShaderMaterial({ ...quad, fragmentShader: blur, uniforms: { ...shared, ambientLight: { value: smooth.texture }, lean: { value: -1 } } })) },
  ]
  return {
    uniforms: { ambientLight: light, ambientDepth: depth, ambientLens: lens, ambientEnabled: enabled },
    /** Only `solid` blocks and bounces light, apart from its transparent parts, overlays and `loose` ones. */
    draw(scene: Scene, solid: Object3D[], loose: Object3D[], camera: Camera, width: number, height: number) {
      width = Math.max(1, Math.round(width))
      height = Math.max(1, Math.round(height))
      for (const target of [shape, rough, smooth]) target.setSize(width, height)
      lit.setSize(Math.ceil(width / 3), Math.ceil(height / 3))
      const { background, overrideMaterial } = scene
      const layers = camera.layers.mask
      const shadows = gl.shadowMap.autoUpdate
      const hidden = [...loose, ...scene.children.filter(child => !solid.includes(child) && !(child instanceof Light))].filter(child => child.visible)
      const previous = gl.getRenderTarget()
      // Three builds the render list from the original materials before applying the depth override.
      // Hiding just the clear groups keeps opaque parts of the same mesh (caps, lamp bases).
      const clear: Material[] = []
      for (const child of hidden) child.visible = false
      try {
        for (const group of solid) group.traverseVisible(part => {
          if (!(part instanceof Mesh)) return
          if (Array.isArray(part.material)) {
            for (const layer of part.material) {
              if (layer.visible && leavesNoDepth(layer)) {
                clear.push(layer)
                layer.visible = false
              }
            }
          } else if (leavesNoDepth(part.material)) {
            hidden.push(part)
            part.visible = false
          }
        })
        scene.background = null
        camera.layers.set(0)
        gl.shadowMap.autoUpdate = false
        gl.setRenderTarget(lit)
        gl.render(scene, camera)
        scene.overrideMaterial = material
        gl.setRenderTarget(shape)
        gl.render(scene, camera)
        lens.value.copy(camera.projectionMatrix)
        for (const { target, quad } of steps) {
          gl.setRenderTarget(target)
          quad.render(gl)
        }
      } finally {
        gl.setRenderTarget(previous)
        for (const layer of clear) layer.visible = true
        for (const child of hidden) child.visible = true
        scene.background = background
        scene.overrideMaterial = overrideMaterial
        gl.shadowMap.autoUpdate = shadows
        camera.layers.mask = layers
      }
      light.value = rough.texture
      depth.value = shape.depthTexture
      enabled.value = true
    },
    // Nothing may hold these textures while the next draw resizes them.
    finish() {
      enabled.value = false
      light.value = depth.value = null
    },
    dispose() {
      for (const target of [shape, lit, rough, smooth]) target.dispose()
      for (const { quad } of steps) (quad.material as ShaderMaterial).dispose()
      material.dispose()
    },
  }
})

/** Apply the ambient pass after each surface's existing occlusion. */
export function ambientShade(shader: Parameters<MeshStandardMaterial['onBeforeCompile']>[0], renderer: WebGLRenderer,
  surface: 'press' | 'bed' | 'floor' | 'load', plateShading = '') {
  Object.assign(shader.uniforms, ambientPass(renderer).uniforms)
  const known = { press: 'bakedAO', bed: 'bakedAO', floor: 'foot', load: 'visibility' }[surface]
  const anchor = '#include <aomap_fragment>'
  if (!shader.fragmentShader.includes(anchor)) throw new Error('Missing ambient shading hook')
  shader.fragmentShader = /* glsl */ `
    uniform sampler2D ambientLight;
    uniform bool ambientEnabled;
    ${viewDistance}
    // Interpolate only between pixels at the depth of this surface.
    vec4 lightAround(vec3 p) {
      if (!ambientEnabled) return vec4(0.0, 0.0, 0.0, 1.0);
      ivec2 last = textureSize(ambientDepth, 0) - 1;
      vec2 screen = (p.xy * vec2(ambientLens[0][0], ambientLens[1][1]) / -p.z - ambientLens[2].xy) * 0.5 + 0.5;
      vec2 pixel = screen * vec2(last + 1) - 0.5;
      vec4 sum = vec4(0.0);
      float total = 0.0;
      for (int i = 0; i < 4; i++) {
        ivec2 corner = ivec2(i & 1, i >> 1);
        ivec2 at = clamp(ivec2(floor(pixel)) + corner, ivec2(0), last);
        vec2 near = 1.0 - abs(fract(pixel) - vec2(corner));
        float weight = near.x * near.y * max(0.0, 1.0 - abs(distanceAt(at) + p.z) / 0.05);
        sum += weight * texelFetch(ambientLight, at, 0);
        total += weight;
      }
      return total > 1e-6 ? sum / total : vec4(0.0, 0.0, 0.0, 1.0);
    }
  ` + shader.fragmentShader.replace(anchor, /* glsl */ `
    ${anchor}
    ${plateShading}
    // Clear parts are missing from the depth image. What shows through them is already shaded.
    #ifndef USE_TRANSMISSION
      #ifdef USE_AOMAP
        float bakedAO = ambientOcclusion;
      #else
        float bakedAO = 1.0;
      #endif
      vec4 around = lightAround(-vViewPosition);
      float open = min(1.0, around.a / max(${known}, 0.01));
      reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * open + around.rgb * material.diffuseContribution;
      ${surface === 'bed' ? 'open = min(1.0, open / mirrorVisibility);' : ''}
      // Light from all around only suits a rough surface. Polished steel has its own mirrors.
      reflectedLight.indirectSpecular = around.rgb * material.roughness * EnvironmentBRDF(geometryNormal, geometryViewDir, material.specularColorBlended, material.specularF90, material.roughness)
        + reflectedLight.indirectSpecular * computeSpecularOcclusion(saturate(dot(geometryNormal, geometryViewDir)), open, material.roughness);
    #endif
  `)
}
