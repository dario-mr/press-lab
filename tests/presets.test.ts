import { init } from '@dimforge/rapier3d-compat'
import { afterEach, assert, beforeAll, beforeEach, expect, it } from 'vitest'
import { toothpasteTube } from '../src/objects/toothpaste'
import { bindObjectives } from '../src/simulation/ChallengeAttempt'
import { scenePresets } from '../src/presets/catalogue'
import { boundsFor } from '../src/simulation/placementDraft'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'
import { decodeScene, encodeScene, sharingProblem } from '../src/simulation/sharedScene'
import { brickClayStack } from './brickClayStack'

function setup(id: string) {
  return scenePresets.find(preset => preset.id === id)!.scene
}

const jawbreaker = setup('jawbreaker')
let sim: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { sim = new PressSimulation('empty') })
afterEach(() => sim.dispose())

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) sim.advance(fixedStep)
}

it('gives each preset a distinct ID and thumbnail', () => {
  expect(scenePresets).toHaveLength(33)
  expect(new Set(scenePresets.map(preset => preset.id)).size).toBe(scenePresets.length)
  expect(new Set(scenePresets.map(preset => preset.thumbnail)).size).toBe(scenePresets.length)
})

it.each(scenePresets)('round-trips the complete $id setup through a link', async ({ scene }) => {
  expect(sharingProblem(scene)).toBeUndefined()
  const decoded = await decodeScene(await encodeScene(scene))
  assert.isDefined(decoded)
  const { pieces, ...settings } = scene
  expect(decoded).toMatchObject(settings)
  expect(decoded.pieces).toHaveLength(pieces.length)
  // Links round coordinates to four decimals and normalize the decoded quaternion.
  pieces.forEach(({ id, scale, pose }, index) => {
    const restored = decoded.pieces[index]
    expect(restored.id).toBe(id)
    expect(restored.scale).toBeCloseTo(scale, 3)
    for (const axis of ['x', 'y', 'z'] as const) {
      expect(restored.pose.position[axis]).toBeCloseTo(pose.position[axis], 3)
      expect(restored.pose.orientation[axis]).toBeCloseTo(pose.orientation[axis], 3)
    }
    expect(restored.pose.orientation.w).toBeCloseTo(pose.orientation.w, 3)
  })
  expect(sim.loadSharedScene(decoded)).toBe(true)
  expect(sim.shareScene()).toEqual(decoded)
})

it.each(scenePresets)('opens $id at rest and intact from the first frame', ({ scene }) => {
  expect(sim.loadSharedScene(scene, { settle: true })).toBe(true)
  expect(sim.running).toBe(false)
  expect(sim.drainSoundEvents()).toHaveLength(0)
  const pieces = [...sim.workpieces.values()]
  expect(pieces).toHaveLength(scene.pieces.length)
  pieces.forEach((piece, index) => {
    expect(piece.damaged).toBe(false)
    // Soft bodies report their centre of mass, which can differ from the authored origin.
    const start = scene.pieces[index].pose.position
    const { x, y, z } = piece.authoredPose!.position
    expect(Math.hypot(x - start.x, y - start.y, z - start.z)).toBeLessThan(0.06)
  })

  // Starting the press must not dislodge a stack before the head reaches it.
  const poses = pieces.map(piece => piece.pose)
  sim.move('lower')
  run(90)
  expect(pieces.map(piece => piece.pose)).toEqual(poses)
})

it('brings the disco ball and both lava lamps to the plate together', () => {
  sim.loadSharedScene(setup('disco-inferno'), { settle: true })
  const tops = [...sim.workpieces.values()].map(item => boundsFor(item).max.y)
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(0.002)
})

it('squeezes a full ribbon from every tube in Mint Condition', () => {
  sim.loadSharedScene(setup('mint-condition'), { settle: true })
  const tubes = [...sim.workpieces.values()]
  sim.move('lower')
  run(120)
  for (const tube of tubes) {
    expect(tube.surface!.positions.length).toBe(3 * toothpasteTube.compact.vertexCount)
    expect(tube.surface!.paste).toBe(0)
  }
  run(780)
  const squeezed = tubes.map(tube => tube.surface!.paste!)
  for (const amount of squeezed) expect(amount).toBeGreaterThan(0.3)
  sim.move('raise')
  run(420)
  tubes.forEach((tube, i) => expect(tube.surface!.paste).toBeGreaterThanOrEqual(squeezed[i]))
})

