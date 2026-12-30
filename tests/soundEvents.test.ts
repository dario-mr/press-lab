import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { strikeLevel } from '../src/audio/workshopAcoustics'
import { VoiceLimiter } from '../src/audio/SoundEngine'
import { shotsFor } from '../src/audio/soundPalette'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'
import type { SoundEvent } from '../src/simulation/soundEvents'
import { returnRam } from './returnRam'

let simulation: PressSimulation
const heard: SoundEvent[] = []

function run(ticks: number) {
  for (let i = 0; i < ticks; i++) {
    simulation.advance(fixedStep)
    heard.push(...simulation.drainSoundEvents())
  }
}

beforeAll(async () => { await init() })
beforeEach(() => {
  heard.length = 0
  simulation = new PressSimulation()
  simulation.resetExperiment()
})
afterEach(() => simulation.dispose())

it('reports placement, one can buckle, fracture and debris impacts from the simulation', () => {
  const can = simulation.spawn('can', { x: 0, z: 0 })!
  run(90)
  simulation.spawn('brick', { stackOn: can.id })
  run(90)
  expect(heard.filter((event) => event.kind === 'place')).toHaveLength(2)

  heard.length = 0
  simulation.setMaxForce(2500)
  simulation.move('lower')
  run(60)
  expect(simulation.machineSound.motor).toBeGreaterThan(0.3)
  run(440)

  const kinds = (kind: SoundEvent['kind']) => heard.filter((event) => event.kind === kind)
  expect(kinds('crack').filter(event => !event.fragment)).toEqual([expect.objectContaining({ material: 'brick' })])
  expect(kinds('crack').some(event => event.fragment && event.material === 'brick')).toBe(true)
  expect(heard.indexOf(kinds('crack')[0])).toBeLessThan(heard.indexOf(kinds('fracture')[0]))
  expect(kinds('fracture')).toEqual([expect.objectContaining({ material: 'brick' })])
  // The can keeps crunching while it folds.
  expect(kinds('buckle').length).toBeGreaterThan(3)
  expect(kinds('buckle').every((event) => event.material === 'can')).toBe(true)
  expect(kinds('impact').length).toBeGreaterThan(0)
  for (const event of heard) expect(event.intensity).toBeGreaterThanOrEqual(0)
  for (const event of heard) expect(event.intensity).toBeLessThanOrEqual(1)
  // Everything is heard from inside the press bay, not the world origin by default.
  for (const event of heard) expect(Math.hypot(event.position.x, event.position.z)).toBeLessThan(3)
  expect(kinds('fracture')[0].position.y).toBeGreaterThan(-0.6)

  simulation.resetPress()
  returnRam(simulation)
  // Chips can still be sliding when the ram reaches the top.
  expect(simulation.machineSound).toMatchObject({ motor: 0, strain: 0 })
  run(900)
  expect(simulation.machineSound.scrape ?? 0).toBe(0)
})

it('strains the hydraulics with the force it needs, before the press comes to a stop', () => {
  simulation.spawn('spring', { x: 0, z: 0 })
  run(120)
  simulation.move('lower')
  const strains: number[] = []
  for (let i = 0; i < 900 && simulation.phase !== 'Force limited'; i++) {
    run(1)
    const { motor, strain } = simulation.machineSound
    if (motor > 0.3) strains.push(strain)
  }
  expect(simulation.machineSound.strain).toBeGreaterThan(0.95)
  // The coil pushes back harder the further it closes, while the plate still moves.
  expect(strains.filter(strain => strain > 0.2 && strain < 0.9).length).toBeGreaterThan(20)
})

it.each(['brick', 'tile', 'glass', 'mug', 'egg', 'dolls', 'ice', 'soap'] as const)('keeps the press silent on a %s until it starts to give', id => {
  simulation.spawn(id, { x: 0, z: 0 })
  run(120)
  heard.length = 0
  simulation.move('lower')
  for (let i = 0; i < 540 && !heard.length; i++) run(1)
  expect(heard.map(event => event.kind)).toEqual(['crack'])
})

