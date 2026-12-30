import type { WorkpieceId } from '../objects/workpieceDefinitions'
import type { SoundEvent } from '../simulation/soundEvents'

/** A one-shot: a random clip from a group, at a relative gain and playback-rate range. */
interface Shot {
  group: string; gain: number; rate?: [number, number]; delay?: number; duration?: number; cooldown?: number
  /** Cutoff in Hz; a slowed, muffled clip becomes the low body under a brighter layer. */
  lowpass?: number
}

type Heard = Omit<SoundEvent, 'position'>

/** Every layer one event plays: the material's surface sound, then its weight and debris when they are heard. */
export function shotsFor(event: Heard): Shot[] {
  const shots = surfaceShots(event)
  if (!shots.length || event.fragment) return shots
  const body = bodyLayers[event.material]
  // A soft touch is only its surface; a hard hit or a break also carries the object's weight.
  if (body && (event.kind === 'fracture' || (event.kind === 'impact' && event.intensity > 0.45))) shots.push(body)
  const debris = debrisLayers[event.material]
  if (debris && event.kind === 'fracture') shots.push(debris)
  return shots
}

/** Things made of thin glass, whose shards tinkle and crunch. */
const bottles: readonly WorkpieceId[] = ['glass', 'bulb', 'lavalamp']

