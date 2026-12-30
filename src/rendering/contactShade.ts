import { DepthTexture, Matrix4, MeshDepthMaterial, WebGLRenderTarget, type Camera, type MeshStandardMaterial, type Scene, type WebGLRenderer } from 'three'

// Only workpieces occlude one another. Keep the platen out of the depth image
// so it cannot hide the entire pile from the contact pass as the gap closes.
const depth = { value: null as DepthTexture | null }
const projection = { value: new Matrix4() }
const enabled = { value: false }

export function contactPass() {
  const target = new WebGLRenderTarget(1, 1, { depthTexture: new DepthTexture(1, 1) })
  const material = new MeshDepthMaterial({ colorWrite: false })
  return {
    draw(gl: WebGLRenderer, pieces: Scene, camera: Camera, width: number, height: number) {
      target.setSize(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)))
      const layers = camera.layers.mask
      const shadows = gl.shadowMap.autoUpdate
      try {
        camera.layers.set(0)
        gl.shadowMap.autoUpdate = false
        pieces.overrideMaterial = material
        gl.setRenderTarget(target)
        gl.render(pieces, camera)
      } finally {
        gl.setRenderTarget(null)
        pieces.overrideMaterial = null
        gl.shadowMap.autoUpdate = shadows
        camera.layers.mask = layers
      }
      depth.value = target.depthTexture
      projection.value.copy(camera.projectionMatrix)
      enabled.value = true
    },
    finish() { enabled.value = false },
    dispose() {
      if (depth.value === target.depthTexture) depth.value = null
      target.dispose()
      material.dispose()
    },
  }
}

// Reconstruct neighbouring view positions in a fixed physical radius.
// Ignore distant surfaces, grazing angles and the depth quantization of our own face.
export function contactShade(shader: Parameters<MeshStandardMaterial['onBeforeCompile']>[0]) {
  Object.assign(shader.uniforms, { contactDepth: depth, contactProjection: projection, contactEnabled: enabled })
  shader.fragmentShader = /* glsl */ `
    uniform sampler2D contactDepth;
    uniform mat4 contactProjection;
    uniform bool contactEnabled;
    float contactVisibility(vec3 p, vec3 n) {
      if (!contactEnabled) return 1.0;
      mat4 m = contactProjection;
      vec2 scale = vec2(m[0][0], m[1][1]);
      vec2 center = p.xy / -p.z;
      float blocked = 0.0;
      for (int i = 0; i < 12; i++) {
        float angle = 2.399963 * float(i);
        vec2 ray = center + vec2(cos(angle), sin(angle)) * (0.008 + 0.006 * float(i)) / -p.z;
        vec2 uv = (ray * scale - m[2].xy) * 0.5 + 0.5;
        if (any(greaterThan(abs(uv - 0.5), vec2(0.5)))) continue;
        float z = m[3][2] / (2.0 * texture2D(contactDepth, uv).r - 1.0 + m[2][2]);
        vec3 delta = vec3(ray, -1.0) * z - p;
        float d = length(delta);
        blocked += max(dot(n, delta) - 0.003, 0.0) / max(d, 0.001) * (1.0 - smoothstep(0.025, 0.13, d));
      }
      return 1.0 - min(0.65, blocked * 0.15);
    }
  ` + shader.fragmentShader.replace('#include <aomap_fragment>', `
    #include <aomap_fragment>
    float nearby = contactVisibility(-vViewPosition, geometryNormal);
    reflectedLight.indirectDiffuse *= nearby;
    reflectedLight.indirectSpecular *= nearby;
  `)
}
