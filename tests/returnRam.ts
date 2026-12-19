import type { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

/** Step until a reset has brought the ram back up. */
export function returnRam(simulation: PressSimulation) {
  for (let i = 0; i < 600 && (simulation.press.command !== 'stop' || !simulation.press.stopped); i++) {
    simulation.advance(fixedStep)
  }
}
