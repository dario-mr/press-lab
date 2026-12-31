import { Color, Group, Matrix4, Mesh, MeshPhysicalMaterial, PerspectiveCamera, PointLight, Scene, Vector3, type Camera, type WebGLRenderer } from 'three'
import { expect, it, vi } from 'vitest'
import { ambientPass } from '../src/rendering/ambientLight'
import { bedMirrors } from '../src/rendering/bedMirror'
import { crackMaterial } from '../src/rendering/cracks'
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
      bedMirrors(renderer).setResolution(resolution)
      bedMirrors(renderer).draw(scene, camera, group, pieces)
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
    bedMirrors(renderer).dispose()
  }
})

it('gathers ambient light from the solid parts only and leaves the scene as it was', () => {
  const scene = new Scene(), objects = new Group(), dust = new Group(), hall = new Group(), lamp = new PointLight()
  const steel = new Mesh(), glass = new Mesh(undefined, new MeshPhysicalMaterial({ transmission: 0.9 }))
  const cracks = new Mesh(undefined, crackMaterial())
  steel.add(cracks)
  const ghost = new Mesh()
  ghost.visible = false
  const cap = new MeshPhysicalMaterial()
  const bottle = new Mesh(undefined, [glass.material, cap])
  objects.add(steel, glass, ghost, dust, bottle)
  scene.add(objects, hall, lamp)
  scene.background = new Color('red')
  const camera = new PerspectiveCamera()
  camera.layers.enable(1)
  const parts = [objects, steel, glass, ghost, dust, hall, lamp, cracks]
  const seen: boolean[][] = []
  const render = vi.fn((drawn: unknown) => {
    if (drawn !== scene) return
    expect(scene.background).toBeNull()
    expect(bottle.visible && cap.visible).toBe(true)
    expect(glass.material.visible).toBe(false)
    seen.push(parts.map(part => part.visible))
  })
  const target = {}
  const renderer = { render, getRenderTarget: () => target, shadowMap: { autoUpdate: true }, setRenderTarget: vi.fn() }
  const ambient = ambientPass(renderer as unknown as WebGLRenderer)
  const draw = () => ambient.draw(scene, [objects], [dust], camera, 90, 60)
  const untouched = () => {
    expect(parts.map(part => part.visible)).toEqual([true, true, true, false, true, true, true, true])
    expect(glass.material.visible).toBe(true)
    expect(scene.background).toEqual(new Color('red'))
    expect(scene.overrideMaterial).toBeNull()
    expect(camera.layers.mask).toBe(3)
    expect(renderer.shadowMap.autoUpdate).toBe(true)
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(target)
  }
  draw()
  // Once lit, once for depth.
  expect(seen).toEqual(Array(2).fill([true, true, false, false, false, false, true, false]))
  untouched()
  expect(ambient.uniforms.ambientEnabled.value).toBe(true)
  ambient.finish()
  expect(ambient.uniforms.ambientLight.value).toBeNull()
  expect(ambient.uniforms.ambientDepth.value).toBeNull()
  render.mockImplementationOnce(() => { throw new Error('lost') })
  expect(draw).toThrow('lost')
  untouched()
  ambient.dispose()
})

it('shares lighting resources only within the same renderer', () => {
  const first = {} as WebGLRenderer, second = {} as WebGLRenderer
  expect(ambientPass(first)).toBe(ambientPass(first))
  expect(ambientPass(first).uniforms.ambientLight).not.toBe(ambientPass(second).uniforms.ambientLight)
  expect(bedMirrors(first).image).not.toBe(bedMirrors(second).image)
  for (const renderer of [first, second]) {
    ambientPass(renderer).dispose()
    bedMirrors(renderer).dispose()
  }
})
