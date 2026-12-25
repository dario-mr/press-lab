// Sample the unmodified game's default Shiba stroke for the Blender study.
import { init } from '@dimforge/rapier3d-compat'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'

const output = '.previews/shiba/fresh'
await mkdir(output, { recursive: true })
const server = await createServer({
  appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false },
})
try {
  const { PressSimulation } = await server.ssrLoadModule('/src/simulation/PressSimulation.ts')
  await init()
  const sim = new PressSimulation('empty')
  sim.setHead('flat')
  const draft = sim.beginCataloguePlacement('shiba')
  const aligned = sim.alignDraft(draft, draft.initialPose)
  const dog = sim.applyPlacement(draft, {
    ...aligned, position: { ...aligned.position, x: 0, z: 0 },
  })
  const advance = ticks => {
    for (let i = 0; i < ticks; i++) sim.advance(1 / 120)
  }
  const sample = () => ({
    vertices: Array.from(dog.surface.positions), height: dog.height, gap: sim.snapshot().gap,
  })
  advance(200)
  const rest = sample()
  sim.move('lower')
  let mid
  for (let tick = 0; tick < 800; tick++) {
    advance(1)
    if (!mid && dog.height < 0.72 * rest.height) mid = sample()
  }
  const flat = sample()
  sim.move('raise')
  advance(900)
  const release = sample()
  console.log(rest.height, mid.height, flat.height, release.height)
  await writeFile(output + '/stroke.json', JSON.stringify({
    reference: Array.from(dog.surface.restPositions), rest, mid, flat, release,
  }))
  sim.dispose()
} finally {
  await server.close()
}
