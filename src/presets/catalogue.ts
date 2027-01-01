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

function bounds(id: WorkpieceId, scale: number, orientation = rotations.upright) {
  // Shells start at their base, and some rigid colliders are off-centre.
  const pose = { position: { x: 0, y: 0, z: 0 }, orientation }
  return placedBounds(createPlacementDraft(workpieceDefinitions[id], pose), pose, scale)
}

function piece(id: WorkpieceId, scale: number, x = 0, z = 0, bottom = 0, orientation = rotations.upright) {
  const position = { x, y: bottom - bounds(id, scale, orientation).min.y, z }
  return { id, scale, pose: { position, orientation } }
}

function preset(id: string, name: string, category: ScenePreset['category'], teaser: string,
  pieces: SharedScene['pieces'], speed: number, head: SharedScene['head'] = 'flat', fixture: SharedScene['fixture'] = 'none'): ScenePreset {
  return {
    id, name, category, teaser, thumbnail: new URL(`./${id}.jpg`, import.meta.url).href,
    scene: { head, fixture, speed, force: 2500, pieces },
  }
}

function height(id: WorkpieceId, scale: number) {
  const { min, max } = bounds(id, scale)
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
    ...[-stop, stop].map(x => piece('brick', stopScale, x, 0, 0, rotations.sideways)),
    ...[-1, 0, 1].map(i => piece('glass', scale, i * pitch, 0, 0, rotations.bottleOnSide)),
    ...[-0.5, 0.5].map(i => piece('glass', scale, i * pitch, 0, rise, rotations.bottleOnSide)),
    piece('glass', scale, 0, 0, rise * 2, rotations.bottleOnSide),
  ]
}

// Pairs of tiles lean together, three below and two above, with flat ones on top of each storey.
function houseOfCards() {
  const scale = 0.5
  const lean = Math.PI / 9
  const width = workpieceDefinitions.tile.dimensions.width * scale
  const thickness = height('tile', scale)
  const foot = (width * Math.sin(lean) + thickness * Math.cos(lean)) / 2
  const storey = width * Math.cos(lean) + thickness * Math.sin(lean)
  const pitch = width + 0.004
  // The painted faces point outwards.
  const turn = (Math.PI / 2 - lean) / 2
  return [3, 2].flatMap((pairs, row) => {
    const bottom = row * (storey + thickness)
    return Array.from({ length: pairs }, (_, i) => {
      const x = (i - (pairs - 1) / 2) * pitch
      const pair = [-1, 1].map(side => piece('tile', scale, x + side * foot, 0, bottom,
        { x: 0, y: 0, z: -side * Math.sin(turn), w: Math.cos(turn) }))
      return i ? [...pair, piece('tile', scale, x - pitch / 2, 0, bottom + storey)] : pair
    }).flat()
  })
}

// Six tubes point their nozzles at the middle of the bed.
function paintWheel() {
  const colors = ['paint', 'yellowpaint', 'redpaint'] as const
  return Array.from({ length: 6 }, (_, i) => {
    const angle = i * Math.PI / 3
    return piece(colors[i % 3], 0.6, -0.54 * Math.cos(angle), 0.54 * Math.sin(angle), 0,
      { x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) })
  })
}