function surfaceShots(event: Heard): Shot[] {
  switch (event.kind) {
    case 'coin':
      if (event.material !== 'alarmclock') return [{ group: 'coin-ring', gain: 0.84, rate: [0.87, 1.12], cooldown: 0.065 }]
      if (event.intensity < 0.12) return []
      return [
        { group: 'coin-ring', gain: 0.6, rate: [0.4, 0.46], cooldown: 0.16 },
        { group: 'spring-land', gain: 0.2, rate: [1.9, 2.1], cooldown: 0.16 },
      ]
    case 'scatter': return [{ group: 'poker-scatter', gain: 0.8, rate: [0.94, 1.04], cooldown: 0.45 }]
    case 'impact':
      if (event.material === 'egg' && event.fragment) return []
      // Waxy lumps land with a dull tap. Flakes make no sound.
      if (event.material === 'soap' && event.fragment) return event.intensity < 0.2 ? []
        : [{ group: 'wood-knock', gain: 0.17, rate: [1.1, 1.4], lowpass: 1900, cooldown: 0.13 }]
      if (event.material === 'crayons' && event.fragment) return event.intensity < 0.2 ? []
        : [{ group: 'crayon-land', gain: 0.19, rate: [1.12, 1.28], duration: 0.065, cooldown: 0.11 }]
      if (event.material === 'mug' && event.fragment) return event.intensity < 0.18 ? []
        : [{ group: 'stone-hit', gain: 0.3, rate: [1.35, 1.53], cooldown: 0.13 }]
      if (event.material === 'ice' && event.fragment) {
        if (event.intensity < 0.22) return []
        return [{ group: 'ice-clink', gain: 0.29, rate: [0.79, 0.98], cooldown: 0.18 }]
      }
      if (bottles.includes(event.material) && event.fragment) {
        if (event.intensity < 0.16) return []
        return [{ group: 'glass-chip', gain: 0.34, rate: [0.92, 1.12], cooldown: 0.12 }]
      }
      // Gears and hands.
      if (event.material === 'alarmclock' && event.fragment) return event.intensity < 0.16 ? []
        : [{ group: 'coin-ring', gain: 0.2, rate: [0.8, 1.15], cooldown: 0.12 }]
      if (event.material === 'toycar' && event.fragment) return event.intensity < 0.2 ? []
        : [{ group: 'glass-chip', gain: 0.24, rate: [1.12, 1.34], cooldown: 0.12 }]
      // Keys and shards rain down together. Let only the clear landings click.
      if (event.material === 'laptop' && event.fragment) return event.intensity < 0.2 ? []
        : [{ group: 'poker-clink', gain: 0.36, rate: [1.02, 1.36], cooldown: 0.09 }]
      if (event.material === 'keyboard' && event.fragment) return event.intensity < 0.2 ? []
        : [{ group: 'keyboard-cap', gain: 0.46, rate: [0.94, 1.14], cooldown: 0.055 }]
      // Many pieces land together. Keep the small wet splats behind the main split.
      if (['melon', 'apple'].includes(event.material) && event.fragment) {
        if (event.intensity < 0.2) return []
        return [{ group: 'melon-pulp', gain: 0.32, rate: [0.92, 1.16], cooldown: 0.13 }]
      }
      return [impactShots[event.material]]
    case 'crack':
      if (event.material === 'ice') return event.fragment
        ? [{ group: 'ice-break', gain: 0.48, rate: [0.92, 1.06], duration: 0.21, cooldown: 0.15 }]
        : [{ group: 'ice-snap', gain: 0.88 }]
      if (event.material === 'disco') return event.fragment ? [
        { group: 'glass-crunch', gain: 0.64, rate: [1.05, 1.32], cooldown: 0.095 },
        { group: 'bottle-crunch', gain: 0.42, rate: [0.76, 0.95], cooldown: 0.19 },
      ] : []
      if (event.material === 'magnets') return []
      if (event.material === 'dolls') return event.fragment
        ? [{ group: 'wood-split', gain: 0.79, rate: [1.06, 1.32] }]
        : [{ group: 'wood-knock', gain: 0.4, duration: 0.07 }]
      if (event.material === 'crayons') return event.fragment ? [
        { group: 'crayon-snap', gain: 0.94, rate: [0.87, 1.08], cooldown: 0.065 },
      ] : []
      if (event.material === 'geode' && event.fragment) return [
        { group: 'brick-crumble', gain: 0.55, rate: [0.95, 1.24], cooldown: 0.14 },
        { group: 'glass-crunch', gain: 0.36, rate: [0.84, 1.08], cooldown: 0.14 },
      ]
      if (event.material === 'piggy') return [{ group: 'tile-break', gain: 0.34, duration: 0.06 }]
      if (event.material === 'laptop') return event.fragment ? [
        { group: 'glass-crunch', gain: 0.72, rate: [0.94, 1.1], cooldown: 0.09 },
        { group: 'tile-break', gain: 0.4, rate: [1.25, 1.45], duration: 0.075 },
      ] : []
      // The posts snap, and both bells ring as they fly off.
      if (event.material === 'alarmclock') return [
        { group: 'car-snap', gain: 0.4, rate: [1.5, 1.65] },
        { group: 'coin-ring', gain: 0.9, rate: [0.42, 0.44] },
        { group: 'spring-land', gain: 0.4, rate: [1.95, 2.05] },
        { group: 'coin-ring', gain: 0.6, rate: [0.36, 0.38], delay: 0.07 },
      ]
      // The axles snap and drop the wheels.
      if (event.material === 'toycar') return [
        { group: 'car-snap', gain: 0.52, rate: [1.3, 1.45] },
      ]
      // A handful of caps leave their switches at once.
      if (event.material === 'keyboard') return event.fragment ? [
        { group: 'keyboard-release', gain: 0.72, rate: [0.92, 1.08] },
      ] : []
      if (event.material === 'mug' && event.fragment) return [
        { group: 'tile-break', gain: 0.31, rate: [1.01, 1.14], duration: 0.125, cooldown: 0.18 },
      ]
      if (event.material === 'soap') return event.fragment
        ? [{ group: 'brick-crumble', gain: 0.32, rate: [0.7, 0.86], lowpass: 2300, duration: 0.3, cooldown: 0.16 }]
        : [{ group: 'egg-crack', gain: 0.3, rate: [0.68, 0.76], duration: 0.12 }]
      if (event.material === 'egg') return [{ group: 'egg-crack', gain: 0.3, duration: 0.09 }]
      if (bottles.includes(event.material) && !event.fragment) return []
      if (bottles.includes(event.material) && event.fragment) {
        return [{ group: 'glass-crunch', gain: 0.84, rate: [0.88, 1.04], cooldown: 0.16 }]
      }
      if (['melon', 'apple'].includes(event.material)) return [{ group: 'melon-pulp', gain: 0.54, rate: [0.74, 0.94], cooldown: 0.14 }]
      if (event.material === 'crate') return [{ group: 'wood-split', gain: 0.6, duration: 0.11 }]
      return [{ group: ['tile', 'glass', 'bulb', 'mug'].includes(event.material) ? 'tile-break' : 'brick-break',
      gain: 0.6, rate: [1.25, 1.45], duration: 0.075 }]
    case 'fracture':
      if (event.material === 'ice') return [{ group: 'ice-break', gain: 0.92, rate: [0.94, 1.09] }]
      if (event.material === 'disco') return [{ group: 'coin-ring', gain: 0.48, duration: 0.14 }]
      if (event.material === 'magnets') return [
        { group: 'poker-clink', gain: 0.4, rate: [1.32, 1.52] },
      ]
      if (event.material === 'dolls') return [{ group: 'wood-split', gain: 0.95, rate: [0.87, 0.98] }]
      // A short dull snap, without the ring of anything brittle.
      if (event.material === 'soap') return [
        { group: 'egg-crack', gain: 0.7, rate: [0.55, 0.63], lowpass: 3200 },
        { group: 'wood-knock', gain: 0.55, rate: [0.6, 0.68], lowpass: 900 },
        { group: 'brick-crumble', gain: 0.3, rate: [0.74, 0.84], lowpass: 2300, delay: 0.05 },
      ]
      if (event.material === 'crayons') return [
        { group: 'crayon-release', gain: 0.42, rate: [0.98, 1.1] },
      ]
      if (event.material === 'geode') return [
        { group: 'brick-break', gain: 0.95, rate: [0.77, 0.92] },
        { group: 'glass-chip', gain: 0.46, delay: 0.08 },
      ]
      if (event.material === 'piggy') return [
        { group: 'ceramic-smash', gain: 0.72, rate: [0.86, 0.96] },
        { group: 'coin-spill', gain: 0.96, delay: 0.19 },
      ]
      if (event.material === 'egg') return [
        { group: 'egg-crack', gain: 0.94 },
        { group: 'melon-pulp', gain: 0.46, delay: 0.08, duration: 0.32, rate: [1.08, 1.17] },
      ]
      if (event.material === 'glass') return [
        { group: 'glass-shatter', gain: 0.94, rate: [0.88, 0.98] },
        { group: 'tile-shatter', gain: 0.38, rate: [1.15, 1.22], delay: 0.022 },
      ]
      if (event.material === 'bulb') return [
        { group: 'vacuum-pop', gain: 0.72, rate: [1.22, 1.3], duration: 0.15 },
        { group: 'glass-shatter', gain: 0.68, rate: [1.29, 1.37], delay: 0.016 },
      ]
      if (event.material === 'lavalamp') return [
        { group: 'glass-shatter', gain: 0.84, rate: [1.02, 1.12] },
        { group: 'splash', gain: 0.8, rate: [0.94, 1.06], delay: 0.05 },
      ]
      if (event.material === 'mug') return [{ group: 'ceramic-smash', gain: 0.93, rate: [0.89, 0.95] }]
      // The case tears, then its keys scatter.
      if (event.material === 'laptop') return [
        { group: 'can-crush', gain: 0.8, rate: [0.78, 0.88] },
        { group: 'tile-break', gain: 0.5 },
        { group: 'poker-scatter', gain: 0.5, rate: [1.08, 1.2], delay: 0.07 },
      ]
      if (event.material === 'alarmclock') return [{ group: 'glass-shatter', gain: 0.45, rate: [1.18, 1.28] }]
      // The windows burst as the roof caves in.
      if (event.material === 'toycar') return [{ group: 'glass-shatter', gain: 0.62, rate: [1.12, 1.22] }]
      if (event.material === 'keyboard') return [{ group: 'keyboard-snap', gain: 0.96, rate: [0.92, 1.04] }]
      if (event.material === 'crate') return [{ group: 'wood-split', gain: 0.97, rate: [0.84, 1] }]
      if (event.material === 'apple') return [
        { group: 'melon-split', gain: 0.85, rate: [1.24, 1.38], duration: 0.38 },
        { group: 'melon-pulp', gain: 0.34, delay: 0.05, rate: [1.22, 1.34], duration: 0.25 },
      ]
      if (event.material === 'melon') return [{ group: 'melon-split', gain: 0.95, rate: [0.82, 0.96] }]
      return event.material === 'tile'
      ? [{ group: 'tile-break', gain: 1 }, { group: 'tile-shatter', gain: 0.7, delay: 0.04 }]
      // Masonry cracks, then crumbles; a little real knock gives it weight without a slam.
      : [
          { group: 'brick-break', gain: 1, rate: [0.9, 1.05] },
          { group: 'brick-crumble', gain: 0.55, rate: [0.9, 1.1], delay: 0.04 },
          { group: event.material === 'concrete' ? 'concrete-knock' : 'brick-hit', gain: 0.3, rate: [0.95, 1.05] },
        ]
    case 'buckle':
      if (event.material === 'toothpaste') return [
        { group: 'bottle-crunch', gain: 0.26, rate: [1.18, 1.32], duration: 0.16 },
        { group: 'melon-pulp', gain: 0.76, rate: [1.08, 1.24], lowpass: 2700, cooldown: 0.19 },
      ]
      // Thin foil crackles over the wet paint.
      if (event.material.endsWith('paint')) return [
        { group: 'can-crush', gain: 0.24, rate: [1.5, 1.75], duration: 0.16 },
        { group: 'melon-pulp', gain: 0.62, rate: [1.16, 1.34], lowpass: 2900, cooldown: 0.19 },
      ]
      if (event.material === 'bulb') return [{ group: 'can-crush', gain: 0.58, rate: [1.15, 1.24], duration: 0.25 }]
      if (event.material === 'laptop') return [{ group: 'can-crush', gain: 0.53, rate: [0.75, 0.85], duration: 0.18 }]
      // The thin handle bends first. The front, the back and the case follow.
      if (event.material === 'alarmclock') return event.fragment ? [{ group: 'car-fold', gain: 0.26, rate: [1.6, 1.75], duration: 0.3 }]
        : [{ group: 'can-crush', gain: 0.5, rate: [0.72, 0.82], lowpass: 2400 }, { group: 'car-fold', gain: 0.24, rate: [1.05, 1.15], lowpass: 2600 }]
      if (event.material === 'toycar') return [{ group: 'car-fold', gain: 0.62, rate: [1.1, 1.25] }]
      // Thin spun metal, first the lid or the base and then the other.
      if (event.material === 'lavalamp') return [{ group: 'can-crush', gain: 0.78, rate: [0.82, 0.98] }]
      if (event.material === 'carton') return [{ group: 'bottle-crunch', gain: 0.42, rate: [0.55, 0.75] }]
      return event.material === 'can'
      ? [{ group: 'can-crush', gain: 0.9, rate: [0.85, 1.1] }]
      : [{ group: 'bottle-crunch', gain: 0.51, rate: [0.94, 1.18] }]
    case 'squish':
      if (event.material === 'lavalamp') return [{ group: 'melon-pulp', gain: 0.3, rate: [0.8, 0.98], lowpass: 2200, cooldown: 0.12 }]
      if (event.material === 'clay') return [{ group: 'melon-pulp', gain: 0.68, rate: [0.72, 0.84], lowpass: 1700 }]
      if (event.material === 'shiba') return [{ group: 'rubber-squeak', gain: 0.38, rate: [1.08, 1.32] }]
      return [{ group: 'rubber-squeak', gain: 0.45, rate: [0.9, 1.2] }]
    // Knocking against the nozzle on the way up, muffled by the hose.
    case 'swallow': return surfaceShots({ ...event, kind: 'impact' }).map(shot => {
      const [low, high] = shot.rate ?? [0.95, 1.05]
      return { ...shot, rate: [low * 0.82, high * 0.82], lowpass: Math.min(shot.lowpass ?? Infinity, 3600) }
    })
    // Bed springs, sped up to the pitch of a much smaller coil. The wheels of a clock clatter down after its springs.
    case 'spring':
      if (event.material === 'alarmclock') return [
        { group: 'spring-land', gain: 0.55, rate: [1.35, 1.5] },
        { group: 'coin-spill', gain: 0.4, rate: [0.82, 0.92], delay: 0.06 },
      ]
      if (event.material === 'toycar') return [{ group: 'spring-squeeze', gain: 0.34, rate: [2, 2.3] }]
      return [{ group: 'spring-squeeze', gain: 0.6, rate: [1.6, 1.85] }]
    case 'place': {
      if (event.material === 'chips') return [{ group: 'poker-stack', gain: 0.78, cooldown: 0.1 }]
      const touch = impactShots[event.material]
      // Let the keys finish rattling after the case touches down.
      if (event.material === 'keyboard') return [{ ...touch, gain: 0.39 }]
      return [{ ...touch, gain: touch.gain * 0.65, duration: event.material === 'glass' ? 0.48 : 0.11 }]
    }
  }
}

