// Photographs a crush at the same six moments every time, so a change to one object or to the lighting shows up
// everywhere it matters. The physics advances tick by tick instead of by the clock, so every run gets the same frames.
//   pnpm capture                     a few objects that cover every kind of material, into .previews/capture/now
//   pnpm capture brick mug           only these
//   pnpm capture --all               the whole catalogue, for a periodic review
//   pnpm capture --as before         into another folder
//   pnpm capture --against before    next to an earlier capture, with how much of each picture changed
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import { captureFolder, publishCapture } from './captureOutput.mjs'

const stages = { rest: 'At rest', contact: 'First contact', failure: 'First failure', squeezed: 'Furthest down', released: 'Just released', settled: 'Settled' }
const representative = ['can', 'bottle', 'ball', 'brick', 'tile', 'glass', 'crate', 'melon', 'laptop']
const root = resolve('.previews/capture')
const picture = (folder, id, stage) => join(folder, `${id}-${stage}.jpg`)

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { all: { type: 'boolean' }, as: { type: 'string', default: 'now' }, against: { type: 'string' } },
})
const destination = captureFolder(root, options.as)
const baseline = options.against === undefined ? undefined : captureFolder(root, options.against)
if (baseline && destination.toLowerCase() === baseline.toLowerCase()) {
  throw new Error('A capture cannot replace the one it is compared with')
}

/** Runs in the page before the app. Takes over the clock, and holds the scene still at each moment. */
function takeOver() {
  // Dust and chips scatter at random.
  let seed = 1
  Math.random = () => {
    seed = seed + 0x6d2b79f5 | 0
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
  const capture = window.capture = { going: false, tick: 0, since: 0, still: 0, waiting: 0 }
  // Broken pieces get their shapes from a worker.
  const post = Worker.prototype.postMessage
  const listening = new WeakSet()
  Worker.prototype.postMessage = function (message, ...rest) {
    if (!listening.has(this)) this.addEventListener('message', () => capture.waiting--)
    listening.add(this)
    capture.waiting += message.requests?.length ?? 0
    post.call(this, message, ...rest)
  }

  function reached({ press, running, workpieces }) {
    const pieces = [...workpieces.values()]
    const down = press.atBottom || capture.still > 48
    switch (capture.stage) {
      case 'rest': return !running || capture.since > 480
      // The ram needs its full force to get going.
      case 'contact': return down || (capture.since > 10 && press.thrust > 3)
      case 'failure': {
        const failed = pieces.some(piece => piece.definition.material.fracture ? piece.fragments : piece.damaged)
        // A moment later, the pieces have started to part.
        capture.failedFor = failed ? (capture.failedFor ?? 0) + 1 : undefined
        capture.missed = down && !failed
        return down || capture.failedFor > 6
      }
      // Rubble can go on giving way for a long time.
      case 'squeezed': return down || capture.since > 480
      case 'released': return capture.since > 30
      case 'settled': return !running || capture.since > 1440
    }
  }
  // From above, the plate would hide the crush. This looks in just over the bed, before the app reads its home view.
  Promise.all([import('/src/scene/pressView.ts'), import('/src/simulation/PressSimulation.ts')]).then(([view, { PressSimulation }]) => {
    Object.assign(view.homePosition, [1.5, 1.05, 4.9])
    Object.assign(view.homeTarget, [0, 0.42, 0])
    const { advance } = PressSimulation.prototype
    const fixedStep = 1 / 120
    PressSimulation.prototype.advance = function () {
      capture.simulation = this
      let ticks = 0
      for (; ticks < 2 && capture.going; ticks++) {
        const { gap } = this.press
        advance.call(this, fixedStep)
        capture.tick++
        capture.since++
        capture.still = Math.abs(this.press.gap - gap) < 1e-4 ? capture.still + 1 : 0
        if (reached(this)) capture.going = false
      }
      return ticks * fixedStep
    }
    capture.ready = true
  })
}

async function photograph(browser, url, id, output) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 840 }, deviceScaleFactor: 2 })
  try {
    page.setDefaultTimeout(60_000)
    await page.addInitScript(takeOver)
    await page.goto(url)
    await page.waitForFunction(() => {
      const tiles = [...document.querySelectorAll('.catalogue-item')]
      return window.capture.ready && window.capture.simulation?.workpieces.size && tiles.length && tiles.every(tile => !tile.disabled)
    })
    await page.addStyleTag({ content: 'body * { visibility: hidden !important } .viewport canvas { visibility: visible !important }' })
    const box = await page.locator('.viewport canvas').boundingBox()
    const clip = { x: box.x + box.width / 2 - 400, y: box.y + box.height / 2 - 300, width: 800, height: 600 }
    const ticks = {}
    for (const stage of Object.keys(stages)) {
      if (stage === 'contact') await page.keyboard.down('s')
      if (stage === 'released') {
        await page.keyboard.up('s')
        await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === 'Reset press' || button.textContent.trim() === 'Reset press').click())
      }
      await page.evaluate(stage => {
        Object.assign(window.capture, { stage, since: 0, still: 0, missed: false, going: window.capture.simulation.running })
      }, stage)
      await page.waitForFunction(() => !window.capture.going)
      await page.waitForFunction(() => window.capture.waiting <= 0)
      // The last frame reaches the screen.
      await page.waitForTimeout(150)
      const { missed, tick } = await page.evaluate(() => ({ missed: window.capture.missed, tick: window.capture.tick }))
      if (missed) continue
      ticks[stage] = tick
      await page.screenshot({ path: picture(output, id, stage), type: 'jpeg', quality: 90, clip })
    }
    return ticks
  } finally {
    await page.close()
  }
}

