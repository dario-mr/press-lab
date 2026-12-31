// Times the drawing of one frame, GPU included. The frame rate hides that cost until a frame misses the display's refresh.
//   pnpm benchmark:render                        a few loads, from bare metal to a pile of broken glass
//   pnpm benchmark:render glass bottle-pyramid   only these objects or presets
//   pnpm benchmark:render --against 3fa99da      next to an earlier commit, two rounds each
// Nothing else should use the GPU meanwhile.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { crush, withGame } from './gamePage.mjs'

const { values: { against, quality, json }, positionals } = parseArgs({
  allowPositionals: true,
  options: { against: { type: 'string' }, quality: { type: 'string', default: 'high' }, json: { type: 'boolean' } },
})
if (!['high', 'medium', 'low'].includes(quality)) throw new Error('Choose high, medium or low')
const ids = positionals.length ? positionals : ['can', 'brick', 'glass', 'bottle-pyramid']
const measured = { rest: 'at rest', failure: 'first failure', squeezed: 'furthest down', settled: 'settled' }

// Wrap the renderer only in the benchmark server. Skip draws between the measured stages.
const timer = {
  name: 'render-timer',
  load(id) {
    if (!id.endsWith('/rendering/workshopRenderer.ts')) return
    return `
      import { workshopRenderer as create } from './workshopRenderer.ts?original'
      export function workshopRenderer(...args) {
        const renderer = create(...args)
        const draw = renderer.drawFrame
        renderer.drawFrame = (...frame) => {
          window.drawFrame = () => draw(...frame)
          if (!window.capture?.going) window.drawFrame()
        }
        return renderer
      }
    `
  },
}

// Historical comparisons before drawFrame was extracted must time both calls together.
const inlineTimer = {
  name: 'inline-render-timer',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/scene/Workshop.tsx')) return
    const drawing = /if\s*\(objects\.current\)\s*reflectInBed\([^;\n]+\)\s*;?\s*renderView\(\)/
    if (!drawing.test(code)) throw new Error('Cannot identify the frame draw in the comparison commit')
    return code.replace(drawing, frame => `window.drawFrame = () => {\n${frame}}\nif (!window.capture?.going) window.drawFrame()\n`)
  },
}

/** Runs in the page. Milliseconds per frame: the median of eleven batches, after two to warm up. */
function time() {
  const gl = document.querySelector('.viewport canvas').getContext('webgl2')
  const pixel = new Uint8Array(4)
  const batches = []
  for (let batch = 0; batch < 13; batch++) {
    const start = performance.now()
    for (let i = 0; i < 10; i++) window.drawFrame()
    // Reading a pixel waits for the GPU to finish.
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    if (batch >= 2) batches.push((performance.now() - start) / 10)
  }
  return batches.sort((a, b) => a - b)[5]
}

async function measure(version, id) {
  const { game, browser } = version
  // A large window at device scale 1 also shows costs that grow with the CSS size.
  const page = await browser.newPage({ viewport: { width: 3440, height: 1300 }, deviceScaleFactor: 1 })
  try {
    page.setDefaultTimeout(60_000)
    await page.addInitScript(level => localStorage.setItem('press-lab-quality', level), quality)
    const result = {}
    await crush(game, page, id, async (stage, tick) => {
      if (!measured[stage]) return
      await page.waitForTimeout(800)
      version.device ??= await page.evaluate(() => {
        const gl = document.querySelector('.viewport canvas').getContext('webgl2')
        const info = gl.getExtension('WEBGL_debug_renderer_info')
        return {
          browser: navigator.userAgent, gpu: info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL),
          viewport: [innerWidth, innerHeight], buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
        }
      })
      result[stage] = { tick, ms: await page.evaluate(time) }
    })
    return result
  } finally {
    await page.close()
  }
}

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length
const spread = values => Math.max(...values) - Math.min(...values)

/** `versions` are the working tree and, before it, the commit to compare with. */
async function compare(versions) {
  const rows = []
  for (const id of ids) {
    // The second round goes in reverse, so a Mac that warms up slows both versions alike.
    const order = versions.length > 1 ? [...versions, ...versions.toReversed()] : versions
    const rounds = []
    for (const version of order) rounds.push({ version, result: await measure(version, id) })
    for (const [stage, label] of Object.entries(measured)) {
      const ticks = rounds.map(round => round.result[stage]?.tick)
      if (ticks.every(tick => tick === undefined)) continue
      if (new Set(ticks).size > 1) throw new Error(`${id} ${stage} has different ticks: ${ticks.join(', ')}`)
      const times = versions.map(version => rounds.filter(round => round.version === version).map(round => round.result[stage].ms))
      const row = { load: `${id}, ${label}`, tick: ticks[0] }
      versions.forEach(({ name }, i) => { row[`${name} (ms)`] = +mean(times[i]).toFixed(1) })
      if (versions.length > 1) {
        row.change = +(mean(times[1]) - mean(times[0])).toFixed(1) || 0
        // A change no larger than this is noise.
        row['between rounds'] = +Math.max(...times.map(spread)).toFixed(1)
      }
      rows.push(row)
    }
    console.error(`${id} done`)
  }
  const devices = Object.fromEntries(versions.map(({ name, device }) => [name, device]))
  if (json) console.log(JSON.stringify({ against, quality, devices, rows }, null, 2))
  else {
    console.log(quality, devices)
    console.table(rows)
  }
}

const serve = (name, root, work) => withGame(async game => {
  game.check(ids)
  await work({ name, game, browser: await game.launch() })
  // Its own cache, since the timer would make a running dev server rebuild the shared one.
}, { root, cacheDir: resolve('node_modules/.vite', `benchmark-render-${name}`), plugins: [existsSync(join(root, 'src/rendering/workshopRenderer.ts')) ? timer : inlineTimer] })

if (!against) {
  await serve('now', resolve('.'), now => compare([now]))
} else {
  // Vite only serves real paths, and the Mac's temporary folder is a link.
  const earlier = realpathSync(mkdtempSync(join(tmpdir(), 'press-render-')))
  try {
    execFileSync('tar', ['x', '-C', earlier], { input: execFileSync('git', ['archive', against, 'src', 'index.html', 'vite.config.ts'], { maxBuffer: 2 ** 30 }) })
    // shortcut: the earlier commit runs on today's packages, install its own once a comparison spans an upgrade.
    symlinkSync(resolve('node_modules'), join(earlier, 'node_modules'))
    await serve('before', earlier, before => serve('now', resolve('.'), now => compare([before, now])))
  } finally {
    rmSync(earlier, { recursive: true, force: true })
  }
}