const bodyLayers: Partial<Record<WorkpieceId, Shot>> = {
  concrete: { group: 'concrete-knock', gain: 0.6, rate: [0.5, 0.58], lowpass: 260 },
  brick: { group: 'brick-hit', gain: 0.5, rate: [0.58, 0.66], lowpass: 300 },
  block: { group: 'brick-hit', gain: 0.42, rate: [0.66, 0.74], lowpass: 320 },
  crate: { group: 'wood-knock', gain: 0.46, rate: [0.5, 0.58], lowpass: 380 },
  melon: { group: 'melon-drop', gain: 0.42, rate: [0.6, 0.68], lowpass: 300 },
  laptop: { group: 'stone-hit', gain: 0.3, rate: [0.62, 0.7], lowpass: 420 },
  toycar: { group: 'ball-bounce', gain: 0.3, rate: [0.7, 0.8], lowpass: 420 },
}

// Pieces settling just after the break.
const debrisLayers: Partial<Record<WorkpieceId, Shot>> = {
  alarmclock: { group: 'glass-chip', gain: 0.22, rate: [1.15, 1.35], delay: 0.13 },
  glass: { group: 'glass-chip', gain: 0.3, rate: [0.95, 1.15], delay: 0.14 },
  bulb: { group: 'glass-chip', gain: 0.22, rate: [1.1, 1.3], delay: 0.1 },
  laptop: { group: 'glass-chip', gain: 0.2, rate: [0.9, 1.05], delay: 0.16 },
  toycar: { group: 'glass-chip', gain: 0.24, rate: [1, 1.2], delay: 0.14 },
  lavalamp: { group: 'glass-chip', gain: 0.26, rate: [1, 1.2], delay: 0.16 },
  tile: { group: 'stone-hit', gain: 0.24, rate: [1.9, 2.2], delay: 0.15 },
  mug: { group: 'stone-hit', gain: 0.22, rate: [1.8, 2.1], delay: 0.15 },
  concrete: { group: 'concrete-knock', gain: 0.32, rate: [0.9, 1.1], delay: 0.18 },
  block: { group: 'stone-hit', gain: 0.28, rate: [0.9, 1.05], delay: 0.16 },
  crate: { group: 'wood-knock', gain: 0.3, rate: [1.3, 1.6], delay: 0.16 },
}

