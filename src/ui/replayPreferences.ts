import { simulationSpeeds, type SimulationSpeed } from '../simulation/SimulationClock'

type Preferences = { rate: SimulationSpeed | 'auto'; follow: boolean }
const key = 'press-lab-replay'

function load(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    return {
      rate: simulationSpeeds.includes(saved?.rate) ? saved.rate : 'auto',
      follow: saved?.follow === true,
    }
  } catch {
    return { rate: 'auto', follow: false }
  }
}

// Keep choices for this session even if the browser blocks storage.
export const replayPreferences = load()

export function saveReplayPreferences(change: Partial<Preferences>) {
  Object.assign(replayPreferences, change)
  try {
    localStorage.setItem(key, JSON.stringify(replayPreferences))
  } catch { /* Storage is optional. */ }
}
