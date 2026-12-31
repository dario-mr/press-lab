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
import { captureFolder, publishCapture } from './captureOutput.mjs'
import { crush, stages, withGame } from './gamePage.mjs'

const representative = ['can', 'bottle', 'ball', 'brick', 'tile', 'glass', 'crate', 'melon', 'laptop']
// From above, the plate would hide the crush. This looks in just over the bed.
const view = { eye: [1.5, 1.05, 4.9], target: [0, 0.42, 0] }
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

async function photograph(game, browser, id, output) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 840 }, deviceScaleFactor: 2 })
  try {
    page.setDefaultTimeout(60_000)
    const ticks = {}
    await crush(game, page, id, async (stage, tick) => {
      ticks[stage] = tick
      const box = await page.locator('.viewport canvas').boundingBox()
      const clip = { x: box.x + box.width / 2 - 400, y: box.y + box.height / 2 - 300, width: 800, height: 600 }
      await page.screenshot({ path: picture(output, id, stage), type: 'jpeg', quality: 90, clip })
    }, view)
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

await withGame(async game => {
  const ids = positionals.length ? positionals : options.all ? game.ids : representative
  game.check(ids)
  const earlier = baseline && JSON.parse(readFileSync(join(baseline, 'ticks.json'), 'utf8'))

  await publishCapture(root, options.as, async output => {
    const queue = [...ids]
    const shots = {}
    const errors = []
    await Promise.all(Array.from({ length: Math.min(3, ids.length) }, async () => {
      const browser = await game.launch()
      for (let id = queue.shift(); id; id = queue.shift()) {
        try {
          shots[id] = await photograph(game, browser, id, output)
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
      const page = await (await game.launch()).newPage()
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
})
