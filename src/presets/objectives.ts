import { clockCase } from '../objects/alarmClock'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { WorkpieceId } from '../objects/workpieceDefinitions'
import type { PressSimulation } from '../simulation/PressSimulation'

const fractured = (piece: WorkpieceInstance) => !!piece.fragments
const damaged = (piece: WorkpieceInstance) => piece.damaged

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
    const violation = protection === 'contact' ? (piece: WorkpieceInstance) => sim.touchesSoftPiece(piece) : damaged
    return () => {
      const failed = protectedPieces.find(violation)
      const completed = targets.filter(achieved).length
      return {
        completed,
        required: targets.length,
        satisfied: !failed && completed === targets.length,
        failure: failed && {
          pieceId: failed.id,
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
