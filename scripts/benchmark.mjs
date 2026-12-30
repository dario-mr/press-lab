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
  // Automatic placement runs out of space before the eighth ball. Start
  // with two repeatable layers just above the 0.88 m load threshold.
  const pieces = []
  for (const y of [0.24, 0.71]) {
    for (const x of [-0.32, 0.32]) {
      for (const z of [-0.32, 0.32]) {
        pieces.push({ id: 'ball', scale: 0.5, pose: { position: { x, y, z }, orientation: { x: 0, y: 0, z: 0, w: 1 } } })
      }
    }
  }
  simulation.loadSharedScene({ ...simulation.shareScene(), pieces })
  if (simulation.workpieces.size !== 8) throw new Error('Could not place all eight balls')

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

const place = (...pieces) => simulation => {
  for (const [id, x, z] of pieces) if (!simulation.spawn(id, { x, z })) throw new Error(`Could not place the ${id}`)
}
/** Drops an object on top of whatever lies in the middle of the bed. */
function pile(simulation, id) {
  const draft = simulation.beginPlacement(id, { x: 0, z: 0 })
  if (!draft || !simulation.applyPlacement(draft, draft.initialPose)) throw new Error(`Could not pile up the ${id}`)
}
const can = (x, y) => ({ id: 'can', scale: 0.65, pose: { position: { x, y, z: 0.1 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } })

const shellScenes = {
  'four stacked cans': { budget: 25, setUp(simulation) {
    const { head, fixture, speed, force } = simulation.shareScene()
    simulation.loadSharedScene({ head, fixture, speed, force, pieces: [can(-0.4, 0.02), can(-0.4, 0.75), can(0.4, 0.02), can(0.4, 0.75)] })
  } },
  'three PET bottles': { budget: 25, setUp: place(['bottle', -0.66, 0], ['bottle', 0, 0], ['bottle', 0.66, 0]) },
}

const scenes = {
  ...shellScenes,
  'three glasses': { budget: 8, setUp: place(['glass', -0.68, 0.35], ['glass', 0, 0.35], ['glass', 0.68, 0.35]) },
  'brick, ice and apple': { budget: 8, setUp: place(['brick', 0, -0.6], ['ice', -0.5, 0.3], ['apple', 0.5, 0.3]) },
  'three magnet cubes': { budget: 12, setUp: place(['magnets', -0.5, -0.5], ['magnets', 0.5, -0.5], ['magnets', 0, 0.45]) },
  'three chip stacks': { budget: 2, setUp: place(['chips', -0.5, -0.5], ['chips', 0.5, -0.5], ['chips', 0, 0.45]) },
  'third crush on one pile': { budget: 8, setUp(simulation) {
    for (const id of ['brick', 'mug']) {
      pile(simulation, id)
      crush(simulation, [])
    }
    pile(simulation, 'tile')
  } },
}

function untilRest(simulation, frames, seconds) {
  let simulated = 0
  let elapsed = 0
  for (; elapsed < seconds && simulation.running; elapsed += frameDelta) simulated += measureFrames(simulation, 1, frames)
  return { simulated, elapsed }
}

/** Lowers and raises the ram once. Returns the share of real time that was simulated: the clock drops ticks that take too long. */
function crush(simulation, frames) {
  untilRest(simulation, [], 4)
  const strokes = ['lower', 'raise'].map(command => {
    simulation.move(command)
    const stroke = untilRest(simulation, frames, 4.5)
    simulation.move('stop')
    return stroke
  })
  return strokes.reduce((sum, { simulated }) => sum + simulated, 0) / strokes.reduce((sum, { elapsed }) => sum + elapsed, 0)
}

function timed(count, action) {
  return Array.from({ length: count }, () => {
    const start = performance.now()
    action()
    return performance.now() - start
  })
}

function sceneRow(scene, frames, rest) {
  const [p50, p95, worst] = [0.5, 0.95, 1].map(fraction => percentile(frames, fraction).toFixed(2))
  return { scene, frames: frames.length, 'p50 (ms)': p50, 'p95 (ms)': p95, 'worst (ms)': worst, ...rest }
}

// Separate responsiveness from the CI tick budget. Drive a full stroke at 60 input
// frames per second, accounting for both dropped ticks and solver overruns.
function measureShells(simulation) {
  const rows = []
  for (const [scene, { setUp }] of Object.entries(shellScenes)) {
    simulation.resetExperiment()
    setUp(simulation)
    untilRest(simulation, [], 4)
    for (const command of ['lower', 'raise']) {
      const frames = []
      simulation.move(command)
      let simulated = 0
      while (simulation.press.command === command && simulated < 5) {
        simulated += measureFrames(simulation, 1, frames)
      }
      simulation.move('stop')
      const input = frames.length * frameDelta
      const elapsed = frames.reduce((sum, ms) => sum + Math.max(frameDelta, ms / 1000), 0)
      rows.push(sceneRow(scene, frames, {
        command, 'simulated s': simulated.toFixed(2), 'input s': input.toFixed(2),
        'solver speed (×)': (simulated / elapsed).toFixed(2),
        'frames over 16.7 ms': frames.filter(ms => ms > 1000 * frameDelta).length,
        'end gap (m)': simulation.press.gap.toFixed(3),
      }))
    }
  }
  return rows
}

function measureScenes(simulation) {
  const results = []
  for (const [scene, { budget, setUp }] of Object.entries(scenes)) {
    simulation.resetExperiment()
    setUp(simulation)
    const frames = []
    const speed = crush(simulation, frames)
    if ([...simulation.workpieces.values()].some(piece => !piece.damaged && piece.definition.id !== 'chips')) {
      throw new Error(`An object survived the scene with ${scene}`)
    }
    const p95 = percentile(frames, 0.95)
    if (check && !(p95 <= budget)) {
      console.error(`${scene} p95 ${p95.toFixed(3)} ms exceeds ${budget} ms per tick`)
      process.exitCode = 1
    }
    results.push(sceneRow(scene, frames, {
      ...(check ? { 'budget (ms)': budget } : { 'share of real time': speed.toFixed(2) }),
      'UI reading p50 (ms)': percentile(timed(20, () => simulation.snapshot()), 0.5).toFixed(2),
    }))
  }

  // The debris of the last scene is still there.
  const edits = []
  for (let i = 0; i < 20; i++) {
    while (!simulation.canSpawn) simulation.advance(frameDelta)
    const { sceneRevision } = simulation
    edits.push(...timed(1, () => simulation.travelHistory(i % 2 ? 'redo' : 'undo')))
    if (simulation.sceneRevision === sceneRevision) throw new Error('Nothing to undo')
  }
  results.push(sceneRow('undo and redo', edits))

  simulation.resetExperiment()
  scenes['brick, ice and apple'].setUp(simulation)
  crush(simulation, [])
  while (!simulation.canReplay) simulation.advance(frameDelta)
  const frames = []
  simulation.startReplay()
  // Long enough for the ram to come down at a quarter of its speed.
  for (let seconds = 0; seconds < 16 && simulation.replaying; seconds += frameDelta) measureFrames(simulation, 1, frames)
  simulation.stopReplay()
  results.push(sceneRow('slow-motion replay', frames))
  return results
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
    if (!check && process.argv.includes('--shells')) {
      console.table(measureShells(simulation))
    } else if (!check && process.argv.includes('--eight-balls')) {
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
      console.table(measureScenes(simulation))
    }
  } finally {
    simulation.dispose()
  }
} finally {
  await server.close()
}