it('knocks concrete pieces together without the ringing brick and stone clips', () => {
  simulation.setMaxForce(2500)
  simulation.spawn('concrete', { x: 0, z: 0 })
  run(90)
  simulation.move('lower')
  run(700)
  expect(heard.filter(event => event.kind === 'impact' && event.fragment).length).toBeGreaterThan(5)
  const groups = new Set(heard.flatMap(shotsFor).map(shot => shot.group))
  expect([...groups].sort()).toEqual(['brick-break', 'brick-crumble', 'concrete-knock'])
})

it('crunches a can for as long as it folds and stays silent while the press holds it', () => {
  simulation.spawn('can', { x: 0, z: 0 })
  // The simulation stops stepping once the can settles, as in the app.
  run(300)
  expect(heard.filter((event) => event.kind === 'buckle')).toHaveLength(0)
  simulation.startCycle()
  const crunches = () => heard.filter((event) => event.kind === 'buckle').length
  for (let i = 0; i < 900 && simulation.phase === 'Compressing'; i++) run(1)
  expect(simulation.phase).toBe('Under load')
  expect(crunches()).toBeGreaterThan(3)
  // Let the folds finish under the static load, then expect silence while it is held.
  run(60)
  const settled = crunches()
  expect(simulation.phase).toBe('Under load')
  run(100)
  expect(crunches()).toBe(settled)
})

it.each(['can', 'bottle'] as const)('crunches the %s again when compression restarts', (id) => {
  const shell = simulation.spawn(id, { x: 0, z: 0 })!
  run(300)
  const height = shell.height!
  const crunches = () => heard.filter((event) => event.kind === 'buckle').length
  simulation.move('lower')
  for (let i = 0; i < 900 && shell.height! > height * 0.97; i++) run(1)
  run(25)
  expect(crunches()).toBeGreaterThan(0)

  simulation.move('stop')
  // The last fold finishes under the held plate.
  run(75)
  heard.length = 0
  run(60)
  expect(crunches()).toBe(0)

  // The first fold already set the peak strain; continuing the crush must still sound.
  simulation.move('lower')
  run(30)
  expect(crunches()).toBeGreaterThan(0)
})

it('limits simultaneous voices and rapid repeats of one sound', () => {
  const limiter = new VoiceLimiter()
  expect(limiter.admit('impact:brick', 0, 1)).toBe(true)
  expect(limiter.admit('impact:brick', 0.01, 1)).toBe(false)
  expect(limiter.admit('impact:brick', 0.05, 1)).toBe(true)
  let admitted = 2
  for (let i = 0; i < 30; i++) if (limiter.admit(`k${i}`, 0.1, 1)) admitted++
  expect(admitted).toBe(14)
  expect(limiter.admit('later', 2, 1)).toBe(true)
})

it('squeaks a ball once as the press closes on it and stays silent while it is held', () => {
  const ball = simulation.spawn('ball', { x: 0, z: 0 })!
  run(120)
  const height = ball.height!
  simulation.setMaxForce(2500)
  simulation.move('lower')
  for (let i = 0; i < 900 && ball.height! > height * 0.8; i++) run(1)
  expect(ball.height).toBeLessThan(height * 0.8)
  const squishes = () => heard.filter((event) => event.kind === 'squish').length
  expect(squishes()).toBe(1)

  simulation.move('stop')
  heard.length = 0
  run(600)
  expect(squishes()).toBe(0)

  // A force-limited press keeps pushing without moving; that is still a held load.
  simulation.setMaxForce(600)
  simulation.move('lower')
  run(240)
  expect(simulation.phase).toBe('Force limited')
  heard.length = 0
  run(600)
  expect(squishes()).toBe(0)
})

it('squeaks again when the press comes straight back down after lifting off', () => {
  const ball = simulation.spawn('ball', { x: 0, z: 0 })!
  run(120)
  const height = ball.height!
  const squishes = () => heard.filter((event) => event.kind === 'squish').length
  simulation.setMaxForce(2500)
  for (let press = 1; press <= 3; press++) {
    simulation.move('lower')
    for (let i = 0; i < 900 && ball.height! > height * 0.85; i++) run(1)
    expect(squishes()).toBe(press)
    // Reverse only until the ball has sprung back, then press again at once: no pause to re-arm.
    simulation.move('raise')
    for (let i = 0; i < 900 && ball.height! < height * 0.97; i++) run(1)
    expect(ball.height).toBeGreaterThanOrEqual(height * 0.97)
  }
})

