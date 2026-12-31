import {
  DepthTexture, LinearMipmapLinearFilter, Matrix4, Mesh, PlaneGeometry, Scene, ShaderMaterial,
  SRGBColorSpace, WebGLRenderTarget, type Camera, type Group, type WebGLRenderer,
} from 'three'

// Radius in screen pixels depends on the difference in reciprocal depths.
// Only the far side of the focus plane softens. The press never enters this image.
export const viewportHeight = { value: 0 }
export const focusDistance = { value: 8 }
export const defocus = /* glsl */ `
  uniform float focusDistance;
  float blurRadius(float inverseDepth) {
    return min(0.0045, 0.008 * max(0.0, 1.0 / focusDistance - inverseDepth));
  }
`

/** Keep the static hall out of the per-frame blur input. Only a change of
 * viewpoint or viewport needs a fresh image, including the depth of the props. */
export function hallBackdrop(hall: Group) {
  const room = new Scene()
  room.add(hall.clone())
  const target = new WebGLRenderTarget(1, 1, {
    depthTexture: new DepthTexture(1, 1), colorSpace: SRGBColorSpace,
    generateMipmaps: true, minFilter: LinearMipmapLinearFilter,
  })
  const material = new ShaderMaterial({
    toneMapped: false,
    uniforms: { focusDistance, picture: { value: target.texture }, depth: { value: target.depthTexture } },
    vertexShader: /* glsl */ `
      varying vec2 at;
      void main() {
        at = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D picture, depth;
      uniform mat4 projectionMatrix;
      varying vec2 at;
      ${defocus}
      void main() {
        float z = texture2D(depth, at).x;
        if (z >= 1.0) discard;
        // Restore the original depth so the live floor, dust and distant fragments
        // still pass in front of (or behind) benches and other equipment.
        gl_FragDepth = z;
        float inverseDepth = (2.0 * z - 1.0 + projectionMatrix[2][2]) / projectionMatrix[3][2];
        vec2 size = vec2(textureSize(picture, 0));
        float radius = blurRadius(inverseDepth) * size.y;
        float lod = log2(max(1.0, radius));
        vec2 stepUV = 0.56 * radius / size;
        vec4 color = textureLod(picture, at, lod);
        color += textureLod(picture, at + vec2(stepUV.x, 0.), lod);
        color += textureLod(picture, at - vec2(stepUV.x, 0.), lod);
        color += textureLod(picture, at + vec2(0., stepUV.y), lod);
        color += textureLod(picture, at - vec2(0., stepUV.y), lod);
        // Ignore the clear pixels underneath the floor.
        gl_FragColor = vec4(color.rgb / max(color.a, 0.001), 1.0);
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh = new Mesh(new PlaneGeometry(2, 2), material)
  mesh.name = 'hall'
  mesh.frustumCulled = false
  mesh.raycast = () => {}
  const view = new Matrix4(), projection = new Matrix4()
  return {
    mesh,
    draw(renderer: WebGLRenderer, camera: Camera, width: number, height: number) {
      camera.updateMatrixWorld()
      if (target.width === width && target.height === height &&
        view.equals(camera.matrixWorldInverse) && projection.equals(camera.projectionMatrix)) return
      const previous = renderer.getRenderTarget()
      const shadows = renderer.shadowMap.autoUpdate
      try {
        renderer.shadowMap.autoUpdate = false
        target.setSize(width, height)
        renderer.setRenderTarget(target)
        renderer.render(room, camera)
        view.copy(camera.matrixWorldInverse)
        projection.copy(camera.projectionMatrix)
      } finally {
        renderer.setRenderTarget(previous)
        renderer.shadowMap.autoUpdate = shadows
      }
    },
    dispose() {
      mesh.geometry.dispose()
      material.dispose()
      target.dispose()
    },
  }
}
