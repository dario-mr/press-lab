import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { scaledWorkpiece, workpieceDefinitions, type WorkpieceId } from '../src/objects/workpieceDefinitions'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

let simulation: PressSimulation

beforeAll(async () => { await init() })
beforeEach(() => { simulation = new PressSimulation('empty') })
afterEach(() => simulation.dispose())

/** Lower the flat plate at full force. Gives the share of its height the object lost before it broke, and the peak force over the first half. */
function crush(id: WorkpieceId, scale: number) {
  simulation.resetExperiment()
  simulation.loadSharedScene({
    head: 'flat', fixture: 'none', speed: 0.6, force: 2500,
    pieces: [{ id, scale, pose: scaledWorkpiece(workpieceDefinitions[id], scale).defaultPose }],
  })
  const [piece] = simulation.workpieces.values()
  for (let i = 0; i < 60; i++) simulation.advance(fixedStep)
  const height = piece.height!
  simulation.move('lower')
  let peak = 0
  let given: number | undefined
  let touched = false
  for (let i = 0; i < 700 && given === undefined && simulation.press.gap > height / 2; i++) {
    simulation.advance(fixedStep)
    const { gap, thrust } = simulation.press
    // The ram needs its full force to get going.
    touched ||= gap < height + 0.03
    if (touched) peak = Math.max(peak, thrust)
    if (piece.fragments) given = 1 - gap / height
  }
  return { peak, given }
}

it.each(['can', 'bottle', 'carton'] as const)('needs about as much more force to fold a %s as its area grows', (id) => {
  const sizes = [0.5, 0.75, 1, 1.5]
  const peaks = sizes.map(scale => crush(id, scale).peak)
  for (let i = 1; i < sizes.length; i++) {
    expect(peaks[i]).toBeGreaterThan(peaks[i - 1])
    // Folding is uneven, so allow for more than the square of the size.
    expect(peaks[i] / peaks[i - 1]).toBeLessThan(3 * (sizes[i] / sizes[i - 1]) ** 2)
  }
})

it.each(['brick', 'tile', 'glass', 'ice', 'melon', 'apple', 'crate', 'soap', 'keyboard', 'toycar', 'alarmclock', 'lavalamp', 'crayons'] as const)('breaks a small %s before it sinks into the bed', (id) => {
  for (const scale of [0.5, 0.6, 0.75]) {
    const { given } = crush(id, scale)
    expect(given, `size ${scale}`).toBeDefined()
    // Even at its normal size, a tile gives by almost half before it breaks.
    expect(given, `size ${scale}`).toBeLessThan(id === 'tile' ? 0.7 : 0.45)
  }
})