it.each([20, 30, 60, 120])('only sounds a dropped brick on contact at %i FPS', (fps) => {
  const draft = simulation.beginCataloguePlacement('brick')!
  const brick = simulation.applyPlacement(draft, {
    ...draft.initialPose, position: { x: 3, y: 2, z: 0 },
  })!
  const heights: number[] = []
  for (let frame = 0; frame < fps; frame++) {
    simulation.advance(1 / fps)
    for (const event of simulation.drainSoundEvents()) {
      if (event.kind === 'impact') heights.push(brick.pose!.position.y, event.position.y)
    }
  }
  expect(heights).toHaveLength(2)
  expect(heights[0]).toBeLessThan(-0.4)
  // The impact is heard where the brick landed.
  expect(heights[1]).toBeCloseTo(heights[0], 1)
})

it.each(['ball', 'spring'] as const)('distinguishes placing a %s from its landing and rebound', (material) => {
  const draft = simulation.beginCataloguePlacement(material)!
  simulation.applyPlacement(draft, { ...draft.initialPose, position: { x: 3, y: 2, z: 0 } })
  run(55)
  expect(heard).toEqual([expect.objectContaining({ kind: 'place', material })])
  run(115)
  expect(heard.map(event => event.kind)).toEqual(['place', 'impact', 'impact'])
  const impacts = heard.filter(event => event.kind === 'impact')
  expect(impacts.map(event => event.material)).toEqual([material, material])
  expect(impacts[1].intensity).toBeLessThan(impacts[0].intensity)
})

it.each(['melon', 'brick'] as const)('sounds a moved %s when it is set down or lands, not when it is let go in the air', (id) => {
  const piece = simulation.spawn(id, { x: 0, z: 0 })!
  const aside = simulation.beginCataloguePlacement('brick')!
  const other = simulation.applyPlacement(aside, simulation.alignDraft(aside, { ...aside.initialPose, position: { x: 3, y: 0, z: 0 } }))!
  run(120)
  const move = (ids: number[], x: number, y: number) => {
    heard.length = 0
    const draft = simulation.beginGroupMove(ids[0], ids)!
    const { position } = draft.initialPose
    expect(simulation.applyPlacement(draft, { ...draft.initialPose, position: { x: position.x + x, y: position.y + y, z: position.z } })).toBeDefined()
    run(120)
    return heard.map(event => event.kind)
  }
  expect(move([piece.id], 0.1, 0)).toEqual(['place'])
  expect(move([piece.id], 0, 0.5)[0]).toBe('impact')
  expect(move([piece.id, other.id], 0.1, 0.5)).not.toContain('place')
})

// From these heights the second bounce squashes the coil just before its landing is noticed.
it.each([3.3, 3.8])('never creaks a spring dropped from %s', async (y) => {
  const draft = simulation.beginCataloguePlacement('spring')!
  simulation.applyPlacement(draft, { ...draft.initialPose, position: { x: 2.4, y, z: 0 } })
  run(300)
  expect(heard.filter(event => event.kind === 'impact').length).toBeGreaterThan(1)
  expect(heard.filter(event => event.kind === 'spring')).toEqual([])
})

it('creaks a spring only while it is pressed, and thuds it on contact', async () => {
  const { shotsFor } = await import('../src/audio/soundPalette')
  const groups = (['spring', 'place', 'impact'] as const).map(kind => shotsFor({ kind, material: 'spring', intensity: 1 }).map(shot => shot.group))
  expect(groups).toEqual([['spring-squeeze'], ['spring-land'], ['spring-land']])
})

it('uses wood samples for placing, breaking and scattering crate boards', async () => {
  const { shotsFor } = await import('../src/audio/soundPalette')
  for (const kind of ['place', 'impact', 'crack', 'fracture'] as const) {
    const shots = shotsFor({ kind, material: 'crate', intensity: 1 })
    expect(shots.length).toBeGreaterThan(0)
    expect(shots.every(shot => shot.group.startsWith('wood-'))).toBe(true)
  }
})