const supports = [-0.46, 0.46].map(x => piece('brick', 0.5, x, 0, 0, rotations.end))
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
    piece('toothpaste', 0.6, 0.24, 0.42), piece('toothpaste', 0.6, 0.42, -0.24, 0, rotations.sideways),
    piece('toothpaste', 0.6, -0.24, -0.42, 0, rotations.reversed), piece('toothpaste', 0.6, -0.42, 0.24, 0, rotations.reversedSideways),
  ], 0.3),
  preset('action-painting', 'Action Painting', 'Satisfying', 'Mix red, yellow and blue from six tubes of paint.',
    paintWheel(), 0.45),
  preset('karate-chop', 'Karate Chop', 'Satisfying', 'Chop through five tiles in a single stroke.', [
    ...[-0.4, 0.4].map(x => piece('brick', 0.5, x, 0, 0, rotations.sideways)),
    ...[0, 1, 2, 3, 4].map(i => piece('tile', 1, 0, 0, height('brick', 0.5) + i * height('tile', 1))),
  ], 0.5, 'wedge'),
  preset('gem-rush', 'Gem Rush', 'Satisfying', 'Crush three dull rocks into a carpet of amethyst.',
    [piece('geode', 0.7, -0.45, 0.35), piece('geode', 0.7, 0.45, 0.35), piece('geode', 0.7, 0, -0.42)], 0.35),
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
  preset('house-of-cards', 'House of Cards', 'Chaos', 'Bring thirteen carefully balanced tiles crashing down.',
    houseOfCards(), 0.3),
  // The apples keep the melon from rolling away.
  preset('smoothie', 'Smoothie', 'Chaos', 'Burst a melon, then press the four apples around it.', [
    piece('melon', 0.9), ...[-0.4, 0.4].flatMap(x => [-0.4, 0.4].map(z => piece('apple', 0.5, x, z))),
  ], 0.5),
  preset('rush-hour', 'Rush Hour', 'Chaos', 'Flatten four cars and send their wheels flying.', [
    piece('toycar', 0.7, -0.5, 0.3), piece('toycar', 0.7, 0.5, 0.3, 0, rotations.reversed),
    piece('toycar', 0.7, -0.3, -0.45, 0, rotations.sideways), piece('toycar', 0.7, 0.3, -0.45, 0, rotations.reversedSideways),
  ], 0.4),
  preset('jawbreaker', 'Jawbreaker', 'Experiments', 'Split a geode with the wedge to reveal its crystals.',
    [piece('geode', 0.75, 0, 0, 0.3)], 0.4, 'wedge', 'vblock'),
  preset('double-trouble', 'Double Trouble', 'Experiments', 'Will the rind split at the point or on the spikes?',
    [piece('melon', 0.9, 0, 0, 0.2)], 0.35, 'point', 'spikes'),
  preset('last-one-standing', 'Last One Standing', 'Experiments', 'Five objects go under the press. Which one gets back up?', [
    piece('shiba', 0.8), piece('mug', 0.55, -0.58, 0.45), piece('egg', 0.65, 0.55, 0.45),
    piece('glass', 0.55, -0.55, -0.45), piece('bulb', 0.7, 0.55, -0.45),
  ], 0.5),
  preset('walking-on-eggshells', 'Walking on Eggshells', 'Experiments', 'Six eggs carry a brick. Which cracks first?', [
    ...[-0.3, 0, 0.3].flatMap(x => [-0.16, 0.16].map(z => piece('egg', 0.5, x, z))),
    piece('brick', 0.9, 0, 0, height('egg', 0.5)),
  ], 0.3),
  preset('save-the-egg', 'Save the Egg', 'Challenges', 'Can you crack the bridge and keep the egg intact?',
    [...supports, piece('egg', 0.55), piece('brick', 1, 0, 0, bridgeHeight)], 0.25, 'wedge'),
  preset('safe-parking', 'Safe Parking', 'Challenges', 'Can you collapse the crate without damaging the car?',
    [...supports, piece('toycar', 0.65, 0, 0, 0, rotations.reversedSideways), piece('crate', 0.8, 0, 0, bridgeHeight)], 0.25, 'point'),
  preset('nested-destruction', 'Nested Destruction', 'Challenges', 'Can you split every shell and leave the smallest doll intact?',
    [piece('dolls', 1)], 0.25, 'cylinder'),
  // Each bulb is about 11 cm shorter than the last, which leaves half a second to react.
  preset('last-bulb', 'Last Bulb', 'Challenges', 'Can you pop four bulbs and save the smallest?', [
    piece('bulb', 1, -0.66, 0.3), piece('bulb', 0.88, -0.2, -0.4), piece('bulb', 0.76, 0.2, 0.3),
    piece('bulb', 0.64, 0.52, -0.3), piece('bulb', 0.5, 0.75, 0.35),
  ], 0.25),
]

// These setups are expensive to settle at runtime. Bake their resting worlds ahead of time.
export const softBodyPresets = scenePresets.filter(({ scene }) =>
  scene.pieces.some(piece => workpieceDefinitions[piece.id].representation !== 'rigid'))

export function surprisePreset(choices: readonly ScenePreset[], previous?: ScenePreset) {
  const pool = choices.length > 1 ? choices.filter(preset => preset !== previous) : choices
  return pool[Math.floor(Math.random() * pool.length)]
}
