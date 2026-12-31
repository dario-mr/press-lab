import { Group, PerspectiveCamera, Scene, Vector3, type Camera, type WebGLRenderer } from 'three'
import { expect, it } from 'vitest'
import { bedMirrors } from '../src/rendering/bedMirror'

it('reflects from where the camera is now, not where it was last drawn', () => {
  let mirrored: Camera | undefined
  const renderer = {
    xr: {}, shadowMap: {}, state: { buffers: { depth: { setMask() {} } } }, autoClear: true,
    getRenderTarget() {}, setRenderTarget() {}, render(_: Scene, camera: Camera) { mirrored = camera },
  } as unknown as WebGLRenderer
  const camera = new PerspectiveCamera(36, 1.5, 0.1, 110)
  camera.position.set(0, 1.5, 3)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  camera.position.set(2, 1.5, 2)
  camera.lookAt(0, 0, 0)
  bedMirrors(renderer).draw(new Scene(), camera, new Group())

  // The bed's shader counts on this: a point on it is at the same place in both views, flipped sideways.
  camera.updateMatrixWorld()
  const seen = new Vector3(0.4, 0, 0.3).project(camera), reflected = new Vector3(0.4, 0, 0.3).project(mirrored!)
  expect(reflected.x).toBeCloseTo(-seen.x, 5)
  expect(reflected.y).toBeCloseTo(seen.y, 5)
})
