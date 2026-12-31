import { init } from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { tubeMouth } from '../src/objects/toothpaste'
import { scaledWorkpiece, workpieceDefinitions } from '../src/objects/workpieceDefinitions'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fallingAt, paintAt, paintCell, paintCells, spreadPaint } from '../src/simulation/bedPaint'
import { fixedStep } from '../src/simulation/rig.mjs'
import { returnRam } from './returnRam'

let sim: PressSimulation
beforeAll(async () => { await init() })
beforeEach(() => { sim = new PressSimulation('empty') })
afterEach(() => sim.dispose())

function drop(z = 0) {
  const draft = sim.beginCataloguePlacement('paint')!
  sim.applyPlacement(draft, sim.alignDraft(draft, { ...draft.initialPose, position: { x: 0, y: 0, z } }))
  return [...sim.workpieces.values()]
}

function settle(limit = 1800) {
  for (let i = 0; i < limit && sim.running; i++) sim.advance(fixedStep)
  expect(sim.running).toBe(false)
}

function lower() {
  sim.move('lower')
  for (let i = 0; i < 700 && !sim.press.atBottom; i++) sim.advance(fixedStep)
}

function crush() {
  lower()
  sim.resetPress()
  returnRam(sim)
  settle()
}

const paint = () => [...sim.residue.paint?.amounts ?? []]
const total = (channel: number) => paint().reduce((sum, depth, i) => i % 3 === channel ? sum + depth : sum, 0)

const depthAt = (x: number, z: number) => {
  const [column, row] = [x, z].map(value => Math.round(value / paintCell + paintCells / 2 - 0.5))
  const [blue, yellow, red] = paint().slice(3 * (row * paintCells + column))
  return blue + yellow + red
}
const deepest = () => {
  const amounts = paint()
  let most = 0
  for (let i = 0; i < amounts.length; i += 3) most = Math.max(most, amounts[i] + amounts[i + 1] + amounts[i + 2])
  return most
}

it('drops three separate tubes as one undoable edit', () => {
  expect(drop().map(tube => tube.definition.id)).toEqual(['paint', 'yellowpaint', 'redpaint'])
  settle()
  // Strained tubes would keep the heavy collision mesh.
  for (const tube of sim.workpieces.values()) expect(tube.damage!.maxPlasticStrain).toBe(0)
  const [blue] = sim.workpieces.values()
  sim.remove(blue.id)
  expect([...sim.workpieces.values()].map(tube => tube.definition.id)).toEqual(['yellowpaint', 'redpaint'])
  sim.travelHistory('undo')
  sim.travelHistory('undo')
  expect(sim.workpieces.size).toBe(0)
})

it('mixes the three paints in front of their mouths and keeps them after the tubes are gone', () => {
  const tubes = drop()
  settle()
  expect(paint()).toEqual([])
  crush()
  expect(Math.min(...tubes.map(tube => tube.surface!.paste!))).toBeGreaterThan(0.5)
  const amounts = paint()
  const film = sim.residue.paint!.plate
  expect(film?.some(depth => depth > 0)).toBe(true)
  // The same tubes under the same plate give the same amounts.
  for (const channel of [0, 1, 2]) expect(total(channel) / total(1)).toBeCloseTo(1, 1)
  let mixed = 0
  for (let i = 0; i < amounts.length; i += 3) {
    const depth = amounts[i] + amounts[i + 1] + amounts[i + 2]
    if (depth > 0.01 && Math.max(amounts[i], amounts[i + 1], amounts[i + 2]) < 0.7 * depth) mixed++
  }
  expect(mixed).toBeGreaterThan(50)

  for (const tube of tubes) sim.remove(tube.id)
  settle()
  expect(paint()).toEqual(amounts)
  sim.clean()
  expect(sim.residue.paint).toBeUndefined()
  sim.travelHistory('undo')
  expect(paint()).toEqual(amounts)
  expect(sim.residue.paint!.plate).toEqual(film)
})