it('holds the ram still on clay squashed between bricks', () => {
  sim.loadSharedScene(brickClayStack, { settle: true })
  sim.move('lower')
  run(700)
  sim.move('stop')
  run(60)
  const { gap, thrust } = sim.press
  expect(thrust).toBeGreaterThan(500)
  for (let i = 0; i < 60; i++) {
    run(1)
    expect(sim.canSpawn).toBe(true)
    expect(sim.press.gap).toBeCloseTo(gap, 5)
  }

  // Nothing is left to carry the load, so the gauge has to drop.
  sim.removeMany([...sim.workpieces.keys()])
  run(30)
  expect(sim.press.thrust).toBeLessThan(20)
  sim.move('raise')
  run(60)
  expect(sim.press.gap).toBeGreaterThan(gap + 0.1)
})

it('keeps the geode intact in the V-block until the wedge splits it', () => {
  expect(sim.loadSharedScene(jawbreaker)).toBe(true)
  const [stone] = sim.workpieces.values()
  run(240)
  expect(sim.running).toBe(false)
  expect(stone.fragments).toBeUndefined()
  expect(stone.pose!.position.x).toBeCloseTo(0, 1)
  sim.move('lower')
  for (let i = 0; i < 600 && !stone.fragments; i++) run(1)
  expect(stone.fragments).toHaveLength(2)
})

it('loads Jawbreaker over a crushed scene as one undoable edit', () => {
  const mug = sim.spawn('mug')!
  sim.move('lower')
  run(480)
  sim.move('stop')
  run(480)
  expect(mug.fragments).toBeDefined()
  const stain = { x: 0.35, y: 0, z: 0.1, turn: 0, size: 0.02, color: 0xff0000 }
  sim.residue.juice.push(stain)
  const before = sim.shareScene()
  const height = sim.plateY
  expect(sim.snapshot().atTop).toBe(false)

  expect(sim.loadSharedScene(jawbreaker)).toBe(true)
  expect(sim.snapshot()).toMatchObject({ atTop: true, soiled: false, workpieceCount: 1 })
  expect(sim.press.command).toBe('stop')
  expect(sim.shareScene()).toEqual(jawbreaker)

  sim.travelHistory('undo')
  expect(sim.shareScene()).toEqual(before)
  expect(sim.plateY).toBeCloseTo(height)
  expect(sim.workpieces.values().next().value?.fragments).toBeDefined()
  expect(sim.residue.juice).toEqual([stain])

  sim.travelHistory('redo')
  expect(sim.shareScene()).toEqual(jawbreaker)
  expect(sim.snapshot()).toMatchObject({ atTop: true, soiled: false })
})

it.each(['save-the-egg', 'safe-parking'])('rewards stopping after the first crack in %s', id => {
  sim.loadSharedScene(setup(id))
  run(300)
  const [, , protectedObject, roof] = sim.workpieces.values()
  const evaluate = bindObjectives(id, sim)
  expect(evaluate()).toMatchObject({ completed: 0, required: 1, satisfied: false, failure: undefined })
  sim.move('lower')
  for (let i = 0; i < 600 && !roof.damaged; i++) run(1)
  run(12)
  sim.move('stop')
  run(240)
  expect(roof.fragments).toBeDefined()
  expect(protectedObject.damaged).toBe(false)
  expect(evaluate()).toMatchObject({ completed: 1, satisfied: true })

  sim.move('lower')
  run(600)
  expect(protectedObject.damaged).toBe(true)
  expect(evaluate()).toMatchObject({ satisfied: false, failure: { reason: 'damage' } })
})

