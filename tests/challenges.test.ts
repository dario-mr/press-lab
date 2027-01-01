import { init } from '@dimforge/rapier3d-compat'
import { readFile } from 'node:fs/promises'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { scenePresets, softBodyPresets } from '../src/presets/catalogue'
import { decodePreset } from '../src/presets/settled'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

const domino = scenePresets.find(preset => preset.id === 'domino-effect')!
const challenges = scenePresets.slice(0, scenePresets.indexOf(domino)).filter(preset => preset.category === 'Challenges')
let sim: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { sim = new PressSimulation('empty') })
afterEach(() => sim.dispose())

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) sim.advance(fixedStep)
}

const progress = () => sim.challengeProgress!

async function start(preset: typeof challenges[number]) {
  const baked = softBodyPresets.includes(preset)
    ? await decodePreset(new Response(new Uint8Array(await readFile(`src/presets/${preset.id}.bin`)))) : undefined
  expect(sim.startChallenge(preset.id, preset.scene, baked)).toBe(true)
}

it.each(challenges)('can win, replay, retry and lose $id', async preset => {
  await start(preset)
  const original = sim.shareScene()
  sim.move('lower')
  run(20)
  sim.move('stop')
  run(240)
  expect(progress()).toMatchObject({ completed: 0, result: undefined })
  expect(sim.canReplay).toBe(false)
  sim.move('lower')
  for (let i = 0; i < 1000 && !progress().satisfied; i++) run(1)
  expect(progress().satisfied).toBe(true)
  run(12)
  sim.move('stop')
  expect(progress().result).toBeUndefined()
  run(450)
  expect(progress().result).toBe('won')
  expect(sim.running).toBe(false)
  sim.startReplay()
  expect(sim.replaying).toBe(true)
  sim.seekReplay(50)
  while (sim.seeking) sim.advance(fixedStep)
  expect(progress().result).toBe('won')
  sim.stopReplay()
  sim.move('lower')
  expect(sim.running).toBe(false)
  sim.retryChallenge()
  expect(sim.shareScene()).toEqual(original)
  expect(progress()).toMatchObject({ completed: 0, result: undefined })
  expect(sim.canReplay).toBe(false)
  sim.move('lower')
  for (let i = 0; i < 1200 && !progress().failure; i++) run(1)
  const { failure } = progress()
  const victim = sim.failedPiece!
  // By the time the panel reports a break, the pieces exist to show it.
  if (failure!.reason === 'damage') expect(victim.fragments).toBeDefined()
  // The press stays with the player while the scene plays out.
  const { gap } = sim.press
  run(120)
  expect(progress().result).toBeUndefined()
  expect(sim.running).toBe(true)
  expect(sim.press.gap).toBeLessThan(gap)
  run(300)
  expect(progress()).toMatchObject({ result: 'lost', failure, score: { stars: 0 } })
  // A replay slows down around the failure and names the object from then on, under its new id.
  sim.startReplay()
  const { decisive, duration } = sim.snapshot().timeline!
  const seek = (step: number) => {
    sim.seekReplay(step)
    while (sim.seeking) sim.advance(fixedStep)
  }
  seek(decisive! - 30)
  expect([sim.failedPiece, sim.timeScale]).toEqual([undefined, 1])
  seek(decisive!)
  expect(sim.failedPiece!.definition.id).toBe(victim.definition.id)
  expect(sim.failedPiece!.lastPlacement).toEqual(victim.lastPlacement)
  if (failure!.reason === 'damage') expect(sim.failedPiece!.fragments).toBeDefined()
  expect(sim.timeScale).toBe(0.25)
  seek(duration)
  expect(sim.timeScale).toBe(1)
  // Retrying skips the rest of the replay.
  sim.retryChallenge()
  expect(sim.replaying).toBe(false)
  expect(sim.failedPiece).toBeUndefined()
  expect(sim.shareScene()).toEqual(original)
  expect(progress()).toMatchObject({ completed: 0, failure: undefined, result: undefined })
})