/** The share of pixels that clearly changed between two pictures. */
async function difference(page, before, after) {
  const [a, b] = [before, after].map(file => `data:image/jpeg;base64,${readFileSync(file, 'base64')}`)
  return page.evaluate(async sources => {
    const [a, b] = await Promise.all(sources.map(async source => {
      const image = await createImageBitmap(await (await fetch(source)).blob())
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
      context.drawImage(image, 0, 0)
      return context.getImageData(0, 0, image.width, image.height).data
    }))
    if (a.length !== b.length) return 1
    let changed = 0
    for (let i = 0; i < a.length; i += 4) {
      if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 24) changed++
    }
    return changed / (a.length / 4)
  }, [a, b])
}

function report(ids, shots, earlier, changed) {
  const cell = (folder, id, stage, there) => there ? `<img src="../${folder}/${id}-${stage}.jpg" loading="lazy">` : ''
  const rows = ids.map(id => {
    const row = (folder, ticks) => `<tr><th>${id}<small>${folder}</small></th>${Object.keys(stages).map(stage => `<td>${
      cell(folder, id, stage, ticks?.[stage] !== undefined)}<small>${ticks?.[stage] === undefined ? 'none' : `tick ${ticks[stage]}`}${
      folder === options.as && changed[id]?.[stage] !== undefined ? `, ${(changed[id][stage] * 100).toFixed(1)}% changed` : ''}</small></td>`).join('')}</tr>`
    return (earlier ? row(options.against, earlier[id]) : '') + row(options.as, shots[id])
  }).join('\n')
  return `<!doctype html><meta charset="utf-8"><title>Press Lab capture</title>
<style>body{font:14px system-ui;background:#16181b;color:#ddd}td,th{padding:4px;vertical-align:top;text-align:left}img{width:300px;display:block}small{display:block;color:#999;font-weight:400}</style>
<table><tr><th></th>${Object.values(stages).map(name => `<th>${name}</th>`).join('')}</tr>
${rows}</table>`
}

const server = await createServer({ logLevel: 'error', server: { port: 0, host: '127.0.0.1' } })
await server.listen()
const browsers = []
try {
  const { port } = server.httpServer.address()
  const { workpieceCatalogue: catalogue, scaledWorkpiece, defaultCatalogueScale } = await server.ssrLoadModule('/src/objects/workpieceDefinitions.ts')
  const { encodeScene } = await server.ssrLoadModule('/src/simulation/sharedScene.ts')
  const { stackParts } = await server.ssrLoadModule('/src/objects/stackParts.ts')
  const all = catalogue.map(({ id }) => id)
  const ids = positionals.length ? positionals : options.all ? all : representative
  const unknown = ids.filter(id => !all.includes(id))
  if (unknown.length) throw new Error(`Unknown objects: ${unknown.join(', ')}`)
  const earlier = baseline && JSON.parse(readFileSync(join(baseline, 'ticks.json'), 'utf8'))

  await publishCapture(root, options.as, async output => {
    const queue = [...ids]
    const shots = {}
    const errors = []
    await Promise.all(Array.from({ length: Math.min(3, ids.length) }, async () => {
      // A browser gives all its frames to the page in front.
      const browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : ['--enable-unsafe-swiftshader'] })
      browsers.push(browser)
      for (let id = queue.shift(); id; id = queue.shift()) {
        const base = catalogue.find(object => object.id === id)
        const scale = base.catalogueScale ?? defaultCatalogueScale
        const definition = scaledWorkpiece(base, scale)
        const pieces = definition.stackCount
          ? stackParts(definition, { ...definition.defaultPose, position: { x: 0, y: definition.dimensions.height / 2, z: 0 } }).map(({ pose }) => ({ id, scale, pose }))
          : [{ id, scale, pose: definition.defaultPose }]
        const code = await encodeScene({ head: 'flat', fixture: 'none', speed: 0.6, force: 2500, pieces })
        try {
          shots[id] = await photograph(browser, `http://127.0.0.1:${port}/#scene=${code}`, id, output)
          console.log(`${id}: ${Object.entries(shots[id]).map(([stage, tick]) => `${stage} ${tick}`).join(', ')}`)
        } catch (error) {
          errors.push(`${id}: ${error.message}`)
        }
      }
    }))
    if (errors.length) throw new Error(errors.join('\n'))
    writeFileSync(join(output, 'ticks.json'), JSON.stringify(shots, null, 2))

    const changed = {}
    if (earlier) {
      const page = await browsers[0].newPage()
      for (const id of ids) {
        changed[id] = {}
        for (const stage of Object.keys(stages)) {
          if (earlier[id]?.[stage] === undefined || shots[id]?.[stage] === undefined) continue
          changed[id][stage] = await difference(page, picture(baseline, id, stage), picture(output, id, stage))
        }
        const list = Object.entries(changed[id]).filter(([, share]) => share > 0.005).map(([stage, share]) => `${stage} ${(share * 100).toFixed(1)}%`)
        if (list.length) console.log(`${id} looks different: ${list.join(', ')}`)
      }
    }
    writeFileSync(join(output, 'index.html'), report(ids, shots, earlier, changed))
  })
  console.log(`Open ${join(destination, 'index.html')}`)
} finally {
  await Promise.all(browsers.map(browser => browser.close()))
  await server.close()
}
