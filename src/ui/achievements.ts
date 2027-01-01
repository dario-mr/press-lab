import type { WorkpieceId } from '../objects/workpieceDefinitions'
import { challenges } from '../presets/catalogue'
import { bestStars, clearStars, saveStars } from './challengeScores'

const singleStrokes = new Set<string>()
const strokeKey = (id: string) => 'press-lab-single-stroke-' + id

function wonInOne(id: string, stars: number) {
  // Three stars always require a single stroke. Domino Effect requires it even for one star.
  if (stars === 3 || (id === 'domino-effect' && stars > 0) || singleStrokes.has(id)) return true
  if (stars !== 2) return false
  try {
    if (localStorage.getItem(strokeKey(id)) === '1') singleStrokes.add(id)
  } catch { /* Storage is optional. */ }
  return singleStrokes.has(id)
}

export function achievements(scores = challenges.map(preset => ({ preset, stars: bestStars(preset.id) }))) {
  const wins = scores.filter(level => level.stars > 0)
  const science = ['glass-castle', 'smoothie', 'color-bomb', 'weakest-link']
  const total = scores.reduce((sum, level) => sum + level.stars, 0)
  const domino = scores.find(level => level.preset.id === 'domino-effect')!
  const strokes = scores.filter(level => wonInOne(level.preset.id, level.stars)).length

  function goal(name: string, art: WorkpieceId, requirement: string, count: number, target: number) {
    return { name, art, requirement, count: Math.min(count, target), target, earned: count >= target }
  }
  return [
    goal('First Day', 'egg', 'Complete your first assignment.', wins.length, 1),
    goal('Steady Hand', 'shiba', 'Win five different assignments with one downstroke each.', strokes, 5),
    goal('Chain Reaction', 'lavalamp', 'Earn three stars in Domino Effect.', domino.stars, 3),
    goal('Lab Technician', 'mug', 'Complete all eleven assignments.', wins.length, scores.length),
    goal('Perfectionist', 'geode', 'Earn all 33 campaign stars.', total, scores.length * 3),
    goal('Scientist', 'paint', 'Complete all four Questionable Science assignments.', wins.filter(level => science.includes(level.preset.id)).length, science.length),
  ]
}

/** Returns the best stars so far. */
export function recordWin(id: string, stars: number, singleStroke: boolean) {
  const best = saveStars(id, stars)
  // A two-star win can earn the stroke bonus even when it doesn't improve the best score.
  if (singleStroke && !wonInOne(id, best)) {
    singleStrokes.add(id)
    try {
      localStorage.setItem(strokeKey(id), '1')
    } catch { /* Keep the session win. */ }
  }
  return best
}

/** Achievements are counted from the levels, so they reset with them. */
export function resetLevel(id: string) {
  clearStars(id)
  singleStrokes.delete(id)
  try {
    localStorage.removeItem(strokeKey(id))
  } catch { /* Storage is optional. */ }
}