it.each([
  'worst-jenga', 'gumball-machine', 'glass-castle', 'rainbow-waterfall',
  'forbidden-ice-cream', 'bottle-pyramid',
  'monday-morning', 'double-trouble', 'mint-condition',
  'disco-inferno', 'house-of-cards',
  'smoothie', 'lava-on-the-rocks', 'glass-vs-plastic', 'weakest-link', 'walking-on-eggshells', 'last-bulb',
])(
  'damages every object under the press in %s', id => {
    sim.loadSharedScene(setup(id), { settle: true })
    const pieces = [...sim.workpieces.values()]
    sim.move('lower')
    for (let i = 0; i < 900 && pieces.some(piece => !piece.damaged); i++) run(1)
    for (const piece of pieces) expect(piece.damaged, piece.definition.id).toBe(true)
  },
)

it('squeezes all three colors before the center tile breaks', () => {
  sim.loadSharedScene(setup('color-bomb'), { settle: true })
  const [tile, ...tubes] = sim.workpieces.values()
  sim.move('lower')
  for (let i = 0; i < 800 && !tile.fragments; i++) run(1)
  expect(tile.fragments).toBeDefined()
  for (const tube of tubes) expect(tube.surface!.paste).toBeGreaterThan(0.1)
})

it('pops every bulb in order with a distinct beat between pops', () => {
  sim.loadSharedScene(setup('bubble-wrap'), { settle: true })
  sim.move('lower')
  for (const bulb of sim.workpieces.values()) {
    run(10)
    expect(bulb.damaged).toBe(false)
    for (let i = 0; i < 450 && !bulb.damaged; i++) run(1)
    expect(bulb.damaged).toBe(true)
  }
})

it('topples the whole line and shatters both lamps after the wedge stops', () => {
  sim.loadSharedScene(setup('domino-effect'), { settle: true })
  const pieces = [...sim.workpieces.values()]
  const tiles = pieces.filter(piece => piece.definition.id === 'tile')
  const lamps = pieces.filter(piece => piece.definition.id === 'lavalamp')
  const chips = pieces.filter(piece => piece.definition.id === 'chips')
  const start = tiles.map(tile => tile.pose!.position.x)
  const moved = (i: number) => start[i] - tiles[i].pose!.position.x > 0.03

  sim.move('lower')
  for (let i = 0; i < 300 && !moved(0); i++) run(1)
  sim.move('stop')
  expect(moved(0)).toBe(true)
  for (let i = 1; i < tiles.length; i++) {
    // The wedge stays above the followers. Each must wait for its neighbour.
    expect(sim.press.gap).toBeGreaterThan(boundsFor(tiles[i]).max.y)
    expect(moved(i)).toBe(false)
    for (let tick = 0; tick < 60 && !moved(i); tick++) run(1)
    expect(moved(i)).toBe(true)
  }
  expect(lamps.every(lamp => lamp.pose!.position.y > 0)).toBe(true)
  run(300)
  expect(tiles.every(tile => !tile.damaged)).toBe(true)
  expect(lamps).toHaveLength(2)
  expect(sim.residue.floorLiquid).toHaveLength(1)
  for (const lamp of lamps) {
    expect(lamp.fragments?.some(f => f.geometry.lamp?.kind === 'wax')).toBe(true)
  }
  expect(chips.filter(chip => chip.pose!.position.y < 0).length).toBeGreaterThan(chips.length / 2)
})

it('breaks through the parking deck and hits both cars', () => {
  sim.loadSharedScene(setup('parking-garage'), { settle: true })
  const [lower, , , deck, upper] = sim.workpieces.values()
  sim.move('lower')
  run(260)
  expect(upper.damaged).toBe(true)
  expect(lower.damaged).toBe(false)
  run(260)
  expect(deck.fragments).toBeDefined()
  expect(lower.damaged).toBe(true)
})