it('loses to an impact that lands after the ram was told to stop', async () => {
  await start(challenges.find(({ id }) => id === 'dont-wake-the-dog')!)
  sim.move('lower')
  while (!progress().satisfied) run(1)
  run(72)
  expect(progress()).toMatchObject({ satisfied: true, result: undefined })
  sim.move('stop')
  run(10)
  expect(sim.press.stopped).toBe(true)
  expect(progress().result).toBeUndefined()
  run(60)
  expect(progress().failure).toMatchObject({ reason: 'contact' })
  run(360)
  expect(progress().result).toBe('lost')
})

it('forgives a bulb that is cracked but never pops', async () => {
  await start(challenges.find(({ id }) => id === 'mission-impossible')!)
  const bulbs = [...sim.workpieces.values()].filter(piece => piece.definition.id === 'bulb')
  sim.move('lower')
  for (let i = 0; i < 1000 && !bulbs.some(bulb => bulb.damaged); i++) run(1)
  expect(bulbs.some(bulb => bulb.damaged)).toBe(true)
  sim.move('stop')
  run(450)
  expect(bulbs.every(bulb => !bulb.fragments)).toBe(true)
  expect(progress()).toMatchObject({ result: 'won', failure: undefined })
})

it('locks editing and returns to the original sandbox with its recording and history', () => {
  sim.spawn('egg')
  sim.move('lower')
  run(25)
  sim.move('stop')
  run(200)
  const sandbox = sim.shareScene()
  sim.startReplay()
  const { duration } = sim.snapshot().timeline!
  sim.stopReplay()
  expect(sim.startChallenge(challenges[0].id, challenges[0].scene)).toBe(true)
  const setup = sim.shareScene()
  expect(sim.snapshot()).toMatchObject({ canSpawn: false, canUndo: false, canStartCycle: false })
  expect(sim.spawn('brick')).toBeUndefined()
  const ids = [...sim.workpieces.keys()]
  expect(sim.removeMany(ids)).toBe(false)
  expect(sim.beginPlacement(ids[0])).toBeUndefined()
  expect(sim.beginCataloguePlacement('egg')).toBeUndefined()
  expect(sim.beginResize(ids[0])).toBeUndefined()
  expect(sim.beginGroupMove(ids[0], ids)).toBeUndefined()
  expect(sim.duplicateGroup(ids)).toBeUndefined()
  expect(sim.rotateBy(ids[0], 'y', 90)).toBe(false)
  sim.setSpeed(0.1)
  sim.setMaxForce(100)
  sim.setHead('point')
  sim.setFixture('ring')
  sim.startCycle()
  sim.clear()
  sim.travelHistory('undo')
  expect(sim.shareScene()).toEqual(setup)
  sim.move('lower')
  run(30)
  sim.retryChallenge()
  sim.move('lower')
  run(30)
  sim.exitChallenge()
  expect(sim.shareScene()).toEqual(sandbox)
  expect(sim.snapshot()).toMatchObject({ challenge: undefined, canReplay: true, canUndo: true })
  // The sandbox settles again on return. Its recording must not grow.
  run(200)
  sim.startReplay()
  expect(sim.snapshot().timeline!.duration).toBe(duration)
  sim.stopReplay()
  sim.travelHistory('undo')
  expect(sim.press.atTop).toBe(true)
  expect(sim.workpiece?.definition.id).toBe('egg')
})

it('keeps the winning moment when a second stroke starts from the top', async () => {
  await start(challenges[0])
  sim.move('lower')
  for (let i = 0; i < 1000 && !progress().satisfied; i++) run(1)
  expect(progress().satisfied).toBe(true)
  sim.move('raise')
  for (let i = 0; i < 1000 && !sim.press.atTop; i++) run(1)
  expect(sim.press.atTop).toBe(true)
  sim.move('stop')
  run(1)
  sim.move('lower')
  run(10)
  sim.move('stop')
  run(500)
  expect(progress().result).toBe('won')
  sim.startReplay()
  const { decisive } = sim.snapshot().timeline!
  expect(decisive).toBeDefined()
  const bridge = () => [...sim.workpieces.values()].reduce((a, b) => a.lastPlacement.position.y > b.lastPlacement.position.y ? a : b)
  expect(bridge().fragments).toBeUndefined()
  sim.seekReplay(decisive!)
  while (sim.seeking) sim.advance(fixedStep)
  expect(bridge().fragments).toBeDefined()
})

