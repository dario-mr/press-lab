// Production browser benchmark. Run with optional preset IDs, e.g. node scripts/benchmark-scenes.mjs accordion
import { chromium } from '@playwright/test'
import { build, createServer, preview } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Instrument only the temporary build. Reuse the clock's tick timings.
const timings = {
  name: 'scene-timings', enforce: 'pre',
  transform(code, id) {
    if (id.endsWith('/SimulationClock.ts')) return code.replace('elapsed = total', 'window.tickTimes.push(lastTickMs); elapsed = total')
    if (id.endsWith('/PressSimulation.ts')) return code.replace('advance(delta: number) {', `advance(delta: number) {
      window.sim = this
      window.tickTimes = []
      const seconds = this.advanceTimed(delta)
      if (window.framesInStroke && delta > 0) window.framesInStroke.push({
        seconds, delta, ticks: window.tickTimes, contact: !!this.replay.recording?.contact,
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

function stopped() {
  const frames = window.framesInStroke
  const last = frames.at(-1)
  if (!last?.contact) return false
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
  return {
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
    await page.goto(url + (scene.hash ?? ''))
    if (!scene.hash) {
      await page.getByRole('button', { name: 'Scenes', exact: true }).click()
      await page.getByRole('button', { name: 'Open preset ' + scene.name, exact: true }).click()
    }
    await page.waitForFunction(() => window.sim?.workpieces.size && window.sim.canSpawn && !document.querySelector('dialog[open]'))
    await page.waitForTimeout(3000)
    await page.evaluate(() => { window.framesInStroke = [] })
    await page.keyboard.down('ArrowDown')
    const timeout = await page.waitForFunction(stopped, null, { timeout: 9000 }).then(() => false, error => {
      if (error.name !== 'TimeoutError') throw error
      return true
    })
    const frames = await page.evaluate(() => window.framesInStroke)
    await page.keyboard.up('ArrowDown')
    if (errors.length) throw new Error(errors.join(', '))
    return { id: scene.id, ...summarize(frames), timeout }
  } finally {
    await page.close()
  }
}

async function scenes(server) {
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
  const wanted = process.argv.slice(2)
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
