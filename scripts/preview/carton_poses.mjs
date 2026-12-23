// Print sheet and crushed poses from the game for scripts/preview/carton.py.
// Run from the repository root: node scripts/preview/carton_poses.mjs
import { init } from '@dimforge/rapier3d-compat'
import { chromium } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'

const folder = '.previews/carton/'
await mkdir(folder, { recursive: true })
const server = await createServer({ logLevel: 'error', server: { port: 5230, hmr: false } })
await server.listen()
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.goto(server.resolvedUrls.local[0])
  const url = await page.evaluate(async () => (await import('/src/rendering/carton.ts')).cartonPrint().image.toDataURL())
  await writeFile(folder + 'print.png', Buffer.from(url.split(',')[1], 'base64'))

  const { PressSimulation } = await server.ssrLoadModule('/src/simulation/PressSimulation.ts')
  await init()
  for (const head of ['flat', 'point']) {
    const simulation = new PressSimulation('empty')
    simulation.setHead(head)
    const draft = simulation.beginCataloguePlacement('carton')
    const pose = simulation.alignDraft(draft, draft.initialPose)
    const box = simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x: 0, z: 0 } })
    const { indices, skin } = box.surface
    const poses = {}
    const keep = name => { poses[name] = Array.from(box.surface.positions.slice(0, skin), v => +v.toFixed(5)) }
    const run = steps => { for (let i = 0; i < steps; i++) simulation.advance(1 / 120) }
    run(200)
    const height = box.height
    simulation.move('lower')
    for (let i = 0; i < 700; i++) {
      run(1)
      if (!poses.half && box.height < height * 0.55) keep('half')
    }
    simulation.move('raise')
    run(500)
    keep('release')
    await writeFile(`${folder}pose-${head}.json`, JSON.stringify({
      rest: Array.from(box.surface.restPositions.slice(0, skin)), faces: Array.from(indices), poses,
    }))
    simulation.dispose()
  }
} finally {
  await browser.close()
  await server.close()
}
