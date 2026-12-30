import { workpieceDefinitions, type WorkpieceId } from '../objects/workpieceDefinitions'
import { createPlacementDraft, placedBounds } from '../simulation/placementDraft'
import type { SharedScene } from '../simulation/sharedScene'

export const presetCategories = ['Satisfying', 'Chaos', 'Experiments', 'Challenges'] as const

export type ScenePreset = {
  readonly id: string
  readonly name: string
  readonly teaser: string
  readonly category: typeof presetCategories[number]
  readonly thumbnail: string
  readonly scene: SharedScene
}

const quarter = Math.SQRT1_2
// Rest a flat face of the bottle's 24-sided collider on the bed instead of balancing on an edge.
const bottleRoll = Math.PI / 24
const sin = quarter * Math.sin(bottleRoll / 2)
const cos = quarter * Math.cos(bottleRoll / 2)
const rotations = {
  upright: { x: 0, y: 0, z: 0, w: 1 },
  bottleOnSide: { x: cos, y: sin, z: sin, w: cos },
  sideways: { x: 0, y: quarter, z: 0, w: quarter },
  reversed: { x: 0, y: 1, z: 0, w: 0 },
  reversedSideways: { x: 0, y: -quarter, z: 0, w: quarter },
  end: { x: 0, y: 0, z: quarter, w: quarter },
}

function bounds(id: WorkpieceId, scale: number, turn: keyof typeof rotations) {
  // Shells start at their base, and some rigid colliders are off-centre.
  const pose = { position: { x: 0, y: 0, z: 0 }, orientation: rotations[turn] }
  return placedBounds(createPlacementDraft(workpieceDefinitions[id], pose), pose, scale)
}

function piece(id: WorkpieceId, scale: number, x = 0, z = 0, bottom = 0, turn: keyof typeof rotations = 'upright') {
  const position = { x, y: bottom - bounds(id, scale, turn).min.y, z }
  return { id, scale, pose: { position, orientation: rotations[turn] } }
}

function preset(id: string, name: string, category: ScenePreset['category'], teaser: string,
  pieces: SharedScene['pieces'], speed: number, head: SharedScene['head'] = 'flat', fixture: SharedScene['fixture'] = 'none'): ScenePreset {
  return {
    id, name, category, teaser, thumbnail: new URL(`./${id}.jpg`, import.meta.url).href,
    scene: { head, fixture, speed, force: 2500, pieces },
  }
}

function height(id: WorkpieceId, scale: number) {
  const { min, max } = bounds(id, scale, 'upright')
  return max.y - min.y
}

function stack(...layers: [id: WorkpieceId, scale: number][]) {
  let bottom = 0
  return layers.map(([id, scale]) => {
    const layer = piece(id, scale, 0, 0, bottom)
    bottom += height(id, scale)
    return layer
  })
}

function bottlePyramid() {
  const scale = 0.75
  const stopScale = 0.6
  const diameter = workpieceDefinitions.glass.dimensions.width * scale
  const pitch = diameter * Math.cos(bottleRoll)
  const rise = pitch * Math.sqrt(3) / 2
  const stop = pitch + diameter / 2 + workpieceDefinitions.brick.dimensions.depth * stopScale / 2
  return [
    ...[-stop, stop].map(x => piece('brick', stopScale, x, 0, 0, 'sideways')),
    ...[-1, 0, 1].map(i => piece('glass', scale, i * pitch, 0, 0, 'bottleOnSide')),
    ...[-0.5, 0.5].map(i => piece('glass', scale, i * pitch, 0, rise, 'bottleOnSide')),
    piece('glass', scale, 0, 0, rise * 2, 'bottleOnSide'),
  ]
}

const supports = [-0.46, 0.46].map(x => piece('brick', 0.5, x, 0, 0, 'end'))
const bridgeHeight = workpieceDefinitions.brick.dimensions.width / 2

