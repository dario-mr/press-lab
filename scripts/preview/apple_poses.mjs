// Resting pieces of a flat-head apple crush for scripts/preview/apple.py.
// Run from the repository root: node scripts/preview/apple_poses.mjs
import { init } from '@dimforge/rapier3d-compat'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'

const folder = '.previews/apple/'
await mkdir(folder, { recursive: true })
const server = await createServer({
  configFile: false, logLevel: 'error', appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
})
try {
  const { PressSimulation } = await server.ssrLoadModule('/src/simulation/PressSimulation.ts')
  await init()
  const simulation = new PressSimulation('empty')
  const draft = simulation.beginCataloguePlacement('apple')
  const pose = simulation.alignDraft(draft, draft.initialPose)
  const apple = simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x: 0, z: 0 } })
  const run = steps => { for (let i = 0; i < steps; i++) simulation.advance(1 / 120) }
  run(200)
  const bed = apple.pose.position.y - apple.definition.dimensions.height / 2
  simulation.move('lower')
  // Stop right after the first split, while the wedges are still large.
  for (let i = 0; i < 900 && !apple.fragments; i++) run(1)
  simulation.move('raise')
  run(1200)
  const { width } = apple.definition.dimensions
  // Saved with the fruit's width as the unit.
  const pieces = apple.fragments.map(({ body, geometry }) => {
    const { x, y, z } = body.translation()
    const r = body.rotation()
    const { center } = geometry
    return {
      center: [center.x, center.y, center.z].map(v => v / width),
      vertices: Array.from(geometry.vertices, v => v / width),
      cuts: Array.from(geometry.indices).slice(geometry.exteriorIndexCount),
      position: [x, y - bed, z].map(v => v / width), rotation: [r.w, r.x, r.y, r.z],
    }
  })
  await writeFile(`${folder}pile.json`, JSON.stringify({ pieces }))
  console.log(pieces.length, 'pieces')
  simulation.dispose()
} finally {
  await server.close()
}
