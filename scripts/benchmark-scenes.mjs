// Production browser benchmark. Run with optional preset IDs, e.g. node scripts/benchmark-scenes.mjs domino-effect
import { chromium } from '@playwright/test'
import { build, createServer, preview } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// --objects runs one specimen and four at a time. Select a case with e.g. --objects clay-4.
const objects = process.argv.includes('--objects')
const halfSize = process.argv.includes('--half-size')
if (halfSize && !objects) throw new Error('--half-size requires --objects')

// Instrument only the temporary build. Reuse the clock's tick timings.
const timings = {
  name: 'scene-timings', enforce: 'pre',
  transform(code, id) {
    if (objects && id.endsWith('/compression.ts')) return code.replace(/    world\.step\(.*\)/, `
    const started = performance.now()
    $&
    window.worldMs += performance.now() - started`)
    if (id.endsWith('/SimulationClock.ts')) return code.replace('elapsed = total', 'window.tickTimes.push(lastTickMs); elapsed = total')
    if (id.endsWith('/PressSimulation.ts')) return code.replace('advance(delta: number) {', `advance(delta: number) {
      window.sim = this
      window.tickTimes = []
      window.worldMs = 0
      const seconds = this.advanceTimed(delta)
      if (window.framesInStroke && delta > 0) window.framesInStroke.push({
        seconds, delta, world: window.worldMs, ticks: window.tickTimes, contact: !!this.replay.recording?.contact,
        gap: this.press.gap, bottom: this.press.atBottom
      })
      return seconds
    }
    advanceTimed(delta: number) {`)
  },
}

function observe() {
  const request = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = callback => request(time => {
    const start = performance.now()
    const before = window.framesInStroke?.length
    callback(time)
    if (window.framesInStroke?.length > before) window.framesInStroke.at(-1).ms = performance.now() - start
  })
}

function stopped(objects) {
  const frames = window.framesInStroke
  const last = frames.at(-1)
  if (!last?.contact) return false
  // Include a full simulated second of contact even for very short objects.
  if (objects && window.sim.replay.recording.duration - window.sim.replay.recording.contact < 119) return false
  if (last.bottom) return true
  let held = 0
  for (let i = frames.length - 1; i >= 0 && frames[i].gap - last.gap < 0.005; i--) {
    held += frames[i].seconds
    if (held >= 0.5) return true
  }
  return false
}

function summarize(frames) {
  const first = frames.findIndex(f => f.contact)
  if (first < 0) throw new Error('No recorded contact')
  frames = frames.slice(first)
  const ticks = frames.flatMap(f => f.ticks)
  if (!ticks.length) throw new Error('Missing clock timings')
  const sum = values => values.reduce((a, b) => a + b, 0)
  const percentile = (values, p) => +values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1].toFixed(2)
  const wall = sum(frames.map(f => f.delta))
  const speed = sum(frames.map(f => f.seconds)) / wall
  let low = Infinity, start = 0, real = 0, simulated = 0
  for (const f of frames) {
    real += f.delta
    simulated += f.seconds
    while (real - frames[start].delta >= 0.5) {
      real -= frames[start].delta
      simulated -= frames[start++].seconds
    }
    if (real >= 0.5) low = Math.min(low, simulated / real)
  }
  const engine = sum(frames.map(f => f.world))
  if (objects && !engine) throw new Error('Missing world.step timings')
  return {
    ...(objects && { worldPct: Math.round(100 * engine / sum(ticks)), ticks: ticks.length }),
    speed: Math.round(speed * 100), low: Number.isFinite(low) ? Math.round(low * 100) : null,
    fps: Math.round(frames.length / wall), median: percentile(ticks, 0.5), p95: percentile(ticks, 0.95),
    other: percentile(frames.map(f => f.ms - sum(f.ticks)), 0.95),
    worst: percentile(frames.map(f => f.ms), 1), duration: +wall.toFixed(2), gap: +frames.at(-1).gap.toFixed(3),
  }
}

async function measure(browser, url, scene) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 840 }, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.addInitScript(observe)
    await page.goto(url + (scene.path ?? ''))
    if (!scene.path) {
      await page.getByRole('button', { name: 'Sandbox', exact: true }).click()
      await page.getByRole('button', { name: 'Scenes', exact: true }).click()
      await page.getByRole('button', { name: 'Open preset ' + scene.name, exact: true }).click()
    }
    await page.waitForFunction(() => window.sim?.workpieces.size && window.sim.canSpawn && !document.querySelector('dialog[open]'))
    await page.waitForTimeout(3000)
    await page.evaluate(() => { window.framesInStroke = [] })
    await page.keyboard.down('ArrowDown')
    const timeout = await page.waitForFunction(stopped, objects, { timeout: 9000 }).then(() => false, error => {
      if (error.name !== 'TimeoutError') throw error
      return true
    })
    const frames = await page.evaluate(() => window.framesInStroke)
    const details = objects && await page.evaluate(() => {
      const pieces = [...window.sim.workpieces.values()]
      return { fragments: pieces.reduce((n, p) => n + (p.fragments?.length ?? 0), 0), damaged: pieces.filter(p => p.damaged).length }
    })
    await page.keyboard.up('ArrowDown')
    if (errors.length) throw new Error(errors.join(', '))
    return { id: scene.id, ...summarize(frames), timeout, scale: scene.scale, ...details }
  } finally {
    await page.close()
  }
}

