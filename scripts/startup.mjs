// Measures a cold start of the production build on a throttled connection. Needs a fresh build.
import { chromium } from '@playwright/test'
import { preview } from 'vite'

const megabits = 25
const latency = 40

const server = await preview({ preview: { host: '127.0.0.1', port: 4174, strictPort: true } })
const browser = await chromium.launch({
  args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 840 } })
  const devtools = await page.context().newCDPSession(page)
  await devtools.send('Network.enable')
  await devtools.send('Network.emulateNetworkConditions', {
    offline: false, latency, downloadThroughput: megabits * 125_000, uploadThroughput: megabits * 125_000,
  })
  await devtools.send('Performance.enable')
  let bytes = 0
  devtools.on('Network.dataReceived', ({ encodedDataLength }) => { bytes += encodedDataLength })
  let peakHeap = 0
  const sampling = setInterval(async () => {
    const { metrics } = await devtools.send('Performance.getMetrics').catch(() => ({ metrics: [] }))
    peakHeap = Math.max(peakHeap, metrics.find(({ name }) => name === 'JSHeapUsedSize')?.value ?? 0)
  }, 250)
  await page.addInitScript(() => {
    window.linkedAt = 0
    window.longest = 0
    let last = performance.now()
    const tick = now => {
      window.longest = Math.max(window.longest, now - last)
      last = now
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    const link = WebGL2RenderingContext.prototype.linkProgram
    WebGL2RenderingContext.prototype.linkProgram = function (program) {
      window.linkedAt = performance.now()
      link.call(this, program)
    }
  })

  const start = performance.now()
  const results = []
  const mark = async milestone => results.push({
    milestone, seconds: +((performance.now() - start) / 1000).toFixed(2), 'downloaded (MB)': +(bytes / 1e6).toFixed(1),
    'longest frame since the last (ms)': Math.round(await page.evaluate(() => [window.longest, window.longest = 0][0])),
  })
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'commit' })
  await page.getByRole('button', { name: 'Sandbox', exact: true }).click()
  const canvas = page.locator('.viewport canvas')
  await canvas.waitFor({ timeout: 60_000 })
  await page.getByText('Building up pressure…').waitFor({ state: 'detached', timeout: 60_000 })
  await mark('press visible')
  const can = page.getByRole('button', { name: 'Can', exact: true })
  await page.waitForFunction(element => !element.disabled, await can.elementHandle(), { timeout: 60_000 })
  await mark('can ready')
  const tile = await can.boundingBox()
  const stage = await canvas.boundingBox()
  await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2)
  await page.mouse.down()
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height * 0.64, { steps: 4 })
  await page.waitForSelector('.viewport canvas[data-placement="valid"]')
  await page.mouse.up()
  await page.waitForSelector('.viewport canvas:not([data-placement])')
  await mark('can placed')
  await page.waitForFunction(() => ![...document.querySelectorAll('.catalogue-item')].some(item => item.disabled), undefined, { timeout: 60_000 })
  await mark('whole catalogue ready')
  await page.waitForFunction(() => performance.now() - window.linkedAt > 2000, undefined, { timeout: 60_000, polling: 100 })
  await mark('shaders ready (+2 s)')

  const frames = page.evaluate(() => new Promise(resolve => {
    const gaps = []
    let last = performance.now()
    const tick = now => {
      gaps.push(now - last)
      last = now
      if (gaps.length < 240) requestAnimationFrame(tick)
      else resolve(gaps.slice(1).sort((a, b) => a - b))
    }
    requestAnimationFrame(tick)
  }))
  await page.keyboard.down('ArrowDown')
  const gaps = await frames
  await page.keyboard.up('ArrowDown')
  clearInterval(sampling)
  console.log(`${megabits} Mbit/s, ${latency} ms latency`)
  console.table(results)
  console.table([{
    'first crush p50 (ms)': +gaps[Math.floor(gaps.length / 2)].toFixed(1),
    'first crush p95 (ms)': +gaps[Math.floor(gaps.length * 0.95)].toFixed(1),
    'first crush worst (ms)': +gaps.at(-1).toFixed(1),
    'peak JS heap (MB)': Math.round(peakHeap / 1e6),
  }])
} finally {
  await browser.close()
  await server.close()
}