it('recovers the sandbox replay when undoing a shared link opened during a challenge', async () => {
  sim.spawn('egg')
  sim.move('lower')
  run(25)
  sim.move('stop')
  run(200)
  sim.startReplay()
  const { duration } = sim.snapshot().timeline!
  sim.stopReplay()
  await start(challenges[0])
  sim.exitChallenge()
  expect(sim.loadSharedScene({ ...sim.shareScene(), pieces: [] })).toBe(true)
  for (let i = 0; i < 2; i++) {
    expect(sim.canReplay).toBe(false)
    sim.travelHistory('undo')
    run(200)
    expect(sim.workpiece?.definition.id).toBe('egg')
    sim.startReplay()
    expect(sim.snapshot().timeline!.duration).toBe(duration)
    sim.stopReplay()
    sim.travelHistory('redo')
  }
})

it.each(challenges)('awards three stars for a precise single stroke on $id', async preset => {
  await start(preset)
  sim.move('lower')
  sim.move('lower')
  let peak = 0
  for (let i = 0; i < 1000 && !progress().satisfied; i++) {
    run(1)
    peak = Math.max(peak, sim.press.thrust)
  }
  expect(peak).toBeGreaterThan(0)
  run(12)
  sim.move('stop')
  expect(progress().score.stars).toBe(0)
  run(450)
  const { score } = progress()
  expect(score).toMatchObject({ stars: 3, downstrokes: 1, peakThrust: peak, precise: true })
  sim.startReplay()
  sim.seekReplay(sim.snapshot().timeline!.duration)
  while (sim.seeking) sim.advance(fixedStep)
  expect(progress().score).toEqual(score)
  sim.retryChallenge()
  expect(progress().score).toMatchObject({ stars: 0, downstrokes: 0, peakThrust: 0 })

  // Each assignment also has room to win after missing the clearance bonus.
  sim.move('lower')
  for (let i = 0; i < 1000 && !progress().satisfied; i++) run(1)
  run(preset.id === 'safe-parking' ? 60 : 48)
  sim.move('stop')
  run(450)
  expect(progress().score).toMatchObject({ stars: 2, downstrokes: 1, precise: false })
})

it.each([
  { strokes: 1, extra: 90, stars: 2 },
  { strokes: 2, extra: 12, stars: 2 },
  { strokes: 2, extra: 90, stars: 1 },
])('scores the two bonuses independently with $strokes strokes and $extra extra ticks', async ({ strokes, extra, stars }) => {
  await start(challenges[0])
  sim.move('lower')
  if (strokes === 2) {
    run(20)
    sim.move('raise')
    run(5)
    sim.move('lower')
  }
  for (let i = 0; i < 1000 && !progress().satisfied; i++) run(1)
  run(extra)
  sim.move('stop')
  run(450)
  expect(progress().score).toMatchObject({ stars, downstrokes: strokes, precise: extra === 12 })
})

it('wins Domino Effect from one short stroke and replays the delayed second lamp break', async () => {
  await start(domino)
  sim.move('lower')
  run(240)
  sim.move('stop')
  expect(progress()).toMatchObject({ completed: 0, required: 2, chain: { tipped: 1 } })
  for (let i = 0; i < 300 && !progress().completed; i++) run(1)
  expect(progress()).toMatchObject({ completed: 1, chain: { tipped: 6 }, satisfied: false })
  run(450)
  expect(progress()).toMatchObject({ completed: 2, result: 'won', score: { stars: 3 } })
  sim.startReplay()
  const { decisive } = sim.snapshot().timeline!
  expect(decisive).toBeGreaterThan(240)
  const broken = () => [...sim.workpieces.values()].filter(piece => piece.definition.id === 'lavalamp' && piece.fragments)
  sim.seekReplay(decisive! - 1)
  while (sim.seeking) sim.advance(fixedStep)
  expect(broken()).toHaveLength(1)
  sim.seekReplay(decisive!)
  while (sim.seeking) sim.advance(fixedStep)
  expect(broken()).toHaveLength(2)
  sim.retryChallenge()
  expect(progress()).toMatchObject({ completed: 0, chain: { tipped: 0 }, score: { downstrokes: 0 } })
})

