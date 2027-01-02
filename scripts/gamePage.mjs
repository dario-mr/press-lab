// What `pnpm capture`, `pnpm film` and `pnpm benchmark:render` share: the game in a hidden browser, ready to crush.
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

export const stages = { rest: 'At rest', contact: 'First contact', failure: 'First failure', squeezed: 'Furthest down', released: 'Just released', settled: 'Settled' }

/** Runs in the page before the app, so every run gets the same picture. */
function steady() {
  // Dust and chips scatter at random.
  let seed = 1
  window.reseed = value => { seed = value }
  Math.random = () => {
    seed = seed + 0x6d2b79f5 | 0
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
  // Broken pieces get their shapes from a worker.
  window.unshaped = 0
  const post = Worker.prototype.postMessage
  const listening = new WeakSet()
  Worker.prototype.postMessage = function (message, ...rest) {
    if (!listening.has(this)) this.addEventListener('message', () => window.unshaped--)
    listening.add(this)
    window.unshaped += message.requests?.length ?? 0
    post.call(this, message, ...rest)
  }
}

/** Runs in the page before the app. Takes over the clock, and holds the scene still at each moment. */
function holdStill(view) {
  const capture = window.capture = { going: false, tick: 0, since: 0, still: 0 }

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
  Promise.all([import('/src/scene/pressView.ts'), import('/src/simulation/PressSimulation.ts')]).then(([home, { PressSimulation }]) => {
    // The app reads its home view later.
    if (view) {
      Object.assign(home.homePosition, view.eye)
      Object.assign(home.homeTarget, view.target)
    }
    // Idle wax drift uses wall time. During a capture only the fixed ticks should move it.
    PressSimulation.prototype.flow = () => false
    const { advance } = PressSimulation.prototype
    const fixedStep = 1 / 120
    PressSimulation.prototype.advance = function (delta) {
      // While loading, the game also rehearses a lamp in a simulation of its own.
      capture.simulation ??= this
      if (this !== capture.simulation) return advance.call(this, delta)
      let ticks = 0
      for (; ticks < 2 && capture.going; ticks++) {
        const { gap } = this.press
        // Rendering draws random numbers too, and must not change how things break.
        window.reseed(capture.tick)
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

/** Crushes an object or preset. Calls `visit` with the scene held still at each stage, except stages that never came. */
export async function crush(game, page, id, visit, view) {
  await game.open(page, { id }, holdStill, view)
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
    await page.waitForFunction(() => window.unshaped <= 0)
    // The last frame reaches the screen.
    await page.waitForTimeout(150)
    const { missed, tick } = await page.evaluate(() => ({ missed: window.capture.missed, tick: window.capture.tick }))
    if (!missed) await visit(stage, tick)
  }
}

/** Serves the game until `work` is done. */
export async function withGame(work, config) {
  const server = await createServer({ logLevel: 'error', server: { port: 0, host: '127.0.0.1' }, ...config })
  const browsers = []
  try {
    await server.listen()
    const { port } = server.httpServer.address()
    const { workpieceCatalogue: catalogue, scaledWorkpiece, defaultCatalogueScale } = await server.ssrLoadModule('/src/objects/workpieceDefinitions.ts')
    const { encodeScene } = await server.ssrLoadModule('/src/simulation/sharedScene.ts')
    const { scenePresets: presets } = await server.ssrLoadModule('/src/presets/catalogue.ts')
    const { stackParts } = await server.ssrLoadModule('/src/objects/stackParts.ts')
    const ids = catalogue.map(({ id }) => id)

    /** A preset, or one object at its catalogue size in the middle of the bed. */
    function setUp(id, head) {
      const preset = presets.find(preset => preset.id === id)
      if (preset) return preset.scene
      const base = catalogue.find(object => object.id === id)
      const scale = base.catalogueScale ?? defaultCatalogueScale
      const definition = scaledWorkpiece(base, scale)
      const pieces = definition.stackCount
        ? stackParts(definition, { ...definition.defaultPose, position: { x: 0, y: definition.dimensions.height / 2, z: 0 } }).map(({ definition: { id }, pose }) => ({ id, scale, pose }))
        : [{ id, scale, pose: definition.defaultPose }]
      return { head, fixture: 'none', speed: 0.6, force: 2500, pieces }
    }

    return await work({
      check(wanted) {
        const unknown = wanted.filter(id => !ids.includes(id) && !presets.some(preset => preset.id === id))
        if (unknown.length) throw new Error(`Unknown objects or presets: ${unknown.join(', ')}`)
      },
      ids,
      // A browser gives all its frames to the page in front, so pages that run together need one each.
      async launch() {
        const browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : ['--enable-unsafe-swiftshader'] })
        browsers.push(browser)
        return browser
      },
      /** `takeOver` runs in the page before the app. It sets `window.capture`, with `ready` and `simulation` once it has them. */
      async open(page, { id, head = 'flat' }, takeOver, options) {
        await page.addInitScript(steady)
        await page.addInitScript(takeOver, options)
        await page.goto(`http://127.0.0.1:${port}/sandbox#scene=${await encodeScene(setUp(id, head))}`)
        await page.waitForFunction(() => {
          const tiles = [...document.querySelectorAll('.catalogue-item')]
          return window.capture.ready && window.capture.simulation?.workpieces.size && tiles.length && tiles.every(tile => !tile.disabled)
        })
        await page.addStyleTag({ content: 'body * { visibility: hidden !important } .viewport canvas { visibility: visible !important }' })
      },
    })
  } finally {
    await Promise.all(browsers.map(browser => browser.close()))
    await server.close()
  }
}
