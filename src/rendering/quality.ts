/** What each level draws. None of it reaches the solver, so a crush ends the same way at every level. */
export const qualityLevels = {
  high: { pixelRatio: 1.5, shadowMap: 2048, bedReflection: 512, debris: 1, wax: { width: 24, steps: 80 } },
  medium: { pixelRatio: 1.25, shadowMap: 1024, bedReflection: 256, debris: 0.6, wax: { width: 20, steps: 64 } },
  low: { pixelRatio: 1, shadowMap: 512, bedReflection: 0, debris: 0.3, wax: { width: 16, steps: 48 } },
}
export type QualityLevel = keyof typeof qualityLevels
export type Quality = typeof qualityLevels[QualityLevel]

const storageKey = 'press-lab-quality'

// A browser that blocks storage throws here. The choice then lasts until the page is reloaded.
export function savedQuality(): QualityLevel {
  try {
    const saved = localStorage.getItem(storageKey)
    if (saved && Object.hasOwn(qualityLevels, saved)) return saved as QualityLevel
  } catch { /* Use the default. */ }
  return 'high'
}

export function saveQuality(level: QualityLevel) {
  try {
    localStorage.setItem(storageKey, level)
  } catch { /* Nothing to keep it in. */ }
}