it('presses the paint flat, draws it up once as the plate lifts and pushes it further on a deeper stroke', () => {
  // Far enough back that none reaches the rim.
  const tubes = drop(-0.3)
  settle()
  lower()
  settle()
  const pressed = sim.press.gap
  expect(deepest()).toBeLessThan(pressed + 0.002)
  // It goes round the tubes, even just behind their mouths.
  for (const { surface } of tubes) {
    const { at, way } = tubeMouth(surface!.positions)
    at.addScaledVector(way, -0.03)
    expect(depthAt(at.x, at.z)).toBe(0)
  }
  const pressedAmounts = paint()
  const before = [total(0), total(1), total(2)]
  expect(sim.residue.paint!.plate).toBeUndefined()
  const held = new Set([sim.residue.paint!.pressedTo])
  sim.move('raise')
  for (let i = 0; i < 700 && !sim.press.atTop; i++) {
    sim.advance(fixedStep)
    held.add(sim.residue.paint!.pressedTo)
  }
  sim.move('stop')
  settle()
  expect(held.size).toBe(2)
  const film = sim.residue.paint!.plate!
  for (const c of [0, 1, 2]) {
    const taken = film.reduce((sum, depth, i) => i % 3 === c ? sum + depth : sum, 0)
    expect(taken).toBeGreaterThan(0)
    expect(total(c) + taken).toBeCloseTo(before[c], 3)
  }
  for (let i = 0; i < film.length; i += 3) {
    if (film[i] + film[i + 1] + film[i + 2] > 0) {
      expect(pressedAmounts[i] + pressedAmounts[i + 1] + pressedAmounts[i + 2]).toBeGreaterThan(pressed - 0.001)
    }
  }
  expect(deepest()).toBeGreaterThan(pressed * 1.2)

  for (const tube of tubes) sim.remove(tube.id)
  // The plate goes lower over a half-size tube. It adds yellow, so follow the blue and the red.
  const draft = sim.beginCataloguePlacement('yellowpaint')!
  const { id } = sim.applyPlacement(draft, sim.alignDraft(draft, { ...draft.initialPose, position: { x: -0.5, y: 0, z: -0.7 } }))!
  settle()
  const resize = sim.beginResize(id)!
  sim.applyPlacement(resize, resize.initialPose, 0.5 / 0.75)
  settle()
  const width = () => {
    const wet = paint().flatMap((depth, i) => i % 3 !== 1 && depth > 0.002 ? [paintAt(Math.floor(i / 3) % paintCells)] : [])
    return Math.max(...wet) - Math.min(...wet)
  }
  const initial = width(), blue = total(0), red = total(2)
  lower()
  settle()
  expect(sim.press.gap).toBeLessThan(0.7 * pressed)
  expect(deepest()).toBeLessThan(sim.press.gap + 0.002)
  expect(width()).toBeGreaterThan(1.1 * initial)
  expect(total(0) / blue).toBeCloseTo(1, 3)
  expect(total(2) / red).toBeCloseTo(1, 3)
})

