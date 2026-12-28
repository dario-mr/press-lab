// node scripts/benchmark-clock.mjs
import { runBenchmark } from './benchmark-browser.mjs'

async function benchmark() {
  const { PressSimulation } = await import('/src/simulation/PressSimulation.ts')
  const { alarmClockPieces } = await import('/src/objects/alarmClock.ts')
  const looseCount = alarmClockPieces.length - 1 // The pane is replaced by its splinters.
  const { closedGap } = await import('/src/simulation/PressController.ts')
  const { fixedStep } = await import('/src/simulation/rig.mjs')
  const { workpieceDefinitions: { alarmclock } } = await import('/src/objects/workpieceDefinitions.ts')
  const { loadWorkpieceAsset } = await import('/src/rendering/workpieceAssets.ts')
  const { fragmentMaterials } = await import('/src/rendering/workpieceVisual.ts')
  const { fragmentBatches, prepareFractureModel } = await import('/src/rendering/fractureDisplay.ts')
  await loadWorkpieceAsset('alarmclock')
  prepareFractureModel(alarmclock)

  const frame = 1 / 60
  const scale = 0.75
  function crush(count, samples) {
    const sim = new PressSimulation('empty')
    const pieces = Array.from({ length: count }, (_, i) => {
      const x = count === 1 ? 0 : i % 2 ? -0.35 : 0.35
      const z = count < 4 ? 0 : i < 2 ? -0.25 : 0.25
      const position = { x, y: alarmclock.dimensions.height * scale / 2, z }
      return { id: 'alarmclock', scale, pose: { ...alarmclock.defaultPose, position } }
    })
    sim.loadSharedScene({ head: 'flat', fixture: 'none', speed: 0.6, force: 2500, pieces })
    const clocks = Array.from(sim.workpieces.values())
    const displays = [], materials = []
    for (let i = 0; i < 120; i++) sim.advance(fixedStep)
    sim.move('lower')
    // Four clocks can take longer to squeeze flat. Include half a second under load.
    let tick = 0
    let closed
    while (closed === undefined || tick - closed < 0.5 / fixedStep) {
      if (tick >= 900) throw new Error(`Press stalled at gap ${sim.press.gap}`)
      const start = performance.now()
      const elapsed = sim.advance(frame)
      const solved = performance.now()
      if (!elapsed) throw new Error('Stroke stopped early')
      tick += Math.round(elapsed / fixedStep)
      if (sim.press.gap <= closedGap + 0.005) closed ??= tick
      if (!clocks.some(clock => clock.fragments)) continue
      clocks.forEach((clock, i) => {
        if (!clock.fragments) return
        if (!displays[i]) {
          materials[i] = fragmentMaterials(clock.definition, clock.definition.appearance)
          displays[i] = fragmentBatches(clock.fractureDefinition, materials[i])
        }
        displays[i].update(clock.fragments)
      })
      const end = performance.now()
      samples.push({ physics: solved - start, display: end - solved, total: end - start, elapsed, late: tick > 370 })
    }
    if (clocks.length !== count || clocks.some(clock => clock.fragments?.length !== looseCount)) throw new Error('Incomplete crush')
    displays.forEach(display => display.dispose())
    materials.flat().forEach(layer => layer.dispose())
    sim.dispose()
  }

  function report(count, phase, samples) {
    const ticks = Math.round(samples.reduce((total, sample) => total + sample.elapsed, 0) / fixedStep)
    function percentile(key, p) {
      const sorted = samples.map(sample => sample[key]).sort((a, b) => a - b)
      return +sorted[Math.ceil(p * sorted.length) - 1].toFixed(2)
    }
    return {
      count, phase, frames: samples.length, physics95: percentile('physics', 0.95), display95: percentile('display', 0.95),
      total50: percentile('total', 0.5), total95: percentile('total', 0.95),
      overBudget: samples.filter(sample => sample.total > 1000 * frame).length,
      droppedTicks: Math.round(samples.length * frame / fixedStep) - ticks,
      ticksPerSecond: +(ticks / (samples.length * frame)).toFixed(1),
    }
  }

  crush(4, []) // Warm the solver and deformation code.
  return [1, 2, 4].flatMap(count => {
    const samples = []
    for (let i = 0; i < 3; i++) crush(count, samples)
    return [
      report(count, 'through tick 370', samples.filter(s => !s.late)),
      report(count, 'compression and hold', samples.filter(s => s.late)),
      report(count, 'overall', samples),
    ]
  })
}

await runBenchmark(benchmark)