it('lets the player release the coins before hitting the bulbs', () => {
  sim.loadSharedScene(setup('mission-impossible'), { settle: true })
  const [, , front, back, , bank] = sim.workpieces.values()
  const evaluate = bindObjectives('mission-impossible', sim)
  expect(evaluate()).toMatchObject({ completed: 0, required: 1, satisfied: false, failure: undefined })
  sim.move('lower')
  run(200)
  sim.move('stop')
  run(120)
  expect(bank.fragments).toBeDefined()
  expect(front.damaged || back.damaged).toBe(false)
  expect(evaluate()).toMatchObject({ completed: 1, satisfied: true })
  sim.move('lower')
  run(240)
  expect(front.damaged || back.damaged).toBe(true)
  expect(evaluate()).toMatchObject({ satisfied: false, failure: { reason: 'damage' } })
})

it('opens the clock with time to spare before either bulb pops', () => {
  sim.loadSharedScene(setup('defuse-the-bomb'), { settle: true })
  const [clock, ...bulbs] = sim.workpieces.values()
  const evaluate = bindObjectives('defuse-the-bomb', sim)
  expect(evaluate()).toMatchObject({ completed: 0, required: 1, satisfied: false, failure: undefined })
  sim.move('lower')
  for (let i = 0; i < 600 && !clock.fragments; i++) run(1)
  expect(clock.fragments).toBeDefined()
  expect(evaluate().completed).toBe(0)
  // Wait for the glass to shatter, past the initial crack in the face.
  for (let i = 0; i < 600 && (clock.fragments?.length ?? 0) < 10; i++) run(1)
  expect(clock.fragments!.length).toBeGreaterThanOrEqual(10)
  run(45)
  sim.move('stop')
  run(120)
  expect(bulbs.every(bulb => !bulb.damaged)).toBe(true)
  expect(evaluate()).toMatchObject({ completed: 1, satisfied: true })
  sim.move('lower')
  run(180)
  expect(bulbs.every(bulb => bulb.damaged)).toBe(true)
  expect(evaluate()).toMatchObject({ satisfied: false, failure: { reason: 'damage' } })
})

it('leaves room to stop above the Shiba after the roof breaks', () => {
  sim.loadSharedScene(setup('dont-wake-the-dog'), { settle: true })
  const [dog, , , roof] = sim.workpieces.values()
  const height = boundsFor(dog).max.y
  const evaluate = bindObjectives('dont-wake-the-dog', sim)
  expect(evaluate()).toMatchObject({ completed: 0, required: 1, satisfied: false, failure: undefined })
  sim.move('lower')
  for (let i = 0; i < 600 && !roof.fragments; i++) run(1)
  expect(roof.fragments).toBeDefined()
  run(45)
  sim.move('stop')
  run(120)
  expect(sim.press.gap).toBeGreaterThan(height)
  expect(evaluate()).toMatchObject({ completed: 1, satisfied: true })
  sim.move('lower')
  run(180)
  expect(boundsFor(dog).max.y).toBeLessThan(height * 0.85)
  expect(evaluate()).toMatchObject({ satisfied: false, failure: { reason: 'contact' } })
})

it('cuts through all four courses of The Great Wall', () => {
  sim.loadSharedScene(setup('great-wall'), { settle: true })
  const bricks = [...sim.workpieces.values()]
  sim.move('lower')
  run(550)
  for (const index of [1, 3, 6, 8]) expect(bricks[index].fragments).toBeDefined()
})

it('breaks the bank and scatters chips from both stacks', () => {
  sim.loadSharedScene(setup('casino-heist'), { settle: true })
  const [bank, ...chips] = sim.workpieces.values()
  const starts = chips.map(chip => chip.pose!.position)
  sim.move('lower')
  run(430)
  expect(bank.fragments).toBeDefined()
  for (const side of [-1, 1]) {
    expect(chips.some((chip, i) => {
      const { x, z } = chip.pose!.position
      return Math.sign(starts[i].x) === side && Math.hypot(x - starts[i].x, z - starts[i].z) > 0.4
    })).toBe(true)
  }
})

it('snaps every tile in Karate Chop and leaves the bricks whole', () => {
  sim.loadSharedScene(setup('karate-chop'), { settle: true })
  sim.move('lower')
  run(600)
  expect([...sim.workpieces.values()].filter(piece => !piece.damaged).map(piece => piece.definition.id)).toEqual(['brick', 'brick'])
})

