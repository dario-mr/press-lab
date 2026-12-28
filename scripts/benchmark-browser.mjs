import { chromium } from '@playwright/test'
import { createServer } from 'vite'

// Isolate the simulation and geometry updates from the app's render loop.
export async function runBenchmark(benchmark) {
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
}