const paintImpact: Shot = { group: 'can-crush', gain: 0.2, rate: [1.6, 1.85], duration: 0.1, lowpass: 3600 }

const impactShots: Record<WorkpieceId, Shot> = {
  paint: paintImpact, yellowpaint: paintImpact, redpaint: paintImpact,
  soap: { group: 'wood-knock', gain: 0.34, rate: [0.78, 0.9], lowpass: 1500, cooldown: 0.1 },
  ice: { group: 'ice-clink', gain: 0.43, rate: [0.68, 0.8], cooldown: 0.11 },
  disco: { group: 'glass-chip', gain: 0.38, rate: [0.94, 1.22], cooldown: 0.09 },
  magnets: { group: 'coin-ring', gain: 0.48, rate: [1.32, 1.7], duration: 0.095, cooldown: 0.065 },
  dolls: { group: 'wood-knock', gain: 0.46, rate: [1.12, 1.34], cooldown: 0.08 },
  crayons: { group: 'crayon-land', gain: 0.59, rate: [0.91, 1.03], lowpass: 4800, cooldown: 0.1 },
  geode: { group: 'stone-hit', gain: 0.78, rate: [0.78, 1.03], cooldown: 0.09 },
  piggy: { group: 'stone-hit', gain: 0.42, rate: [1.32, 1.56], cooldown: 0.085 },
  chips: { group: 'poker-clink', gain: 0.72, rate: [0.93, 1.08], cooldown: 0.045 },
  glass: { group: 'glass-set', gain: 0.78, rate: [1.04, 1.14], cooldown: 0.18 },
  crate: { group: 'wood-knock', gain: 0.63, rate: [0.81, 1.08] },
  carton: { group: 'bottle-crunch', gain: 0.28, rate: [0.6, 0.8] },
  melon: { group: 'melon-drop', gain: 0.62, rate: [0.88, 1] },
  egg: { group: 'wood-knock', gain: 0.2, rate: [1.74, 1.9], lowpass: 1760, cooldown: 0.18 },
  apple: { group: 'melon-drop', gain: 0.48, rate: [1.2, 1.4] },
  bulb: { group: 'glass-set', gain: 0.38, rate: [1.38, 1.49], cooldown: 0.18 },
  lavalamp: { group: 'glass-set', gain: 0.66, rate: [0.84, 0.92], lowpass: 4200, cooldown: 0.16 },
  mug: { group: 'glass-set', gain: 0.63, rate: [0.76, 0.84], lowpass: 3400, cooldown: 0.16 },
  concrete: { group: 'concrete-knock', gain: 0.95, rate: [0.82, 1.12], cooldown: 0.045 },
  laptop: { group: 'stone-hit', gain: 0.5, rate: [1.25, 1.4] },
  // On its tyres.
  toycar: { group: 'ball-bounce', gain: 0.5, rate: [1.05, 1.2], lowpass: 900, cooldown: 0.1 },
  // Its feet touch down one after the other.
  alarmclock: { group: 'clock-set', gain: 0.18, rate: [0.94, 1.06], duration: 0.12, cooldown: 0.12 },
  keyboard: { group: 'keyboard-land', gain: 0.52, rate: [0.94, 1.04], cooldown: 0.12 },
  brick: { group: 'stone-hit', gain: 0.9, rate: [0.85, 1.1] },
  tile: { group: 'stone-hit', gain: 0.6, rate: [1.4, 1.8] },
  block: { group: 'brick-hit', gain: 0.8, rate: [1.1, 1.3] },
  can: { group: 'can-crush', gain: 0.35, rate: [1.2, 1.5] },
  toothpaste: { group: 'bottle-crunch', gain: 0.23, rate: [1.18, 1.34], duration: 0.1 },
  bottle: { group: 'bottle-crunch', gain: 0.35, rate: [1.1, 1.3] },
  clay: { group: 'melon-drop', gain: 0.45, rate: [0.88, 1], lowpass: 1100 },
  ball: { group: 'ball-bounce', gain: 0.7, rate: [0.9, 1.1] },
  spring: { group: 'spring-land', gain: 0.42, rate: [0.97, 1.1] },
  shiba: { group: 'ball-bounce', gain: 0.46, rate: [0.85, 1.04] },
}
