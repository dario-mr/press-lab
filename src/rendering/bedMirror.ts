import { perRenderer } from './perRenderer'
import { platenHeight } from './plateShade'
import { ambientShade } from './ambientLight'
import { plateHalfDepth, plateHalfWidth } from '../simulation/rig.mjs'
import { Box3, DepthTexture, Frustum, Group, Light, LinearMipmapLinearFilter, Matrix4, type BufferGeometry, type Camera, type Material, type Mesh, type MeshStandardMaterial, type Object3D, type Scene } from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'

let bed: Mesh | undefined

export const bedMirrors = perRenderer(renderer => {
  // Only its camera and image are used. The bed draws the result with its own steel.
  // The bias keeps undersides that lie exactly on the bed. Rounding would otherwise clip them in patches that flicker.
  const mirror = new Reflector(undefined, { textureWidth: 512, textureHeight: 512, multisample: 0, clipBias: 0.0001 })
  mirror.rotation.x = -Math.PI / 2
  mirror.updateMatrixWorld()
  const target = mirror.getRenderTarget()
  const image = target.texture
  target.depthTexture = new DepthTexture(target.width, target.height)
  const depthScale = { value: 0 }
  image.generateMipmaps = true
  image.minFilter = LinearMipmapLinearFilter

  // A second, softer mirror looks down from the moving platen. Only the load
  // enters this image, so neither mirror has to sample itself.
  const platen = new Reflector(undefined, { textureWidth: 256, textureHeight: 256, multisample: 0, clipBias: 0.0001 })
  platen.rotation.x = Math.PI / 2
  const loadImage = platen.getRenderTarget().texture
  loadImage.generateMipmaps = true
  loadImage.minFilter = LinearMipmapLinearFilter
  const loadStrength = { value: 0 }

  const frustum = new Frustum()
  const viewProjection = new Matrix4()
  const underside = new Box3()
  underside.min.set(-plateHalfWidth, 0, -plateHalfDepth)
  underside.max.set(plateHalfWidth, 0, plateHalfDepth)

  function seesPlaten(camera: Camera) {
    underside.min.y = underside.max.y = platenHeight.value
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    return frustum.setFromProjectionMatrix(viewProjection).intersectsBox(underside)
  }

  let reflecting = true

  /** Sets the resolution of the mirror image. At 0 the steel reflects only the hall. */
  function setResolution(size: number) {
    reflecting = size > 0
    target.setSize(size || 1, size || 1)
  }

  /** Draws the mirror image of one group of the scene, seen in the top of the bed. */
  function draw(scene: Scene, camera: Camera, reflected: Object3D, pieces?: Scene | null) {
    loadStrength.value = 0
    if (!reflecting) {
      const previous = renderer.getRenderTarget()
      const alpha = renderer.getClearAlpha()
      try {
        renderer.setRenderTarget(target)
        renderer.setClearAlpha(0)
        renderer.clear()
      } finally {
        renderer.setRenderTarget(previous)
        renderer.setClearAlpha(alpha)
      }
      return
    }
    const { background } = scene
    const hidden: Object3D[] = scene.children.filter(child => child.visible && child !== reflected && !(child instanceof Light))
    // The bed cannot read the image while it is being drawn.
    if (bed?.visible) hidden.push(bed)
    // Left clear, so the steel still reflects the hall between the objects.
    scene.background = null
    for (const child of hidden) child.visible = false
    try {
      // The main render would do this too late, leaving the image a frame behind a turning camera.
      camera.updateMatrixWorld()
      mirror.onBeforeRender(renderer, scene, camera, mirror.geometry, mirror.material as Material, new Group())
      // Reflector uses the bed as its oblique near plane. Depth is height above
      // that plane times the projection scale, divided by clip w.
      const scale = mirror.camera.projectionMatrix.elements[14]
      depthScale.value = scale ? 2 * mirror.camera.position.y / scale : 0
      const gap = platenHeight.value - camera.position.y
      if (target.width >= 512 && pieces?.children.length && platenHeight.value > 0 && gap > 0.01 && seesPlaten(camera)) {
        // At a grazing angle the underside shrinks to a line. Fade it out
        // before the oblique projection becomes singular.
        for (const child of reflected.children) {
          if (child.visible && child !== pieces) {
            hidden.push(child)
            child.visible = false
          }
        }
        platen.position.y = platenHeight.value
        platen.updateMatrixWorld()
        platen.onBeforeRender(renderer, scene, camera, platen.geometry, platen.material as Material, new Group())
        loadStrength.value = 0.44 * Math.min(1, (gap - 0.01) / 0.18)
      }
    } finally {
      for (const child of hidden) child.visible = true
      scene.background = background
    }
  }

  return {
    draw, setResolution, image, target, depthScale, loadImage, loadStrength,
    dispose() {
      mirror.dispose()
      platen.dispose()
    },
  }
})

