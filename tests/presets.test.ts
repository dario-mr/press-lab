import { init } from '@dimforge/rapier3d-compat'
import { afterEach, assert, beforeAll, beforeEach, expect, it } from 'vitest'
import { toothpasteTube } from '../src/objects/toothpaste'
import { scenePresets } from '../src/presets/catalogue'
import { boundsFor } from '../src/simulation/placementDraft'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'
import { decodeScene, encodeScene, sharingProblem } from '../src/simulation/sharedScene'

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
  expect(scenePresets).toHaveLength(16)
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

it('matches the settled heights of the two bottles', () => {
  sim.loadSharedScene(setup('glass-vs-plastic'), { settle: true })
  const [glass, plastic] = [...sim.workpieces.values()].map(item => boundsFor(item).max.y)
  expect(Math.abs(glass - plastic)).toBeLessThan(0.002)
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

it.each(['between the bricks', 'on top'])('makes the clay %s the weakest link', place => {
  const scene = setup('the-weakest-link')
  let { pieces } = scene
  if (place === 'on top') {
    const [bottom, clay, top] = pieces
    const thickness = 2 * bottom.pose.position.y
    const raise = (piece: typeof clay, y: number) => ({ ...piece, pose: { ...piece.pose, position: { ...piece.pose.position, y } } })
    pieces = [bottom, raise(clay, clay.pose.position.y + thickness), raise(top, bottom.pose.position.y + thickness)]
  }
  sim.loadSharedScene({ ...scene, pieces }, { settle: true })
  const layers = [...sim.workpieces.values()]
  sim.move('lower')
  for (let i = 0; i < 600 && layers.every(layer => !layer.damaged); i++) run(1)
  expect(layers.map(layer => layer.damaged)).toEqual([false, true, false])
})

it('leaves the smallest doll whole when the press stops after the fourth shell', () => {
  sim.loadSharedScene(setup('nested-destruction'), { settle: true })
  const [dolls] = sim.workpieces.values()
  // Every shell adds its splinters to the count. The last doll breaks into the remaining four.
  for (const pieces of [17, 33, 49, 65]) {
    sim.move('lower')
    for (let i = 0; i < 900 && (dolls.fragments?.length ?? 0) < pieces; i++) run(1)
    run(12)
    sim.move('stop')
    run(240)
    expect(dolls.fragments).toHaveLength(pieces)
  }
  sim.move('lower')
  run(600)
  expect(dolls.fragments).toHaveLength(68)
})

it.each([['rainbow-sandwich', 420], ['the-weakest-link', 700]] as const)('holds the ram still on squashed clay in %s', (id, ticks) => {
  sim.loadSharedScene(setup(id), { settle: true })
  sim.move('lower')
  run(ticks)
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
  sim.move('lower')
  for (let i = 0; i < 600 && !roof.damaged; i++) run(1)
  run(12)
  sim.move('stop')
  run(240)
  expect(roof.fragments).toBeDefined()
  expect(protectedObject.damaged).toBe(false)

  sim.move('lower')
  run(600)
  expect(protectedObject.damaged).toBe(true)
})

it.each(['point', 'flat'] as const)('shows the effect of the %s head in Precision Strike', head => {
  sim.loadSharedScene(setup('precision-strike'))
  sim.setHead(head)
  run(300)
  sim.move('lower')
  run(480)
  expect([...sim.workpieces.values()].map(piece => piece.damaged)).toEqual([head === 'flat', true, head === 'flat'])
})

it.each([
  'rainbow-sandwich', 'accordion', 'wax-factory', 'bottle-pyramid',
  'payday', 'monday-morning', 'glass-vs-plastic', 'double-trouble',
  'mint-condition', 'disco-inferno', 'the-weakest-link', 'nested-destruction',
])(
  'damages every object under the press in %s', id => {
    sim.loadSharedScene(setup(id), { settle: true })
    const pieces = [...sim.workpieces.values()]
    sim.move('lower')
    for (let i = 0; i < 900 && pieces.some(piece => !piece.damaged); i++) run(1)
    for (const piece of pieces) expect(piece.damaged, piece.definition.id).toBe(true)
  },
)

it('keeps damage in a personal save and shares only the edited starting setup', async () => {
  const preset = setup('precision-strike')
  const original = structuredClone(preset)
  sim.loadSharedScene(preset)
  const [left] = sim.workpieces.values()
  expect(sim.removeMany([left.id])).toBe(true)
  sim.setSpeed(0.55)
  sim.setMaxForce(1800)
  const edited = sim.shareScene()
  expect(edited.pieces).toHaveLength(2)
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
