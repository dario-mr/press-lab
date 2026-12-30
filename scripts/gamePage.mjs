// What `pnpm capture` and `pnpm film` share: the game in a hidden browser, with one object ready to crush.
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

/** Runs in the page before the app, so every run gets the same picture. */
function steady() {
  // Dust and chips scatter at random.
  let seed = 1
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

/** Serves the game until `work` is done. */
export async function withGame(work) {
  const server = await createServer({ logLevel: 'error', server: { port: 0, host: '127.0.0.1' } })
  const browsers = []
  try {
    await server.listen()
    const { port } = server.httpServer.address()
    const { workpieceCatalogue: catalogue, scaledWorkpiece, defaultCatalogueScale } = await server.ssrLoadModule('/src/objects/workpieceDefinitions.ts')
    const { encodeScene } = await server.ssrLoadModule('/src/simulation/sharedScene.ts')
    const { stackParts } = await server.ssrLoadModule('/src/objects/stackParts.ts')
    const ids = catalogue.map(({ id }) => id)

    /** One object at its catalogue size, in the middle of the bed. */
    function setUp(id, head) {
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
        const unknown = wanted.filter(id => !ids.includes(id))
        if (unknown.length) throw new Error(`Unknown objects: ${unknown.join(', ')}`)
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
        await page.goto(`http://127.0.0.1:${port}/#scene=${await encodeScene(setUp(id, head))}`)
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
