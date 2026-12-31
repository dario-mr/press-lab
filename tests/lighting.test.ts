import { Group, Matrix4, PerspectiveCamera, Scene, Vector3, type Camera, type WebGLRenderer } from 'three'
import { expect, it, vi } from 'vitest'
import { reflectInBed, setBedReflection } from '../src/rendering/bedMirror'
import { hallBackdrop } from '../src/rendering/hallFocus'
import { platenHeight } from '../src/rendering/plateShade'

it('refreshes background depth for camera, lens and viewport changes only', () => {
  const renderer = {
    render: vi.fn(), shadowMap: { autoUpdate: true }, getRenderTarget: () => null, setRenderTarget: vi.fn(),
  }
  const backdrop = hallBackdrop(new Group())
  const camera = new PerspectiveCamera(36, 1.5, 0.1, 110)
  const draw = (width = 900) => backdrop.draw(renderer as unknown as WebGLRenderer, camera, width, 600)
  draw()
  draw()
  expect(renderer.render).toHaveBeenCalledTimes(1)
  camera.position.x = 2
  draw()
  camera.zoom = 2
  camera.updateProjectionMatrix()
  draw()
  draw(910)
  draw(910)
  expect(renderer.render).toHaveBeenCalledTimes(4)
  expect(renderer.shadowMap.autoUpdate).toBe(true)
  expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(null)
  backdrop.dispose()
})

it('only mirrors the load when looking under the moving flat platen', () => {
  const scene = new Scene(), group = new Group(), press = new Group(), pieces = new Scene()
  scene.add(group)
  group.add(press, pieces)
  pieces.add(new Group())
  const camera = new PerspectiveCamera(36, 1.5, 0.1, 110)
  camera.position.set(1, 0.4, 3)
  camera.lookAt(0, 0.6, 0)
  const mirrors: { press: boolean; matrix: Matrix4 }[] = []
  const renderer = {
    xr: {}, shadowMap: {}, state: { buffers: { depth: { setMask() {} } } }, autoClear: true,
    getRenderTarget() {}, setRenderTarget() {}, render(_: Scene, reflected: Camera) {
      mirrors.push({ press: press.visible, matrix: new Matrix4().multiplyMatrices(reflected.projectionMatrix, reflected.matrixWorldInverse) })
    },
  } as unknown as WebGLRenderer
  const previous = platenHeight.value
  try {
    for (const [height, resolution, draws] of [[1.3, 512, 2], [0.7, 512, 2], [0.2, 512, 1], [0, 512, 1], [1.3, 256, 1]]) {
      mirrors.length = 0
      platenHeight.value = height
      setBedReflection(resolution)
      reflectInBed(renderer, scene, camera, group, pieces)
      expect(mirrors).toHaveLength(draws)
      expect(press.visible).toBe(true)
      expect(mirrors[0].press).toBe(true)
      if (draws === 2) {
        expect(mirrors[1].press).toBe(false)
        const point = new Vector3(0.35, height, 0.22)
        const projected = point.clone().project(camera)
        const reflected = point.applyMatrix4(mirrors[1].matrix)
        expect(reflected.x).toBeCloseTo(-projected.x, 5)
        expect(reflected.y).toBeCloseTo(projected.y, 5)
      }
    }
  } finally {
    platenHeight.value = previous
    setBedReflection(512)
  }
})
