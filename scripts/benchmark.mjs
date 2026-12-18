import { arch, cpus, platform, release } from 'node:os'
import { init, version } from '@dimforge/rapier3d-compat'
import { createServer } from 'vite'
import { fixedStep } from '../src/simulation/rig.mjs'

// One tick per advance prevents the catch-up budget from masking slow steps.
const check = process.argv.includes('--check')
const frameDelta = check ? fixedStep : 1 / 60
const tickP95BudgetMs = { empty: 0.1, ball: 4, can: 6, glass: 2 }
const framesPerStroke = Math.round(2 / frameDelta)
const trials = 3

function percentile(samples, fraction) {
  const sorted = samples.toSorted((a, b) => a - b)
  return sorted[Math.ceil(sorted.length * fraction) - 1]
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
  const simulated = measureFrames(simulation, framesPerStroke, frames)
  if (check && Math.abs(simulated - framesPerStroke * fixedStep) > 1e-6) {
    throw new Error(`${simulation.specimen} ${command} advanced only ${simulated}s`)
  }
  if (check && simulation.specimen === 'glass' && command === 'lower' && !simulation.workpiece?.fragments?.length) {
    throw new Error('Glass benchmark did not fracture the bottle')
  }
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
    'advance p50 (ms)': percentile(frames, 0.5).toFixed(3),
    'advance p95 (ms)': percentile(frames, 0.95).toFixed(3),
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
    if (!check && process.argv.includes('--eight-balls')) {
      console.table(measureEightBalls(simulation))
    } else {
      const results = []
      for (const specimen of Object.keys(tickP95BudgetMs)) {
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

        const p95 = percentile(frames, 0.95)
        const budget = tickP95BudgetMs[specimen]
        if (check && !(p95 <= budget)) {
          console.error(`${specimen} p95 ${p95.toFixed(3)} ms exceeds ${budget} ms per tick`)
          process.exitCode = 1
        }
        results.push({
          specimen,
          frames: frames.length,
          'advance p50 (ms)': percentile(frames, 0.5).toFixed(3),
          'advance p95 (ms)': p95.toFixed(3),
          ...(check && { 'budget (ms)': budget }),
          'reset p50 (ms)': percentile(resets, 0.5).toFixed(3),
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
