// Moulded mark and simulated shapes for scripts/preview/ball.py.
// Run from the repository root: node scripts/preview/ball_poses.mjs
import { init } from '@dimforge/rapier3d-compat'
import { chromium } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'

const folder = '.previews/ball/'
await mkdir(folder, { recursive: true })
const server = await createServer({
  logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false },
})
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 2048, height: 512 } })
  await page.setContent(`<body style="margin:0;background:#000;color:#fff;font:700 218px/1 Arial;text-align:center">
    <div style="letter-spacing:22px;padding:34px 0 22px 22px">SOLID RUBBER</div>
    <div style="font-size:124px;letter-spacing:16px">100 MM &nbsp;60 SHORE A</div>`)
  await page.screenshot({ path: folder + 'mark.png' })

  const { PressSimulation } = await server.ssrLoadModule('/src/simulation/PressSimulation.ts')
  const { encodeScene } = await server.ssrLoadModule('/src/simulation/sharedScene.ts')
  await init()
  const links = {}
  for (const head of ['flat', 'point', 'wedge', 'cylinder']) {
    const simulation = new PressSimulation('empty')
    simulation.setHead(head)
    const draft = simulation.beginCataloguePlacement('ball')
    const pose = simulation.alignDraft(draft, draft.initialPose)
    const ball = simulation.applyPlacement(draft, { ...pose, position: { ...pose.position, x: 0, z: 0 } })
    const poses = {}
    const gaps = {}
    const keep = name => {
      poses[name] = Array.from(ball.surface.positions, v => +v.toFixed(5))
      gaps[name] = simulation.snapshot().gap
    }
    const run = steps => { for (let i = 0; i < steps; i++) simulation.advance(1 / 120) }
    run(200)
    links[head] = await encodeScene(simulation.shareScene())
    keep('rest')
    const height = ball.height
    simulation.move('lower')
    for (let i = 0; i < 700; i++) {
      run(1)
      if (!poses.half && ball.height < height * 0.72) keep('half')
    }
    keep('full')
    simulation.move('raise')
    run(25)
    keep('recover')
    run(475)
    keep('release')
    await writeFile(`${folder}pose-${head}.json`, JSON.stringify({
      rest: Array.from(ball.surface.restPositions), poses, gaps,
    }))
    simulation.dispose()
  }
  await writeFile(folder + 'links.json', JSON.stringify(links))
} finally {
  await browser.close()
  await server.close()
}
