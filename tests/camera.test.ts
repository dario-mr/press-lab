import { PerspectiveCamera, Vector3 } from 'three'
import { expect, test } from 'vitest'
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
  expect(limited([0, 3.45, 8.5], [0, 1.02, 0])[2]).toBeCloseTo(8.5)
  expect(limited([0, 0.5, 8], [0, 5, 0])).toEqual([0, 0.5, 8])
})
