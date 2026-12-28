// node scripts/benchmark-lamp.mjs
// Measure browser CPU work with real lamp assets, without waiting for GPU draws or animation frames.
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

async function benchmark() {
  const { PressSimulation } = await import('/src/simulation/PressSimulation.ts')
  const { fixedStep } = await import('/src/simulation/rig.mjs')
  const { workpieceDefinitions: { lavalamp } } = await import('/src/objects/workpieceDefinitions.ts')
  const { LavaWax } = await import('/src/objects/lavaWax.ts')
  const { loadWorkpieceAsset } = await import('/src/rendering/workpieceAssets.ts')
  const { fragmentMaterials, workpieceMaterial } = await import('/src/rendering/workpieceVisual.ts')
  const { fragmentBatches, prepareFractureModel } = await import('/src/rendering/fractureDisplay.ts')
  const { pourWax } = await import('/src/rendering/lavaLamp.ts')
  const { qualityLevels } = await import('/src/rendering/quality.ts')
  await loadWorkpieceAsset('lavalamp')
  prepareFractureModel(lavalamp)

  const rows = []
  function report(name, samples) {
    samples.sort((a, b) => a - b)
    const ms = value => +value.toFixed(2)
    const percentile = p => ms(samples[Math.ceil(samples.length * p) - 1])
    rows.push({ name, samples: samples.length, mean: ms(samples.reduce((a, b) => a + b) / samples.length),
      p50: percentile(0.5), p95: percentile(0.95) })
  }

  for (const [level, quality] of Object.entries(qualityLevels)) {
    for (const count of level === 'high' ? [1, 9, 16] : [16]) {
      const lamps = Array.from({ length: count }, (_, i) => ({
        layers: workpieceMaterial(lavalamp, false, false, quality),
        wax: LavaWax.warm({ x: i / 5, z: 0 }),
      }))
      const times = []
      const up = { x: 0, y: 1, z: 0 }
      for (let frame = -30; frame < 120; frame++) {
        const start = performance.now()
        for (const { wax } of lamps) wax.flow(1 / 60, up)
        for (const { layers, wax } of lamps) pourWax(layers, wax)
        if (frame >= 0) times.push(performance.now() - start)
      }
      report(`Idle, ${count} at ${level}`, times)
      for (const { layers } of lamps) for (const layer of layers) layer.dispose()
    }
  }

  const fracture = [], build = [], first = [], total = [], bending = []
  for (let trial = -2; trial < 12; trial++) {
    const sim = new PressSimulation('empty')
    const x = (trial % 4) * 0.03
    sim.loadSharedScene({ head: 'flat', fixture: 'none', speed: 0.6, force: 2500,
      pieces: [{ id: 'lavalamp', scale: 1, pose: { ...lavalamp.defaultPose, position: { x, y: lavalamp.dimensions.height / 2, z: 0 } } }] })
    const lamp = sim.workpiece
    for (let i = 0; i < 240; i++) sim.advance(fixedStep)
    sim.move('lower')
    let display, layers
    for (let tick = 0; tick < 400; tick++) {
      const start = performance.now()
      sim.advance(fixedStep)
      if (!lamp.fragments) continue
      const broken = performance.now()
      if (!display) {
        layers = fragmentMaterials(lamp.definition, lamp.definition.appearance)
        display = fragmentBatches(lamp.fractureDefinition, layers)
        const built = performance.now()
        display.update(lamp.fragments)
        const drawn = performance.now()
        if (trial >= 0) {
          fracture.push(broken - start)
          build.push(built - broken)
          first.push(drawn - built)
          total.push(drawn - start)
        }
      } else {
        display.update(lamp.fragments)
        if (trial >= 0) bending.push(performance.now() - broken)
      }
    }
    if (!display) throw new Error('Lamp did not burst')
    display.dispose()
    for (const layer of layers) layer.dispose()
    sim.dispose()
  }
  report('Break, solver', fracture)
  report('Break, build display', build)
  report('Break, first update', first)
  report('Break, total', total)
  report('Later display updates', bending)
  return rows
}

const server = await createServer({ logLevel: 'error', server: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch()
try {
  await server.listen()
  const page = await browser.newPage()
  // Let Vite resolve Rapier exactly as it does for the app. No background scene competes with the benchmark.
  const body = await server.transformIndexHtml('/index.html', `<html><head></head><body>
    <script type="module">import { init } from '@dimforge/rapier3d-compat'; window.ready = init()</script>
  </body></html>`)
  await page.route('**/index.html', route => route.fulfill({ contentType: 'text/html', body }))
  await page.goto(server.resolvedUrls.local[0] + 'index.html')
  await page.evaluate(() => window.ready)
  console.log(`Chromium ${browser.version()}, milliseconds per update`)
  console.table(await page.evaluate(benchmark))
} finally {
  await browser.close()
  await server.close()
}