/** Reflect the load only on the underside, leaving the machined edges alone. */
export function mirrorPlaten(material: MeshStandardMaterial) {
  material.onBeforeCompile = (shader, renderer) => {
    const { loadImage, loadStrength } = bedMirrors(renderer)
    shader.uniforms.loadImage = { value: loadImage }
    shader.uniforms.loadStrength = loadStrength
    shader.vertexShader = 'varying vec4 platenClip; varying float underside;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      platenClip = gl_Position;
      underside = max(-normal.y, 0.0);
    `)
    shader.fragmentShader = /* glsl */ `
      uniform sampler2D loadImage;
      uniform float loadStrength;
      varying vec4 platenClip;
      varying float underside;
    ` + shader.fragmentShader.replace('#include <lights_fragment_end>', /* glsl */ `
      #include <lights_fragment_end>
      if (loadStrength > 0.0 && underside > 0.0) {
        vec2 uv = vec2(-platenClip.x, platenClip.y) / platenClip.w * 0.5 + 0.5;
        vec4 seen = textureLod(loadImage, uv, 1.3 + 3.0 * material.roughness);
        float weight = loadStrength * underside;
        reflectedLight.indirectSpecular *= 1.0 - weight * seen.a;
        reflectedLight.indirectSpecular += weight * seen.rgb *
          EnvironmentBRDF(geometryNormal, geometryViewDir, material.specularColorBlended, material.specularF90, material.roughness);
      }
    `)
  }
}

/** Makes this mesh the mirror: its top, at height 0, shows the objects where they stand in front of the hall. */
export function mirrorBed(mesh: Mesh<BufferGeometry, MeshStandardMaterial>) {
  bed = mesh
  mesh.material.onBeforeCompile = bedReflection
}

const bedReflection: MeshStandardMaterial['onBeforeCompile'] = (shader, renderer) => {
  const { image, target, depthScale } = bedMirrors(renderer)
  ambientShade(shader, renderer, 'bed')
  shader.uniforms.bedImage = { value: image }
  shader.uniforms.bedDepth = { value: target.depthTexture }
  shader.uniforms.depthScale = depthScale
  shader.vertexShader = 'varying vec4 bedClip; varying float bedTop;\n' + shader.vertexShader.replace('#include <project_vertex>', `
    #include <project_vertex>
    bedClip = gl_Position;
    bedTop = position.y;
  `)
  shader.fragmentShader = /* glsl */ `
    uniform sampler2D bedImage, bedDepth;
    uniform float depthScale;
    varying vec4 bedClip;
    varying float bedTop;

    // Filter the blur and contact weights, not the raw depths. At a silhouette
    // adjacent texels can belong to a tiny shard and the distant ram.
    vec2 bedWeights(vec2 uv) {
      vec2 size = vec2(textureSize(bedDepth, 0));
      vec2 pixel = uv * size - 0.5;
      vec2 weights = vec2(0.0);
      for (int i = 0; i < 4; i++) {
        vec2 corner = vec2(i % 2, i / 2);
        vec2 sampleUv = (floor(pixel) + corner + 0.5) / size;
        float ratio = texture2D(bedDepth, sampleUv).r * depthScale;
        vec2 weight = 1.0 - abs(fract(pixel) - corner);
        weights += weight.x * weight.y * (1.0 - smoothstep(vec2(0.0), vec2(0.11, 0.115), ratio * vec2(1.0, bedClip.w)));
      }
      return weights;
    }
  ` + shader.fragmentShader.replace('#include <lights_fragment_end>', /* glsl */ `
    #include <lights_fragment_end>
    // A point on the mirror plane sits at the same place in both views, flipped sideways.
    vec2 bedUv = vec2(-bedClip.x, bedClip.y) / bedClip.w * 0.5 + 0.5;
    // The grinding marks stretch distant reflections, leaving contact edges sharp.
    vec2 weights = bedWeights(bedUv) * textureLod(bedImage, bedUv, 3.0).a;
    float spread = 1.0 - weights.x;
    float lod = mix(0.7, 3.5, spread);
    vec4 seen = vec4(0.0);
    for (int i = -3; i <= 3; i++) {
      vec2 offset = vec2(0.0, (0.001 + 0.007 * spread) * float(i));
      seen += textureLod(bedImage, bedUv + offset, lod) / 7.0;
    }
    float top = step(-0.0005, bedTop);
    float contact = top * seen.a * weights.y;
    seen *= top * mix(0.68, 0.46, spread);
    // The main light stands for a broad lamp, whose glare spreads instead of burning a white patch.
    reflectedLight.directSpecular *= 0.35;
    reflectedLight.indirectSpecular = reflectedLight.indirectSpecular * (1.0 - seen.a) + seen.rgb
      * EnvironmentBRDF(geometryNormal, geometryViewDir, material.specularColorBlended, material.specularF90, material.roughness);
    float mirrorVisibility = 1.0 - 0.78 * contact;
    reflectedLight.indirectSpecular *= mirrorVisibility;
  `)
}