// Lay out four equal specimens without changing the press or overlapping their bounds.
// Long, narrow pieces fit in rows. Reduce the size only if neither arrangement fits.
async function objectScenes(server) {
  const { workpieceCatalogue, scaledWorkpiece, defaultCatalogueScale } = await server.ssrLoadModule('/src/objects/workpieceDefinitions.ts')
  const { createPlacementDraft, placedBounds } = await server.ssrLoadModule('/src/simulation/placementDraft.ts')
  const { stackParts } = await server.ssrLoadModule('/src/objects/stackParts.ts')
  const { encodeScene } = await server.ssrLoadModule('/src/simulation/sharedScene.ts')
  const samples = []
  for (const base of workpieceCatalogue) {
    for (const count of [1, 4]) {
      const { id } = base
      let scale = halfSize ? 0.5 : base.catalogueScale ?? defaultCatalogueScale
      const pose = base.defaultPose
      const draft = createPlacementDraft(base, pose)
      const bounds = placedBounds(draft, pose, scale)
      const width = bounds.max.x - bounds.min.x
      const depth = bounds.max.z - bounds.min.z
      const columns = count === 1 || (width > 0.96 && depth <= 0.46) ? 1 : 2
      const rows = count / columns
      const fit = Math.min(1, (2 / columns - 0.04) / width, (2 / rows - 0.04) / depth)
      if (fit < 1) scale = Math.floor(scale * fit * 100) / 100
      const definition = scaledWorkpiece(base, scale)
      const { min, max } = placedBounds(draft, pose, scale)
      const pieces = Array.from({ length: count }, (_, i) => {
        const x = (2 * (i % columns) + 1) / columns - 1 + pose.position.x - (min.x + max.x) / 2
        const z = (2 * Math.floor(i / columns) + 1) / rows - 1 + pose.position.z - (min.z + max.z) / 2
        const y = definition.stackCount ? definition.dimensions.height / 2 : pose.position.y - min.y + 0.002
        const start = { position: { x, y, z }, orientation: pose.orientation }
        const parts = definition.stackCount ? stackParts(definition, start) : [{ definition, pose: start }]
        return parts.map(part => ({ id: part.definition.id, scale, pose: part.pose }))
      }).flat()
      const code = await encodeScene({ head: 'flat', fixture: 'none', speed: 0.6, force: 2500, pieces })
      samples.push({ id: id + '-' + count, scale, path: 'sandbox#scene=' + code })
    }
  }
  return samples
}

async function scenes(server) {
  if (objects) return objectScenes(server)
  const { scenePresets } = await server.ssrLoadModule('/src/presets/catalogue.ts')
  return scenePresets
}

const outDir = await mkdtemp(join(tmpdir(), 'press-scenes-'))
const config = { logLevel: 'error', build: { outDir }, preview: { host: '127.0.0.1', port: 0 } }
async function loadScenes() {
  const loader = await createServer({ server: { middlewareMode: true, hmr: false }, logLevel: 'error' })
  try {
    return await scenes(loader)
  } finally {
    await loader.close()
  }
}

let browser, server
try {
  const wanted = process.argv.slice(2).filter(arg => arg !== '--objects' && arg !== '--half-size')
  const available = await loadScenes()
  for (const id of wanted) if (!available.some(s => s.id === id)) throw new Error('Unknown scene ' + id)
  const list = available.filter(s => !wanted.length || wanted.includes(s.id))
  if (!list.length) throw new Error('No matching scenes')
  await build({ ...config, plugins: [timings] })
  server = await preview(config)
  browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : ['--enable-gpu'] })
  console.error('Chromium', browser.version())
  for (const scene of list) {
    try {
      console.log(JSON.stringify(await measure(browser, server.resolvedUrls.local[0], scene)))
    } catch (error) {
      console.error(scene.id, error)
      process.exitCode = 1
    }
  }
} finally {
  await browser?.close()
  await server?.close()
  await rm(outDir, { recursive: true, force: true })
}