it('lets paint run over the rim and leaves nothing to clean when it all misses the bed', () => {
  const squeeze = (x: number) => {
    sim.loadSharedScene({
      head: 'flat', fixture: 'none', speed: 0.6, force: 2500,
      pieces: [{ id: 'yellowpaint', scale: 0.75, pose: { position: { x, y: 0.15, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }],
    })
    settle()
    crush()
    expect(sim.workpiece!.surface!.paste).toBeGreaterThan(0.5)
  }
  squeeze(0.3)
  expect(sim.soiled).toBe(true)
  for (let z = 0; z < paintCells; z++) expect(depthAt(paintAt(paintCells - 1), paintAt(z))).toBe(0)
  // A film too thin to see, then nothing at all.
  for (const x of [0.52, 0.6]) {
    squeeze(x)
    expect(sim.soiled).toBe(false)
  }
})

it('replays the same paint and restores a saved scene in the middle of a squeeze', () => {
  drop()
  settle()
  sim.move('lower')
  for (let i = 0; i < 700 && !paint().some(Boolean); i++) sim.advance(fixedStep)
  for (let i = 0; i < 5; i++) sim.advance(fixedStep)
  const scene = structuredClone(sim.saveScene())
  const partial = paint()
  for (let i = 0; i < 700 && !sim.press.atBottom; i++) sim.advance(fixedStep)
  expect(paint()).not.toEqual(partial)
  // A reset would end the recording.
  sim.move('raise')
  for (let i = 0; i < 700 && !sim.press.atTop; i++) sim.advance(fixedStep)
  sim.move('stop')
  settle()
  const finished = paint()
  const plate = sim.residue.paint!.plate
  expect(plate).toBeDefined()

  sim.startReplay()
  expect(paint()).toEqual([])
  for (let i = 0; i < 20_000 && !sim.replayPaused; i++) sim.advance(fixedStep)
  expect(paint()).toEqual(finished)
  expect(sim.residue.paint!.plate).toEqual(plate)
  sim.stopReplay()
  expect(paint()).toEqual(finished)

  expect(sim.loadScene(scene)).toBe(true)
  expect(paint()).toEqual(partial)
})

it('exchanges pigment only at wet contact and only once per lift', () => {
  const amounts = new Float32Array(3 * paintCells ** 2)
  const k = 3 * (paintCells + 1) * (paintCells / 2)
  const plate = new Float32Array(amounts.length)
  plate[k] = plate[k + 3] = 0.001
  amounts[k + 1] = 0.03
  amounts[k + 4] = 0.005
  sim.residue.paint = { amounts, plate, pressedTo: 0.029, flowing: false, revision: 0 }
  spreadPaint(sim.residue, sim.press, [])
  const film = sim.residue.paint.plate!
  expect(amounts[k]).toBeGreaterThan(0)
  expect(film[k + 1]).toBeGreaterThan(0)
  expect(film[k] + amounts[k]).toBeCloseTo(0.001, 7)
  expect(film[k + 1] + amounts[k + 1]).toBeCloseTo(0.03, 7)
  expect(film[k + 3]).toBe(plate[k + 3])
  expect(film[k + 4]).toBe(0)
  expect(plate[k + 1]).toBe(0)
  spreadPaint(sim.residue, sim.press, [])
  expect(sim.residue.paint.plate).toBe(film)
})

it('lets paint fall from a raised tube before it lands, also from a scene saved in between', () => {
  const block = scaledWorkpiece(workpieceDefinitions.concrete, 0.75).dimensions.height
  sim.loadSharedScene({
    head: 'cylinder', fixture: 'none', speed: 0.6, force: 2500,
    pieces: [
      { id: 'concrete', scale: 0.75, pose: { position: { x: 0, y: block / 2 + 0.01, z: 0 }, orientation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 } } },
      { id: 'yellowpaint', scale: 0.75, pose: { position: { x: 0.1, y: block + 0.12, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } },
    ],
  })
  settle()
  sim.move('lower')
  const falling = () => sim.residue.paint?.falling ?? []
  for (let i = 0; i < 700 && !falling().length; i++) sim.advance(fixedStep)
  const start = fallingAt(falling()[0]).y
  // From 40 cm it takes over a quarter of a second.
  expect(start).toBeGreaterThan(0.35)
  for (let i = 0; i < 30; i++) sim.advance(fixedStep)
  expect(fallingAt(falling()[0]).y).toBeLessThan(0.6 * start)
  expect(total(1)).toBe(0)
  expect(sim.soiled).toBe(true)
  sim.move('stop')
  const scene = structuredClone(sim.saveScene())
  settle()
  expect(falling()).toEqual([])
  const landed = paint()
  expect(total(1)).toBeGreaterThan(5)

  expect(sim.loadScene(scene)).toBe(true)
  expect(total(1)).toBe(0)
  settle()
  expect(total(1)).toBeCloseTo(landed.reduce((sum, depth) => sum + depth), 0)
})
