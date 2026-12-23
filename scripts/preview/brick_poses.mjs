// Broken pieces and their resting poses from the game for scripts/preview/brick.py and concrete.py.
// Run from the repository root: node scripts/preview/brick_poses.mjs [brick|concrete]
import { init } from '@dimforge/rapier3d-compat'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'

const id = process.argv[2] ?? 'brick'
const folder = `.previews/${id}/`
await mkdir(folder, { recursive: true })
const server = await createServer({
  configFile: false, logLevel: 'error', appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
})
try {
  const { PressSimulation } = await server.ssrLoadModule('/src/simulation/PressSimulation.ts')
  await init()
  const simulation = new PressSimulation('empty')
  const draft = simulation.beginCataloguePlacement(id)
  const pose = simulation.alignDraft(draft, draft.initialPose)
  const brick = simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x: 0, z: 0 } })
  const run = steps => { for (let i = 0; i < steps; i++) simulation.advance(1 / 120) }
  run(200)
  const { position } = brick.pose
  const bed = position.y - brick.definition.dimensions.height / 2
  simulation.move('lower')
  run(700)
  simulation.move('raise')
  run(700)
  const pieces = brick.fragments.map(({ body, geometry }) => {
    if (geometry.parts) throw Error('Expected convex pieces under the flat head')
    const { x, y, z } = body.translation()
    const r = body.rotation()
    return {
      center: [geometry.center.x, geometry.center.y, geometry.center.z],
      vertices: Array.from(geometry.vertices), indices: Array.from(geometry.indices),
      position: [x, y - bed, z], rotation: [r.w, r.x, r.y, r.z],
    }
  })
  await writeFile(folder + 'pile.json', JSON.stringify({ size: brick.definition.dimensions, pieces }))
  console.log(pieces.length, 'pieces')
  simulation.dispose()
} finally {
  await server.close()
}