it('separates the intact melon, the first split and the wet debris', async () => {
  const { shotsFor } = await import('../src/audio/soundPalette')
  simulation.spawn('melon', { x: 0, z: 0 })
  run(90)
  simulation.move('lower')
  run(520)

  const groups = (kind: SoundEvent['kind']) => heard.filter(event => event.kind === kind)
    .flatMap(shotsFor).map(shot => shot.group)
  expect(groups('place')).toEqual(['melon-drop'])
  expect(groups('fracture')).toEqual(['melon-split', 'melon-drop'])
  expect(groups('crack')).toContain('melon-pulp')
  expect(shotsFor({ kind: 'impact', material: 'melon', intensity: 0.1, fragment: true })).toEqual([])
  const debris = heard.filter(event => event.kind === 'impact' && event.fragment).flatMap(shotsFor)
  expect(debris.length).toBeGreaterThan(1)
  expect(debris.every(shot => shot.group === 'melon-pulp')).toBe(true)
  const limiter = new VoiceLimiter()
  expect(limiter.admit('pulp', 0, 0.3, debris[0].cooldown)).toBe(true)
  expect(limiter.admit('pulp', 0.08, 0.3, debris[1].cooldown)).toBe(false)
})

it('separates the initial glass break from smaller crunches and settling chips', async () => {
  const { shotsFor } = await import('../src/audio/soundPalette')
  simulation.spawn('glass', { x: 0, z: 0 })
  run(90)
  simulation.move('lower')
  run(560)
  const shards = heard.filter(event => event.fragment && event.kind === 'crack')
  expect(shards.length).toBeGreaterThan(0)
  expect(shards.flatMap(shotsFor).every(shot => shot.group === 'glass-crunch')).toBe(true)
  expect(heard.filter(event => event.kind === 'fracture')).toHaveLength(1)
  const groups = (kind: 'place' | 'fracture') => heard.filter(event => event.kind === kind).flatMap(shotsFor).map(shot => shot.group)
  expect(groups('place')).toEqual(['glass-set'])
  expect(groups('fracture')).toEqual(['glass-shatter', 'tile-shatter', 'glass-chip'])
  const chip = { kind: 'impact', material: 'glass', fragment: true } as const
  expect(shotsFor({ ...chip, intensity: 0.5 })[0].group).toBe('glass-chip')
  expect(shotsFor({ ...chip, intensity: 0.1 })).toEqual([])
})

it('plays one eggshell crack and keeps shell debris quiet', async () => {
  const { shotsFor } = await import('../src/audio/soundPalette')
  const egg = { material: 'egg', intensity: 1 } as const
  expect(shotsFor({ ...egg, kind: 'fracture' }).map(shot => shot.group)).toEqual(['egg-crack', 'melon-pulp'])
  expect(shotsFor({ ...egg, kind: 'impact', fragment: true })).toEqual([])
})

it('sounds the laptop hinge once before the screen breaks', () => {
  simulation.spawn('laptop', { x: 0, z: 0 })
  run(120)
  simulation.move('lower')
  run(540)
  expect(heard.filter(e => e.kind === 'buckle' || e.kind === 'fracture').map(e => e.kind))
    .toEqual(['buckle', 'fracture'])
})

it('adds weight to hard hits and breaks, and debris after a break, but not to soft touches or pieces', async () => {
  const { shotsFor } = await import('../src/audio/soundPalette')
  const concrete = { material: 'concrete' } as const
  expect(shotsFor({ ...concrete, kind: 'impact', intensity: 0.3 })).toHaveLength(1)
  const hard = shotsFor({ ...concrete, kind: 'impact', intensity: 0.8 })
  expect(hard).toHaveLength(2)
  expect(hard[1].lowpass).toBeLessThan(500)
  expect(shotsFor({ ...concrete, kind: 'place', intensity: 1 })).toHaveLength(1)
  const fracture = shotsFor({ ...concrete, kind: 'fracture', intensity: 1 })
  expect(fracture.at(-2)?.lowpass).toBeDefined()
  expect(fracture.at(-1)?.delay).toBeGreaterThan(0.1)
  expect(shotsFor({ ...concrete, kind: 'impact', intensity: 1, fragment: true })).toHaveLength(1)
  // Light objects have no body layer of their own.
  expect(shotsFor({ kind: 'impact', material: 'egg', intensity: 1 })).toHaveLength(1)
})

