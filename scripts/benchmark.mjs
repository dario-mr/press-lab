import { arch, cpus, platform, release } from 'node:os'
import { init, version } from '@dimforge/rapier3d-compat'
import { createServer } from 'vite'

const frameDelta = 1 / 60
const framesPerStroke = 120
const trials = 3

function percentile(samples, fraction) {
  const sorted = samples.toSorted((a, b) => a - b)
  return sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(3)
}

function measureStroke(simulation, command, frames) {
  simulation.move(command)
  for (let i = 0; i < framesPerStroke; i++) {
    const start = performance.now()
    simulation.advance(frameDelta)
    frames.push(performance.now() - start)
  }
}

await init()
const server = await createServer({
  configFile: false,
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, watch: null },
})
try {
  const { PressSimulation } = await server.ssrLoadModule('/src/simulation/PressSimulation.ts')
  const simulation = new PressSimulation()
  try {
    const results = []
    for (const specimen of ['empty', 'ball', 'can']) {
      simulation.reset(specimen)
      measureStroke(simulation, 'lower', [])
      measureStroke(simulation, 'raise', [])

      const frames = []
      const resets = []
      for (let i = 0; i < trials; i++) {
        const start = performance.now()
        simulation.reset()
        resets.push(performance.now() - start)
        measureStroke(simulation, 'lower', frames)
        measureStroke(simulation, 'raise', frames)
      }

      results.push({
        specimen,
        frames: frames.length,
        'advance p50 (ms)': percentile(frames, 0.5),
        'advance p95 (ms)': percentile(frames, 0.95),
        'reset p50 (ms)': percentile(resets, 0.5),
      })
    }

    console.log(`Node ${process.version}, Rapier ${version()}, ${platform()} ${release()} ${arch()}, ${cpus()[0]?.model}`)
    console.table(results)
  } finally {
    simulation.dispose()
  }
} finally {
  await server.close()
}
