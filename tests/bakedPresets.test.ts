import { readFile } from 'node:fs/promises'
import { init } from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { softBodyPresets } from '../src/presets/catalogue'
import { decodePreset } from '../src/presets/settled'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

beforeAll(async () => { await init() })

it.each(softBodyPresets)('restores, crushes and restarts the baked $id', async ({ id, scene }) => {
  const snapshot = await decodePreset(new Response(await readFile(`src/presets/${id}.bin`)))
  const sim = new PressSimulation('empty')
  try {
    expect(sim.loadScene(snapshot, { settled: true })).toBe(true)
    expect(sim.shareScene()).toEqual(scene)
    expect(sim.running).toBe(false)
    const pieces = [...sim.workpieces.values()]
    expect(pieces.every(piece => !piece.damaged)).toBe(true)
    sim.move('lower')
    if (id === 'trampoline') {
      expect(sim.press.maxForce).toBe(3000)
      for (let i = 0; i < 300; i++) sim.advance(fixedStep)
      expect(pieces.find(piece => piece.definition.id === 'tile')!.fragments).toBeDefined()
    } else if (id === 'shock-absorber') {
      // Only the tile on the rigid support should break at this force.
      for (let i = 0; i < 600; i++) sim.advance(fixedStep)
      expect(pieces.map(piece => piece.damaged)).toEqual([false, false, false, true])
    } else {
      const breakable = pieces.filter(piece => piece.definition.id !== 'shiba')
      for (let i = 0; i < 900 && breakable.some(piece => !piece.damaged); i++) sim.advance(fixedStep)
      expect(breakable.every(piece => piece.damaged)).toBe(true)
    }
    sim.move('stop')
    for (let i = 0; i < 240 && !sim.canSpawn; i++) sim.advance(fixedStep)
    expect(sim.loadScene(snapshot, { settled: true })).toBe(true)
    expect(sim.running).toBe(false)
    expect([...sim.workpieces.values()].every(piece => !piece.damaged)).toBe(true)
  } finally {
    sim.dispose()
  }
})
