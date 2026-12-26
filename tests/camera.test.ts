import { PerspectiveCamera, Vector3 } from 'three'
import { expect, test } from 'vitest'
import { framePress, homePosition, homeTarget } from '../src/scene/pressView'
import { SandboxInteraction } from '../src/scene/SandboxInteraction'

function limited(position: number[], target: number[]) {
  const camera = new PerspectiveCamera()
  camera.position.fromArray(position)
  const orbit = { current: { target: new Vector3().fromArray(target) } }
  const interaction: SandboxInteraction = Object.assign(Object.create(SandboxInteraction.prototype), { camera, orbit })
  interaction.limitCamera()
  return camera.position.toArray()
}

test('zooming out stops below the lamps of the hall, without turning the view', () => {
  expect(limited([10, 21, 0], [0, 1, 0])).toEqual([5.5, 12, 0])
})

test('the camera keeps its distance below the lamps and when looking up', () => {
  expect(limited(homePosition, homeTarget)).toEqual(homePosition)
  expect(limited([0, 0.5, 8], [0, 5, 0])).toEqual([0, 0.5, 8])
})

test.each([[1107, 744], [368, 445], [822, 228]])('frames the raised rod and bed at %i × %i', (width, height) => {
  const camera = new PerspectiveCamera()
  camera.position.fromArray(homePosition)
  camera.lookAt(...homeTarget)
  camera.updateMatrixWorld()
  framePress(camera, width, height)
  const screenY = (y: number, z: number) => (1 - new Vector3(0, y, z).project(camera).y) * height / 2
  expect(screenY(5.23, 0.14)).toBeGreaterThan(5)
  expect(screenY(0, 1)).toBeLessThan(height - 56)
})
