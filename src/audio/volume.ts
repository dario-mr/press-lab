export interface Volume { level: number; muted: boolean }

const storageKey = 'press-lab-volume'

// A browser that blocks storage throws here. The choice then lasts until the page is reloaded.
export function savedVolume(): Volume {
  try {
    const { level, muted } = JSON.parse(localStorage.getItem(storageKey)!)
    if (typeof level === 'number' && level >= 0 && level <= 1) return { level, muted: muted === true }
  } catch { /* Use the default. */ }
  return { level: 1, muted: false }
}

export function saveVolume(volume: Volume) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(volume))
  } catch { /* Nothing to keep it in. */ }
}
