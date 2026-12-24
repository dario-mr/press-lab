// Resting shards of the ceramic tile for scripts/preview/tile.py.
// Run from the repository root: node scripts/preview/tile_poses.mjs
import { init } from '@dimforge/rapier3d-compat'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'

const folder = '.previews/tile/'
await mkdir(folder, { recursive: true })
const server = await createServer({
  configFile: false, logLevel: 'error', appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
})
try {
  const { PressSimulation } = await server.ssrLoadModule('/src/simulation/PressSimulation.ts')
  await init()
  for (const head of ['flat', 'point', 'wedge', 'cylinder']) {
    const simulation = new PressSimulation('empty')
    simulation.setHead(head)
    const draft = simulation.beginCataloguePlacement('tile')
    const pose = simulation.alignDraft(draft, draft.initialPose)
    const tile = simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x: 0, z: 0 } })
    const run = steps => { for (let i = 0; i < steps; i++) simulation.advance(1 / 120) }
    run(200)
    const { height } = tile.definition.dimensions
    const bed = tile.pose.position.y - height / 2
    simulation.move('lower')
    run(700)
    simulation.move('raise')
    run(1200)
    const scale = tile.definition.size?.factor ?? 1
    // Saved in the unscaled model frame.
    const pieces = tile.fragments.map(({ body, geometry }) => {
      const { x, y, z } = body.translation()
      const r = body.rotation()
      const { center } = geometry
      return {
        center: [center.x, center.y, center.z].map(v => v / scale),
        vertices: Array.from(geometry.vertices, v => v / scale), indices: Array.from(geometry.indices),
        position: [x, y - bed, z].map(v => v / scale), rotation: [r.w, r.x, r.y, r.z],
      }
    })
    await writeFile(`${folder}pile-${head}.json`, JSON.stringify({ pieces }))
    const lost = pieces.filter(p => p.position[1] < -0.01).length
    const speed = Math.max(...tile.fragments.map(({ body }) => Math.hypot(...Object.values(body.linvel()))))
    console.log(head, pieces.length, 'pieces', lost, 'off the bed, scale', scale, 'height', height, 'top speed', speed.toFixed(4))
    simulation.dispose()
  }
} finally {
  await server.close()
}