it('leaves only the Shiba standing in Last One Standing', () => {
  sim.loadSharedScene(setup('last-one-standing'), { settle: true })
  const pieces = [...sim.workpieces.values()]
  const [shiba] = pieces
  const height = shiba.height!
  sim.move('lower')
  run(600)
  expect(shiba.height!).toBeLessThan(0.5 * height)
  sim.move('raise')
  run(600)
  expect(shiba.height!).toBeGreaterThan(0.95 * height)
  expect(pieces.filter(piece => !piece.damaged)).toEqual([shiba])
})

it('cracks the brick before any egg in Walking on Eggshells', () => {
  sim.loadSharedScene(setup('walking-on-eggshells'), { settle: true })
  const pieces = [...sim.workpieces.values()]
  sim.move('lower')
  for (let i = 0; i < 900 && pieces.every(piece => !piece.damaged); i++) run(1)
  expect(pieces.filter(piece => piece.damaged).map(piece => piece.definition.id)).toEqual(['brick'])
})

it('leaves half a second to save the smallest bulb in Last Bulb', () => {
  sim.loadSharedScene(setup('last-bulb'), { settle: true })
  const bulbs = [...sim.workpieces.values()]
  const broken = () => bulbs.map(bulb => bulb.damaged)
  const evaluate = bindObjectives('last-bulb', sim)
  expect(evaluate()).toMatchObject({ completed: 0, required: 4, satisfied: false, failure: undefined })
  sim.move('lower')
  for (let i = 0; i < 900 && !bulbs[0].fragments; i++) run(1)
  expect(evaluate()).toMatchObject({ completed: 1, satisfied: false })
  for (let i = 0; i < 900 && !bulbs[3].damaged; i++) run(1)
  run(45)
  sim.move('stop')
  run(240)
  expect(broken()).toEqual([true, true, true, true, false])
  expect(evaluate()).toMatchObject({ completed: 4, satisfied: true })
  sim.move('lower')
  run(240)
  expect(broken()).toEqual([true, true, true, true, true])
  expect(evaluate()).toMatchObject({ satisfied: false, failure: { reason: 'damage' } })
})

it('keeps damage in a personal save and shares only the edited starting setup', async () => {
  const preset = setup('last-bulb')
  const original = structuredClone(preset)
  sim.loadSharedScene(preset)
  const [largest] = sim.workpieces.values()
  expect(sim.removeMany([largest.id])).toBe(true)
  sim.setSpeed(0.55)
  sim.setMaxForce(1800)
  const edited = sim.shareScene()
  expect(edited.pieces).toHaveLength(4)
  sim.move('lower')
  run(400)
  sim.move('stop')
  run(200)
  expect(sim.canReplay).toBe(true)
  expect([...sim.workpieces.values()].some(piece => piece.damaged)).toBe(true)
  const stain = { x: 0.2, y: 0, z: 0.1, turn: 0, size: 0.02, color: 0xff0000 }
  sim.residue.juice.push(stain)
  const saved = structuredClone(sim.saveScene())
  const link = await encodeScene(sim.shareScene())
  expect(link).toBe(await encodeScene(edited))
  const shared = await decodeScene(link)

  expect(sim.loadSharedScene(preset)).toBe(true)
  expect(sim.shareScene()).toEqual(original)
  expect(sim.soiled).toBe(false)
  expect(sim.loadScene(saved)).toBe(true)
  expect(sim.shareScene()).toEqual(edited)
  expect([...sim.workpieces.values()].some(piece => piece.damaged)).toBe(true)
  expect(sim.residue.juice).toEqual([stain])

  expect(sim.loadSharedScene(shared!)).toBe(true)
  expect(sim.shareScene()).toEqual(shared)
  expect([...sim.workpieces.values()].every(piece => !piece.damaged)).toBe(true)
  expect(sim.snapshot()).toMatchObject({ atTop: true, soiled: false, canReplay: false })
  expect(preset).toEqual(original)
})
