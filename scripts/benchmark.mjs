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

function measureFrames(simulation, count, frames) {
  let simulated = 0
  for (let i = 0; i < count; i++) {
    const start = performance.now()
    simulated += simulation.advance(frameDelta)
    frames.push(performance.now() - start)
  }
  return simulated
}

function measureStroke(simulation, command, frames) {
  simulation.move(command)
  measureFrames(simulation, framesPerStroke, frames)
}

function measureEightBalls(simulation) {
  simulation.resetExperiment()
  for (let i = 0; i < 8; i++) {
    if (!simulation.spawn('ball')) throw new Error(`Could not place ball ${i + 1}`)
  }

  const settling = []
  const lowering = []
  const loaded = []
  measureFrames(simulation, 120, settling)
  simulation.move('lower')
  const startGap = simulation.press.gap
  let simulated = 0
  for (let frame = 0; frame < 480 && simulation.press.gap > 0.88; frame++) {
    simulated += measureFrames(simulation, 1, lowering)
  }
  const elapsed = lowering.length * frameDelta
  console.log({
    simulatedSecondsPerInputSecond: +(simulated / elapsed).toFixed(3),
    travelMetersPerInputSecond: +((startGap - simulation.press.gap) / elapsed).toFixed(3),
    requestedMetersPerSecond: simulation.press.speed,
  })
  measureFrames(simulation, 90, loaded)
  return Object.entries({ settling, lowering, loaded }).map(([phase, frames]) => ({
    phase,
    frames: frames.length,
    'advance p50 (ms)': percentile(frames, 0.5),
    'advance p95 (ms)': percentile(frames, 0.95),
  }))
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
    console.log(`Node ${process.version}, Rapier ${version()}, ${platform()} ${release()} ${arch()}, ${cpus()[0]?.model}`)
    if (process.argv.includes('--eight-balls')) {
      console.table(measureEightBalls(simulation))
    } else {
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

      console.table(results)
    }
  } finally {
    simulation.dispose()
  }
} finally {
  await server.close()
}