export const scenePresets: readonly ScenePreset[] = [
  preset('rainbow-sandwich', 'Rainbow Sandwich', 'Satisfying', 'Flatten eighteen layers of colored clay.',
    stack(['clay', 0.55], ['clay', 0.55], ['clay', 0.55]), 0.5),
  preset('accordion', 'Accordion', 'Satisfying', 'Watch two cans fold into a stack of pleats.',
    stack(['can', 0.6], ['can', 0.6]), 0.45),
  preset('wax-factory', 'Wax Factory', 'Satisfying', 'Snap two bundles of crayons into a carpet of wax.',
    [-0.4, 0.4].map(z => piece('crayons', 0.9, 0, z)), 0.7),
  // Each nozzle points past the next tube, with room on the bed for its ribbon to curl.
  preset('mint-condition', 'Mint Condition', 'Satisfying', 'Squeeze four ribbons of toothpaste from a pinwheel of tubes.', [
    piece('toothpaste', 0.6, 0.24, 0.42), piece('toothpaste', 0.6, 0.42, -0.24, 0, 'sideways'),
    piece('toothpaste', 0.6, -0.24, -0.42, 0, 'reversed'), piece('toothpaste', 0.6, -0.42, 0.24, 0, 'reversedSideways'),
  ], 0.3),
  // Two low side stops keep the bottom row from rolling out under the upper tiers.
  preset('bottle-pyramid', 'Bottle Pyramid', 'Chaos', 'Bring down six glass bottles in a chain reaction.',
    bottlePyramid(), 0.55),
  preset('payday', 'Payday', 'Chaos', 'Crack three piggy banks and follow the coins.',
    [-0.62, 0, 0.62].map(x => piece('piggy', 0.65, x)), 0.7),
  preset('monday-morning', 'Monday Morning', 'Chaos', 'Send keycaps, clock parts and coffee mug shards flying.', [
    piece('laptop', 0.8, -0.32, -0.32), piece('keyboard', 1, -0.28, 0.58),
    piece('mug', 0.6, 0.64, 0.42), piece('alarmclock', 0.72, 0.62, -0.42),
  ], 0.65),
  preset('disco-inferno', 'Disco Inferno', 'Chaos', 'Catch the mirror tiles scattering through glowing wax in slow motion.', [
    piece('disco', height('lavalamp', 0.75) / height('disco', 1)),
    ...[-0.65, 0.65].map(x => piece('lavalamp', 0.75, x)),
  ], 0.5),
  preset('glass-vs-plastic', 'Glass vs Plastic', 'Experiments', 'Two bottles at the same height. Which bottle gives way first?',
    [piece('glass', 0.72, -0.38), piece('bottle', 0.848, 0.38)], 0.45),
  preset('jawbreaker', 'Jawbreaker', 'Experiments', 'Split a geode with the wedge to reveal its crystals.',
    [piece('geode', 0.75, 0, 0, 0.3)], 0.4, 'wedge', 'vblock'),
  preset('double-trouble', 'Double Trouble', 'Experiments', 'Will the rind split at the point or on the spikes?',
    [piece('melon', 0.9, 0, 0, 0.2)], 0.35, 'point', 'spikes'),
  preset('the-weakest-link', 'The Weakest Link', 'Experiments', 'Brick, clay, brick. Which layer will give way first?',
    stack(['brick', 0.75], ['clay', 0.6], ['brick', 0.75]), 0.3),
  preset('save-the-egg', 'Save the Egg', 'Challenges', 'Can you crack the bridge and keep the egg intact?',
    [...supports, piece('egg', 0.55), piece('brick', 1, 0, 0, bridgeHeight)], 0.25, 'wedge'),
  preset('precision-strike', 'Precision Strike', 'Challenges', 'Break only the middle bottle.',
    [-0.58, 0, 0.58].map(x => piece('glass', 0.75, x)), 0.3, 'point'),
  preset('safe-parking', 'Safe Parking', 'Challenges', 'Can you collapse the crate without damaging the car?',
    [...supports, piece('toycar', 0.65, 0, 0, 0, 'reversedSideways'), piece('crate', 0.8, 0, 0, bridgeHeight)], 0.25, 'point'),
  preset('nested-destruction', 'Nested Destruction', 'Challenges', 'Can you split every shell and leave the smallest doll intact?',
    [piece('dolls', 1)], 0.25, 'cylinder'),
]

// These setups are expensive to settle at runtime. Bake their resting worlds ahead of time.
export const softBodyPresets = scenePresets.filter(({ scene }) =>
  scene.pieces.some(piece => workpieceDefinitions[piece.id].representation !== 'rigid'))

export function surprisePreset(choices: readonly ScenePreset[], previous?: ScenePreset) {
  const pool = choices.length > 1 ? choices.filter(preset => preset !== previous) : choices
  return pool[Math.floor(Math.random() * pool.length)]
}
