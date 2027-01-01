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
  paintedEnd: { x: 0, y: 0, z: -quarter, w: quarter },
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
  pieces: SharedScene['pieces'], speed: number,
  head: SharedScene['head'] = 'flat', fixture: SharedScene['fixture'] = 'none', force = 2500): ScenePreset {
  return {
    id, name, category, teaser, thumbnail: new URL(`./${id}.jpg`, import.meta.url).href,
    scene: { head, fixture, speed, force, pieces },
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

function dominoEffect() {
  // Only the taller starter reaches the wedge. The others run past its front edge, clear of the column.
  const tiles = Array.from({ length: 6 }, (_, i) =>
    piece('tile', i === 0 ? 0.85 : 0.58, -0.063 - i * 0.105, 0.585, 0, rotations.paintedEnd))
  const chipHeight = height('chips', 0.5)
  const towers = [0.38, 0.79].flatMap(z => [
    ...Array.from({ length: 7 }, (_, i) => piece('chips', 0.5, -0.84, z, i * chipHeight)),
    piece('lavalamp', 0.55, -0.84, z, 7 * chipHeight),
  ])
  return [...tiles, ...towers]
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

const supports = [-0.46, 0.46].map(x => piece('brick', 0.5, x, 0, 0, rotations.end))
const springHeight = height('spring', 0.8)
const bridgeHeight = workpieceDefinitions.brick.dimensions.width / 2

export const scenePresets: readonly ScenePreset[] = [
  preset('bubble-wrap', 'Bubble Wrap', 'Satisfying', 'Pop nine bulbs in a wave from the back row to the front.',
    Array.from({ length: 9 }, (_, i) =>
      piece('bulb', 0.94 - i * 0.055, (i % 3 - 1) * 0.59, (Math.floor(i / 3) - 1) * 0.59)), 0.35),
  preset('rainbow-waterfall', 'Rainbow Waterfall', 'Satisfying', 'Pierce the cube and spill colored magnets down the sides of the pedestal.',
    [piece('brick', 0.6, 0, 0, 0, rotations.end), piece('magnets', 0.95, 0, 0, workpieceDefinitions.brick.dimensions.width * 0.6)], 0.4, 'point'),
  preset('forbidden-ice-cream', 'Forbidden Ice Cream', 'Satisfying', 'Squeeze the rainbow filling out between two ceramic wafers.',
    stack(['tile', 1], ['clay', 0.75], ['tile', 1]), 0.4),
  // Each nozzle points past the next tube, with room on the bed for its ribbon to curl.
  preset('mint-condition', 'Mint Condition', 'Satisfying', 'Squeeze four ribbons of toothpaste from a pinwheel of tubes.', [
    piece('toothpaste', 0.6, 0.24, 0.42), piece('toothpaste', 0.6, 0.42, -0.24, 0, rotations.sideways),
    piece('toothpaste', 0.6, -0.24, -0.42, 0, rotations.reversed), piece('toothpaste', 0.6, -0.42, 0.24, 0, rotations.reversedSideways),
  ], 0.3),
  preset('karate-chop', 'Karate Chop', 'Satisfying', 'Chop through five tiles in a single stroke.', [
    ...[-0.4, 0.4].map(x => piece('brick', 0.5, x, 0, 0, rotations.sideways)),
    ...[0, 1, 2, 3, 4].map(i => piece('tile', 1, 0, 0, height('brick', 0.5) + i * height('tile', 1))),
  ], 0.5, 'wedge'),
  preset('great-wall', 'The Great Wall', 'Satisfying', 'Drive a wedge down through four staggered courses of bricks.',
    [3, 2, 3, 2].flatMap((count, row) => Array.from({ length: count }, (_, i) =>
      piece('brick', 0.55, (i - (count - 1) / 2) * 0.6, 0, row * height('brick', 0.55)))), 0.4, 'wedge'),
  preset('worst-jenga', "The World's Worst Jenga", 'Chaos', 'Punch straight through five alternating layers of bricks.',
    Array.from({ length: 5 }, (_, row) => [-0.17, 0.17].map(offset =>
      piece('brick', 0.53, row % 2 ? offset : 0, row % 2 ? 0 : offset, row * height('brick', 0.53),
        row % 2 ? rotations.sideways : rotations.upright))).flat(), 0.5, 'cylinder'),
  preset('gumball-machine', 'The Gumball Machine', 'Chaos', 'Crack the glass stand and scatter a cube of magnetic gumballs.', [
    ...[-0.28, 0.28].map(x => piece('glass', 0.5, x)),
    piece('tile', 0.9, 0, 0, height('glass', 0.5)),
    piece('magnets', 0.72, 0, 0, height('glass', 0.5) + height('tile', 0.9)),
  ], 0.55),
  // Catch the side of the upper car so the wedge can continue through the deck.
  preset('parking-garage', 'The Parking Garage', 'Chaos', 'Crush the upstairs car and drop the deck onto the one below.', [
    piece('toycar', 0.62), ...[-0.57, 0.57].map(x => piece('brick', 0.5, x, 0, 0, rotations.end)),
    piece('tile', 1.45, 0, 0, bridgeHeight),
    piece('toycar', 0.85, 0, 0.25, bridgeHeight + height('tile', 1.45), rotations.reversed),
  ], 0.45, 'wedge'),
  preset('bottle-pyramid', 'Bottle Pyramid', 'Chaos', 'Bring down six glass bottles in a chain reaction.',
    bottlePyramid(), 0.55),
  preset('casino-heist', 'Casino Heist', 'Chaos', 'Break the bank and send two towers of poker chips flying.', [
    piece('piggy', 0.68),
    ...[-0.66, 0.66].flatMap(x => Array.from({ length: 12 }, (_, i) =>
      piece('chips', 0.75, x, 0, i * height('chips', 0.75)))),
  ], 0.6),
  preset('lava-on-the-rocks', 'Lava on the Rocks', 'Chaos', 'Spill glowing wax over ice, then shatter the cubes.', [
    ...[-0.55, 0.55].map(x => piece('lavalamp', 0.8, x, 0.28)),
    piece('ice', 0.65, 0, 0.28), ...[-0.43, 0.43].map(x => piece('ice', 0.65, x, -0.35)),
  ], 0.55),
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
  preset('trampoline', 'Trampoline', 'Experiments', 'Punch through the springboard and scatter the poker chips.', [
    ...[-0.33, 0.33].flatMap(x => [-0.33, 0.33].map(z => piece('spring', 0.65, x, z))),
    piece('tile', 1.25, 0, 0, height('spring', 0.65)),
    ...[-0.38, 0.38].flatMap(x => Array.from({ length: 3 }, (_, i) =>
      piece('chips', 0.5, x, 0, height('spring', 0.65) + height('tile', 1.25) + i * height('chips', 0.5)))),
  ], 0.75, 'cylinder', 'none', 3000),
  // Enough force to break the rigidly supported tile while the spring still has travel.
  preset('shock-absorber', 'Shock Absorber', 'Experiments', 'Two identical tiles. Can a spring save one?', [
    piece('spring', 0.8, -0.5), piece('brick', springHeight / workpieceDefinitions.brick.dimensions.width, 0.5, 0, 0, rotations.end),
    ...[-0.5, 0.5].map(x => piece('tile', 0.85, x, 0, springHeight)),
  ], 0.35, 'flat', 'none', 800),
  preset('glass-vs-plastic', 'Glass vs. Plastic', 'Experiments', 'Watch two bottles meet the plate together. One folds, one shatters.', [
    piece('glass', height('bottle', 1) / height('glass', 1), -0.42), piece('bottle', 1, 0.42),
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
  // Challenges are played in this order.
  preset('save-the-egg', 'Save the Egg', 'Challenges', 'Can you crack the bridge and keep the egg intact?',
    [...supports, piece('egg', 0.55), piece('brick', 1, 0, 0, bridgeHeight)], 0.25, 'wedge'),
  preset('safe-parking', 'Safe Parking', 'Challenges', 'Can you collapse the crate without damaging the car?',
    [...supports, piece('toycar', 0.65, 0, 0, 0, rotations.reversedSideways), piece('crate', 0.8, 0, 0, bridgeHeight)], 0.25, 'point'),
  // Each bulb is about 11 cm shorter than the last, which leaves half a second to react.
  preset('last-bulb', 'Last Bulb', 'Challenges', 'Can you pop four bulbs and save the smallest?', [
    piece('bulb', 1, -0.66, 0.3), piece('bulb', 0.88, -0.2, -0.4), piece('bulb', 0.76, 0.2, 0.3),
    piece('bulb', 0.64, 0.52, -0.3), piece('bulb', 0.5, 0.75, 0.35),
  ], 0.25),
  preset('mission-impossible', 'Mission Impossible', 'Challenges', 'Free the coins without popping either bulb.', [
    ...supports, piece('bulb', 0.55, -0.105, 0.14), piece('bulb', 0.55, 0.105, -0.14),
    piece('tile', 1.2, 0, 0, bridgeHeight),
    piece('piggy', 0.65, 0, 0, bridgeHeight + height('tile', 1.2)),
  ], 0.5, 'wedge'),
  preset('defuse-the-bomb', 'Defuse the Bomb', 'Challenges', 'Break the alarm clock without popping either bulb.', [
    piece('alarmclock', 1), ...[-0.69, 0.69].map(x => piece('bulb', 0.69, x)),
  ], 0.3),
  preset('dont-wake-the-dog', "Don't Wake the Dog", 'Challenges', 'Break the tile roof and stop before the press touches the Shiba.', [
    piece('shiba', 0.68),
    ...[-0.44, 0.44].map(x => piece('tile', 0.95, x, 0, 0, rotations.end)),
    piece('tile', 1.1, 0, 0, workpieceDefinitions.tile.dimensions.width * 0.95),
  ], 0.25),
  preset('domino-effect', 'Domino Effect', 'Challenges', 'Topple all six tiles in one downstroke to shatter both lava lamps. Keep the wedge off the lamps.',
    dominoEffect(), 0.55, 'wedge'),
  preset('glass-castle', 'The Glass Castle', 'Challenges', 'Send a glass shard at least 200 cm from its bottle’s starting point.', [
    ...[-0.37, 0.37].flatMap(x => [-0.37, 0.37].map(z => piece('glass', 0.5, x, z))),
    piece('tile', 1.1, 0, 0, height('glass', 0.5)),
    piece('glass', 0.6, 0, 0, height('glass', 0.5) + height('tile', 1.1)),
  ], 0.55),
  // The apples keep the melon from rolling away.
  preset('smoothie', 'Smoothie', 'Challenges', 'Cover 30% of the bed with wet fruit prints from the melon and apples.', [
    piece('melon', 0.9), ...[-0.4, 0.4].flatMap(x => [-0.4, 0.4].map(z => piece('apple', 0.5, x, z))),
  ], 0.5),
  preset('color-bomb', 'Color Bomb', 'Challenges', 'Mix blue and yellow on the bed to make 200 cm² of green paint.', [
    piece('tile', 0.5), piece('paint', 0.63, -0.61), piece('redpaint', 0.63, 0.61, 0, 0, rotations.reversed),
    piece('yellowpaint', 0.63, 0, 0.61, 0, rotations.sideways),
  ], 0.35),
  preset('weakest-link', 'The Weakest Link', 'Challenges', 'Predict which layer will fracture first, then test your prediction.',
    stack(['brick', 0.75], ['ice', 0.65], ['soap', 0.85], ['tile', 0.85]), 0.3, 'wedge'),
]

export const challenges = scenePresets.filter(({ category }) => category === 'Challenges')

// These setups are expensive to settle at runtime. Bake their resting worlds ahead of time.
export const softBodyPresets = scenePresets.filter(({ scene }) =>
  scene.pieces.some(piece => workpieceDefinitions[piece.id].representation !== 'rigid'))

export function surprisePreset(choices: readonly ScenePreset[], previous?: ScenePreset) {
  const pool = choices.length > 1 ? choices.filter(preset => preset !== previous) : choices
  return pool[Math.floor(Math.random() * pool.length)]
}