it('ends an early Domino Effect stop and rejects a second stroke before the lamps land', async () => {
  await start(domino)
  sim.move('lower')
  run(100)
  sim.move('stop')
  run(400)
  expect(progress()).toMatchObject({ result: 'lost', failure: { reason: 'stalled' } })
  expect(sim.failedPiece).toBeUndefined()
  sim.retryChallenge()
  sim.move('lower')
  run(240)
  sim.move('stop')
  run(60)
  sim.move('lower')
  run(1)
  expect(progress().failure?.reason).toBe('second-stroke')
  run(400)
  expect(progress()).toMatchObject({ result: 'lost', score: { stars: 0 } })
  expect(sim.failedPiece).toBeUndefined()
  sim.startReplay()
  expect(sim.snapshot().timeline!.decisive).toBe(301)
})

it.each([[280, 2], [320, 1]])('scores a later Domino Effect release at tick %i', async (ticks, stars) => {
  await start(domino)
  sim.move('lower')
  run(ticks)
  sim.move('stop')
  run(600)
  expect(progress()).toMatchObject({ result: 'won', score: { stars } })
})

it('latches a direct wedge hit even if the lamp shatters on the same tick', async () => {
  // Put one of the normally out-of-reach lamps directly under the wedge.
  const lamp = domino.scene.pieces.find(piece => piece.id === 'lavalamp')!
  const pose = { ...lamp.pose, position: { ...lamp.pose.position, x: 0, z: 0 } }
  const pieces = domino.scene.pieces.map(piece => piece === lamp ? { ...lamp, pose } : piece)
  await start({ ...domino, scene: { ...domino.scene, pieces } })
  sim.move('lower')
  for (let i = 0; i < 450 && !progress().failure; i++) run(1)
  expect(progress().failure?.reason).toBe('contact')
  expect(sim.failedPiece?.definition.id).toBe('lavalamp')
  expect(progress().satisfied).toBe(false)
})

it.each([
  ['glass-castle', 360, 200],
  ['smoothie', 465, 30],
  ['color-bomb', 680, 200],
] as const)('measures %s through settling, replay and retry', async (id, stop, required) => {
  await start(scenePresets.find(p => p.id === id)!)
  expect(progress()).toMatchObject({ completed: 0, required, satisfied: false })
  sim.move('lower')
  run(stop)
  sim.move('stop')
  const released = progress().completed
  run(450)
  const won = progress()
  expect(won.completed).toBeGreaterThanOrEqual(required)
  if (id === 'glass-castle') expect(released).toBeLessThan(required)
  expect(won).toMatchObject({ result: 'won', score: { stars: 3 } })
  sim.startReplay()
  const { decisive } = sim.snapshot().timeline!
  expect(decisive).toBeDefined()
  sim.seekReplay(decisive!)
  while (sim.seeking) sim.advance(fixedStep)
  expect(progress()).toEqual(won)
  sim.retryChallenge()
  expect(progress()).toMatchObject({ completed: 0, result: undefined, score: { stars: 0 } })
})

it('locks the prediction on the first stroke and judges only the first fracture', async () => {
  await start(scenePresets.find(p => p.id === 'weakest-link')!)
  sim.predictFracture(-1)
  sim.move('lower')
  expect(sim.press.command).toBe('stop')
  const choices = progress().prediction!.choices
  sim.predictFracture(choices.indexOf('Clay brick'))
  sim.move('lower')
  sim.predictFracture(choices.indexOf('Ceramic tile'))
  run(650)
  expect(progress()).toMatchObject({ result: 'lost', failure: { reason: 'prediction' }, score: { stars: 0 } })
  expect(sim.failedPiece?.definition.id).toBe('tile')
  sim.retryChallenge()
  expect(progress().prediction!.selected).toBeUndefined()
  sim.predictFracture(choices.indexOf('Ceramic tile'))
  sim.move('lower')
  run(240)
  sim.move('stop')
  run(450)
  expect(progress()).toMatchObject({ result: 'won', score: { stars: 3 }, prediction: { first: [3] } })
})

it('reports a shortfall when the released shards settle below the target', async () => {
  await start(scenePresets.find(p => p.id === 'glass-castle')!)
  sim.move('lower')
  run(150)
  sim.move('stop')
  run(450)
  expect(progress()).toMatchObject({ result: 'lost', failure: { reason: 'shortfall' }, score: { stars: 0 } })
  expect(progress().completed).toBeLessThan(progress().required)
  expect(sim.canReplay).toBe(true)
})
