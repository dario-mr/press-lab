// The spring's part number, its wire and its squashed shapes for scripts/preview/spring.py.
// Run from the repository root: node scripts/preview/spring_poses.mjs
import { EventQueue, init } from '@dimforge/rapier3d-compat'
import { chromium } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'

const folder = '.previews/spring/'
await mkdir(folder, { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 2048, height: 160 } })
await page.setContent(`<body style="margin:0;background:#000;color:#fff;font:700 128px/160px 'Arial Narrow',Arial;text-align:center;white-space:pre;letter-spacing:9px">PRESS LAB   PL-55   05/26`)
await page.screenshot({ path: folder + 'mark.png' })
await browser.close()
const server = await createServer({
  logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false },
})
try {
  const { createTrial } = await server.ssrLoadModule('/src/simulation/trial.ts')
  const { stepCompression } = await server.ssrLoadModule('/src/simulation/compression.ts')
  const { springCoil, springTurnPoints } = await server.ssrLoadModule('/src/objects/catalogueGeometry.ts')
  const { scaledWorkpiece, workpieceDefinitions } = await server.ssrLoadModule('/src/objects/workpieceDefinitions.ts')
  const { createWorkpiecePhysics } = await server.ssrLoadModule('/src/objects/workpiecePhysics.ts')
  await init()
  const scale = 0.75 // catalogue size
  const definition = scaledWorkpiece(workpieceDefinitions.spring, scale)
  const wire = 2 * definition.material.particleRadius
  const heads = {}
  for (const head of ['flat', 'point', 'wedge', 'cylinder']) {
    const trial = createTrial('empty')
    const events = new EventQueue(true)
    const { world, controller } = trial
    controller.fitHead(head)
    controller.setSpeed(0.6)
    const { body } = createWorkpiecePhysics(world, definition, definition.defaultPose)
    const poses = {}
    const run = steps => { for (let i = 0; i < steps; i++) stepCompression(trial, events, 1) }
    const height = () => {
      const y = body.particlePositions().filter((_, i) => i % 3 === 1)
      return Math.max(...y) - Math.min(...y) + wire
    }
    const keep = name => {
      poses[name] = { gap: controller.gap, points: Array.from(body.particlePositions(), v => +v.toFixed(5)) }
      console.log(head, name, 'height', height().toFixed(3), 'head at', controller.gap.toFixed(3))
    }
    run(240)
    keep('rest')
    const tall = height()
    controller.move('lower')
    for (let i = 0; i < 420; i++) {
      run(1)
      if (!poses.half && height() < tall * 0.75) keep('half')
    }
    keep('full')
    controller.move('raise')
    run(600)
    keep('release')
    heads[head] = poses
    events.free()
    world.free()
  }
  const curve = springCoil(96).map(coordinate => coordinate * scale)
  await writeFile(folder + 'poses.json', JSON.stringify({
    perTurn: springTurnPoints, wire, turns: (curve.length / 3 - 1) / 96, curve, heads,
  }))
} finally {
  await server.close()
}
