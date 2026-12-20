import { init } from '@dimforge/rapier3d-compat'
import { BatchedMesh, MeshStandardMaterial } from 'three'
import { expect, it } from 'vitest'
import { fragmentBatches } from '../src/rendering/fractureDisplay'
import { PressSimulation } from '../src/simulation/PressSimulation'
import { fixedStep } from '../src/simulation/rig.mjs'

it('batches successive glass fractures, settles a pile and resumes on the next stroke', async () => {
  await init()
  const simulation = new PressSimulation('empty')
  const materials = [new MeshStandardMaterial(), new MeshStandardMaterial()]
  simulation.resetExperiment()
  const bottles = [-0.68, 0, 0.68].map(x => simulation.spawn('glass', { x, z: 0.35 })!)
  const bottle = bottles[0]
  let display: ReturnType<typeof fragmentBatches>
  try {
    let previous = bottle.fragments
    let changes = 0
    for (let tick = 0; tick < 665; tick++) {
      if (tick === 90) simulation.move('lower')
      simulation.advance(fixedStep)
      const fragments = bottle.fragments
      if (!fragments || previous === fragments) continue
      display ??= fragmentBatches(bottle.fractureDefinition, materials)!
      expect(display.group.children).toHaveLength(2)
      const cuts = display.group.children[1] as BatchedMesh
      display.update(fragments)
      const ids = Array.from({ length: cuts.instanceCount }, (_, id) => id)
      expect(ids.filter(id => cuts.getVisibleAt(id))).toHaveLength(fragments.length)
      previous = fragments
      changes++
    }
    expect(changes).toBeGreaterThan(1)
    simulation.resetPress()
    for (let tick = 0; tick < 1800 && simulation.running; tick++) simulation.advance(fixedStep)
    expect(simulation.running).toBe(false)
    expect(simulation.advance(fixedStep)).toBe(0)
    simulation.move('lower')
    expect(simulation.advance(fixedStep)).toBeGreaterThan(0)
  } finally {
    display?.dispose()
    materials.forEach(material => material.dispose())
    simulation.dispose()
  }
}, 30_000)