it('plays a stack placement, one scatter and separate chip impacts under pressure', async () => {
  const { shotsFor } = await import('../src/audio/soundPalette')
  const draft = simulation.beginCataloguePlacement('chips')!
  simulation.applyPlacement(draft, simulation.alignDraft(draft, draft.initialPose))
  run(120)
  const groups = () => heard.flatMap(shotsFor).map(shot => shot.group)
  expect(groups().filter(group => group === 'poker-stack')).toHaveLength(1)
  expect(groups()).not.toContain('poker-scatter')
  heard.length = 0
  simulation.move('lower')
  run(540)
  expect(groups().filter(group => group === 'poker-scatter')).toHaveLength(1)
  expect(groups()).toContain('poker-clink')
  expect(groups()).not.toContain('stone-hit')
})

it('plays one muffled squish while flattening clay and stays quiet on release', () => {
  simulation.spawn('clay', { x: 0, z: 0 })
  run(150)
  const squishes = () => heard.filter(event => event.kind === 'squish')
  expect(squishes()).toHaveLength(0)
  simulation.move('lower')
  run(580)
  expect(squishes()).toHaveLength(1)
  expect(shotsFor(squishes()[0])[0]).toMatchObject({ group: 'melon-pulp', lowpass: 1700 })
  simulation.resetPress()
  run(360)
  expect(squishes()).toHaveLength(1)
  expect(heard.some(event => event.kind === 'buckle')).toBe(false)
}, 15_000)

it('sounds the tube and paste together only while squeezing', () => {
  const draft = simulation.beginCataloguePlacement('toothpaste')!
  simulation.applyPlacement(draft, simulation.alignDraft(draft, draft.initialPose))
  run(150)
  const squeezes = () => heard.filter(event => event.kind === 'buckle')
  expect(squeezes()).toHaveLength(0)
  simulation.move('lower')
  run(560)
  expect(squeezes().length).toBeGreaterThan(0)
  expect(shotsFor(squeezes()[0]).map(layer => layer.group)).toEqual(['bottle-crunch', 'melon-pulp'])
  heard.length = 0
  simulation.move('raise')
  run(600)
  expect(squeezes()).toHaveLength(0)
})

it('excites the bed more for heavy blows and never for a floor impact', () => {
  const blow = { kind: 'impact', material: 'brick', intensity: 0.8, position: { x: 0, y: 0.12, z: 0 }, mass: 2 } as const
  expect(strikeLevel(blow)).toBeGreaterThan(strikeLevel({ ...blow, mass: 0.04 }))
  expect(strikeLevel({ ...blow, position: { x: 0, y: -0.5, z: 0 } })).toBe(0)
  expect(strikeLevel({ ...blow, position: { x: 1.4, y: 0.05, z: 0 } })).toBe(0)
})

it('tracks crack growth before breakup and sliding after it, including slow motion', () => {
  const brick = simulation.spawn('brick', { x: 0, z: 0 })!
  run(120)
  simulation.move('lower')
  const creaks: number[] = [], scrapes: number[] = []
  for (let tick = 0; tick < 530; tick++) {
    run(1)
    const { stress, scrape } = simulation.machineSound
    if (stress) creaks.push(tick)
    if (scrape) scrapes.push(tick)
    if (brick.fragments) expect(stress ?? 0).toBe(0)
  }
  expect(creaks.length).toBeGreaterThan(0)
  expect(scrapes.length).toBeGreaterThan(0)
  expect(creaks.at(-1)).toBeLessThan(scrapes[0])
  simulation.setSimulationSpeed(0.25)
  simulation.move('raise')
  expect(simulation.machineSound).toMatchObject({ returning: true, timeScale: 0.25 })
})
