import { clockCase } from '../objects/alarmClock'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { WorkpieceId } from '../objects/workpieceDefinitions'
import type { PressSimulation } from './PressSimulation'
import { fruitCoverage, greenArea, shardDistance } from './campaignMeasurements'
import { fixedStep } from './rig.mjs'

const fractured = (piece: WorkpieceInstance) => !!piece.fragments

type Progress = {
  completed: number
  required: number
  satisfied: boolean
  failure?: { index?: number; reason: 'damage' | 'contact' | 'second-stroke' | 'stalled' | 'shortfall' | 'prediction' }
  measurement?: { label: string; unit: string }
  prediction?: { choices: string[]; selected?: number; first?: number[] }
  chain?: { tipped: number; total: number; earlyRelease?: boolean }
}

// Bind to the original placements once per load. A completed target is provisional
// until the attempt ends. Sample every live tick so brief contact isn't missed.
export function bindObjectives(id: string, sim: PressSimulation): (downstrokes?: number, prediction?: number) => Progress {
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

  function measure(label: string, unit: string, required: number, read: () => number) {
    const measurement = { label, unit }
    let peak = 0
    return () => {
      peak = Math.max(peak, read())
      return { measurement, completed: peak, required, satisfied: peak >= required }
    }
  }

  switch (id) {
    case 'glass-castle': {
      const bottles = select('glass', 5)
      return measure('Farthest shard', ' cm', 200, () => shardDistance(bottles))
    }
    case 'smoothie': {
      const coverage = fruitCoverage()
      return measure('Wet bed', '%', 30, () => coverage(sim.residue.marks))
    }
    case 'color-bomb': {
      let revision = -1
      return measure('Peak green area', ' cm²', 200, () => {
        const { paint } = sim.residue
        if (!paint || paint.revision === revision) return 0
        revision = paint.revision
        return greenArea(paint)
      })
    }
    case 'weakest-link': {
      const choices = pieces.map(piece => piece.definition.name)
      let first: number[] | undefined
      return (_, selected) => {
        // Accept every layer that broke on the first fracture tick.
        if (!first && pieces.some(fractured)) first = pieces.flatMap((piece, i) => fractured(piece) ? [i] : [])
        const satisfied = selected !== undefined && !!first?.includes(selected)
        return {
          prediction: { choices, selected, first }, completed: Number(satisfied), required: 1, satisfied,
          failure: first && !satisfied ? { reason: 'prediction', index: first[0] } : undefined,
        }
      }
    }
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
    case 'domino-effect': {
      const tiles = select('tile', 6)
      const lamps = select('lavalamp', 2)
      const start = tiles.map(tile => tile.pose!.position.x)
      let tipped = 0
      let earlyRelease: boolean | undefined
      let releasedTicks = 0
      return (downstrokes = 0) => {
        // The tall starter moves left first. Count each follower once as it
        // leans into the next tile, even if it later slides back.
        const pose = tiles[tipped]?.pose
        if (pose && start[tipped] - pose.position.x > 0.03) {
          tipped++
          if (tipped === tiles.length) earlyRelease = sim.press.command !== 'lower'
        }
        const completed = lamps.filter(fractured).length
        const hit = lamps.find(lamp => lamp.touchedByTool)
        const done = tipped === tiles.length && completed === lamps.length
        // Chips can roll indefinitely. Give the last impact time to land after release.
        if (downstrokes && sim.press.command !== 'lower') releasedTicks++
        let failure: Progress['failure']
        if (hit) failure = { index: pieces.indexOf(hit), reason: 'contact' }
        else if (downstrokes > 1) failure = { reason: 'second-stroke' }
        else if (!done && releasedTicks && (!sim.running || releasedTicks * fixedStep >= 3)) {
          failure = { reason: 'stalled' }
        }
        return {
          completed, required: lamps.length, failure, satisfied: done && downstrokes === 1 && !failure,
          chain: { tipped, total: tiles.length, earlyRelease },
        }
      }
    }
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
  'domino-effect': 60,
  'glass-castle': 40,
  'smoothie': 14,
  'weakest-link': 115,
}

/** Seconds to wait for secondary impacts. Rolling coins can keep the solver awake indefinitely. */
const settleLimit = 3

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

  predict(index: number) {
    const { prediction } = this.progress
    if (!prediction || this.downstrokes || this.result || !Number.isInteger(index) || !prediction.choices[index]) return
    this.progress = this.evaluate(0, index)
  }

  get score() {
    const requiredGap = clearance[this.id]
    const minGap = Math.floor(this.minGap * 100)
    const singleStroke = this.downstrokes === 1
    const areaBonus = this.id === 'color-bomb' ? 400 : undefined
    const precise = areaBonus ? this.progress.completed >= areaBonus : minGap >= requiredGap
    const strokeBonus = this.progress.chain ? this.progress.chain.earlyRelease : singleStroke
    const stars = this.result === 'won' ? 1 + Number(strokeBonus) + Number(precise) : 0
    return { stars, downstrokes: this.downstrokes, peakThrust: this.peakThrust, minGap, requiredGap, areaBonus, singleStroke, precise }
  }

  /** How much of the wait before the verdict has passed, from 0 to 1. It ends early once everything rests. */
  get checking() {
    return Math.min(1, this.endingTicks * fixedStep / settleLimit)
  }

  /** Returns whether this tick broke a target or lost the attempt. */
  step(simulation: PressSimulation) {
    if (this.result) return false
    this.peakThrust = Math.max(this.peakThrust, simulation.press.thrust)
    this.minGap = Math.min(this.minGap, simulation.press.gap)
    const before = this.progress
    if (!before.failure) this.progress = this.evaluate(this.downstrokes, before.prediction?.selected)
    this.finish(simulation)
    return (!before.satisfied && this.progress.satisfied) || this.progress.failure !== before.failure
  }

  private finish(simulation: PressSimulation) {
    const { press } = simulation
    const { failure, satisfied } = this.progress
    // After a failure the player keeps the press, so the break can play out before the scene freezes.
    // Once material starts spreading, let it travel after release. The player
    // can resume pressing before it settles or the three-second window closes.
    const measuring = this.progress.measurement && (this.progress.completed > 0 || press.atBottom)
    if (!failure && !((satisfied || measuring) && press.command === 'stop' && press.stopped)) {
      this.endingTicks = 0
      return
    }
    this.endingTicks++
    if (failure?.reason !== 'stalled' && simulation.running && this.checking < 1) return
    press.move('stop')
    if (!failure && !satisfied) this.progress = { ...this.progress, failure: { reason: 'shortfall' } }
    this.result = satisfied ? 'won' : 'lost'
  }
}
