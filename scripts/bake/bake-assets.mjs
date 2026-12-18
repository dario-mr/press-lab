// Run with pnpm bake after changing a source GLB or the catalogue appearance.
// Use the same WebGL materials as the app, without shipping an extra renderer.
import { writeFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const server = await createServer({ server: { host: '127.0.0.1', hmr: false } })
await server.listen()
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage()
  await page.goto(new URL('/scripts/bake/bake.html', server.resolvedUrls.local[0]).href)
  await page.exposeFunction('saveAsset', async (name, data) => {
    await writeFile('src/assets/' + name, Buffer.from(data.split(',')[1], 'base64'))
  })
  await page.evaluate(async () => {
    const { bakeThumbnails } = await import('/scripts/bake/bakeThumbnails.js')
    await bakeThumbnails()
  })
} finally {
  await browser.close()
  await server.close()
}
