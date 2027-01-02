export type QualityLevel = 'high' | 'medium' | 'low'

export interface Quality {
  /** Canvas pixels per CSS pixel, or fewer on a display that has fewer. */
  pixelRatio: number
  shadowMap: number
  /** Whether shadows blur away from what casts them. The plain kind costs far less. */
  softShadows: boolean
  /** Size of the mirror image in the steel bed, or 0 for none. */
  bedReflection: number
  /** Resolution of the scene seen through glass, as a share of the canvas. Refraction hides most of the loss. */
  behindGlass: number
  /** How many points along each lamp shine on the floor, up to 3, and how many rays gather its reflection, an odd number. */
  floor: { lampPoints: number; rays: number }
  /** Share of the cosmetic debris. */
  debris: number
  wax: { width: number; steps: number }
}

/** What each level draws. None of it reaches the solver, so a crush ends the same way at every level. */
export const qualityLevels: Record<QualityLevel, Quality> = {
  high: {
    pixelRatio: 1.5, shadowMap: 2048, softShadows: true, bedReflection: 512, behindGlass: 0.5,
    floor: { lampPoints: 3, rays: 3 }, debris: 1, wax: { width: 24, steps: 80 },
  },
  medium: {
    pixelRatio: 1.25, shadowMap: 1024, softShadows: true, bedReflection: 256, behindGlass: 0.5,
    floor: { lampPoints: 1, rays: 3 }, debris: 0.6, wax: { width: 20, steps: 64 },
  },
  // Softening every shadow and lighting the floor cost more than all the rest of a simple scene.
  low: {
    pixelRatio: 0.75, shadowMap: 1024, softShadows: false, bedReflection: 0, behindGlass: 0.25,
    floor: { lampPoints: 1, rays: 1 }, debris: 0.3, wax: { width: 16, steps: 48 },
  },
}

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
