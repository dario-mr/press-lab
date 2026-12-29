// Run pnpm bake:presets after changing the soft-body presets, simulation or physics engine.
import { writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { init } from '@dimforge/rapier3d-compat'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false } })
try {
  await init()
  const { softBodyPresets } = await server.ssrLoadModule('/src/presets/catalogue.ts')
  const { PressSimulation } = await server.ssrLoadModule('/src/simulation/PressSimulation.ts')
  for (const { id, scene } of softBodyPresets) {
    const simulation = new PressSimulation('empty')
    try {
      if (!simulation.loadSharedScene(scene, { settle: true }) || simulation.running) throw new Error(`Unstable preset: ${id}`)
      const { bytes, ...metadata } = simulation.saveScene()
      const header = JSON.stringify(metadata, (_, value) => value instanceof Float32Array ? Array.from(value) : value)
      const data = gzipSync(Buffer.concat([Buffer.from(header + '\n'), bytes]), { level: 9 })
      await writeFile(`src/presets/${id}.bin`, data)
      console.log(id, data.length)
    } finally {
      simulation.dispose()
    }
  }
} finally {
  await server.close()
}
