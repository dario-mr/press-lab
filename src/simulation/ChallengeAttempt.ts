import { clockCase } from '../objects/alarmClock'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { WorkpieceId } from '../objects/workpieceDefinitions'
import type { PressSimulation } from './PressSimulation'
import { fixedStep } from './rig.mjs'

const fractured = (piece: WorkpieceInstance) => !!piece.fragments

// Bind to the original placements once per load. A completed target is provisional
// until the attempt ends. Sample every live tick so brief contact isn't missed.
export function bindObjectives(id: string, sim: PressSimulation) {
  const pieces = [...sim.workpieces.values()]
  function select(kind: WorkpieceId, count = 1) {
    const matches = pieces.filter(piece => piece.definition.id === kind)
    if (matches.length !== count) throw new Error(`${id} requires ${count} × ${kind}`)
    return matches
  }

  function objective(
    targets: WorkpieceInstance[],
    protectedPieces: WorkpieceInstance[],
    achieved = fractured,
    protection: 'damage' | 'contact' = 'damage',
  ) {
    const violation = protection === 'contact' ? (piece: WorkpieceInstance) => sim.touchesSoftPiece(piece) : fractured
    return () => {
      const failed = protectedPieces.find(violation)
      const completed = targets.filter(achieved).length
      return {
        completed,
        required: targets.length,
        satisfied: !failed && completed === targets.length,
        failure: failed && {
          // Restoring a scene renews the ids but keeps the order.
          index: pieces.indexOf(failed),
          reason: protection,
        },
      }
    }
  }

  // The roof is the highest placement of its material, even after it falls.
  function roof(kind: 'brick' | 'tile') {
    return select(kind, 3).reduce((a, b) => a.lastPlacement.position.y > b.lastPlacement.position.y ? a : b)
  }

  switch (id) {
    case 'save-the-egg':
      return objective([roof('brick')], select('egg'))
    case 'safe-parking':
      return objective(select('crate'), select('toycar'))
    case 'last-bulb': {
      const [smallest, ...others] = select('bulb', 5).sort((a, b) => a.definition.dimensions.height - b.definition.dimensions.height)
      return objective(others, [smallest])
    }
    case 'mission-impossible':
      return objective(select('piggy'), select('bulb', 2),
        bank => !!bank.fragments?.some(fragment => fragment.geometry.coin))
    case 'defuse-the-bomb':
      // The glass shatters at the second layer. The first crack alone doesn't count.
      return objective(select('alarmclock'), select('bulb', 2),
        clock => !!clock.fragments && clockCase(clock.fragments).shed >= 2)
    case 'dont-wake-the-dog':
      return objective([roof('tile')], select('shiba'), fractured, 'contact')
    default:
      throw new Error(`Unknown challenge: ${id}`)
  }
}

// Minimum tool clearance in centimetres. Winning runs hit the same relief
// pressure even when the player presses much farther than necessary.
const clearance: Record<string, number> = {
  'save-the-egg': 90,
  'safe-parking': 100,
  'last-bulb': 50,
  'mission-impossible': 110,
  'defuse-the-bomb': 70,
  'dont-wake-the-dog': 94,
}

/** Bind only to live pieces. Replay replaces those instances after the verdict is final. */
export class ChallengeAttempt {
  private readonly evaluate: ReturnType<typeof bindObjectives>
  private endingTicks = 0
  private minGap: number
  private peakThrust = 0
  downstrokes = 0
  progress: ReturnType<ChallengeAttempt['evaluate']>
  result?: 'won' | 'lost'

  constructor(readonly id: string, simulation: PressSimulation) {
    this.minGap = simulation.press.gap
    this.evaluate = bindObjectives(id, simulation)
    this.progress = this.evaluate()
  }

  get score() {
    const requiredGap = clearance[this.id]
    const minGap = Math.floor(this.minGap * 100)
    const singleStroke = this.downstrokes === 1
    const precise = minGap >= requiredGap
    const stars = this.result === 'won' ? 1 + Number(singleStroke) + Number(precise) : 0
    return { stars, downstrokes: this.downstrokes, peakThrust: this.peakThrust, minGap, requiredGap, singleStroke, precise }
  }

  /** Returns whether this tick broke a target or lost the attempt. */
  step(simulation: PressSimulation) {
    if (this.result) return false
    this.peakThrust = Math.max(this.peakThrust, simulation.press.thrust)
    this.minGap = Math.min(this.minGap, simulation.press.gap)
    const before = this.progress
    if (!before.failure) this.progress = this.evaluate()
    this.finish(simulation)
    return this.progress.completed > before.completed || this.progress.failure !== before.failure
  }

  private finish(simulation: PressSimulation) {
    const { press } = simulation
    const { failure, satisfied } = this.progress
    // After a failure the player keeps the press, so the break can play out before the scene freezes.
    if (!failure && !(satisfied && press.command === 'stop' && press.stopped)) {
      this.endingTicks = 0
      return
    }
    // Wait for secondary impacts. Rolling coins can keep the solver awake indefinitely.
    this.endingTicks++
    if (simulation.running && this.endingTicks * fixedStep < 3) return
    press.move('stop')
    this.result = failure ? 'lost' : 'won'
  }
}
