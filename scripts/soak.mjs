// Repeats crush, replay, undo, redo and clear, and fails if memory or frame times keep growing. Takes about 100 seconds.
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { chromium } from '@playwright/test'
import { PerspectiveCamera, Vector3 } from 'three'
import { createServer } from 'vite'

const MB = 1024 * 1024
const rounds = 4
// Each page crushes these pairs in turn, so its rounds can be compared with each other.
const pages = [
  [['Brick', 'Glass'], ['Can', 'Mug'], ['Laptop', 'Egg']],
  [['Ice cube', 'Apple'], ['Bottle', 'Bulb'], ['Crate', 'Tile']],
  [['Magnets', 'Chips'], ['Geode', 'Ball'], ['Box', 'Spring'], ['Soap', 'Can']],
  [['Melon', 'Shiba'], ['Nesting dolls', 'Disco ball'], ['Block', 'Piggy bank']],
]

const failures = []
/** Compares the last sample with an earlier one, taken once undo history and every cache were full. */
function steady(what, samples, from, allowances) {
  for (const [key, allowance] of Object.entries(allowances)) {
    const [first, last] = [samples.at(from)[key], samples.at(-1)[key]]
    if (!(last <= first + allowance)) failures.push(`${what}: ${key} grew from ${first} to ${last}`)
  }
}

async function soakPhysics(server) {
  // Rapier keeps its memory to itself.
  let memory
  const instantiate = WebAssembly.instantiate
  WebAssembly.instantiate = async (...args) => {
    const result = await instantiate(...args)
    memory = (result.instance ?? result).exports.memory
    return result
  }
  const { init } = await import('@dimforge/rapier3d-compat')
  await init()
  WebAssembly.instantiate = instantiate
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc')

  const { PressSimulation } = await server.ssrLoadModule('/src/simulation/PressSimulation.ts')
  const simulation = new PressSimulation('empty')
  simulation.setMaxForce(10_000)
  const run = async (limit, done) => {
    for (let frame = 0; frame < limit && !done(); frame++) {
      simulation.advance(1 / 60)
      // Leaves the pages driven from this process some time.
      if (frame % 20 === 0) await new Promise(setImmediate)
    }
  }
  const stopped = () => simulation.canSpawn
  const scenes = [['brick', 'tile'], ['glass', 'mug'], ['ice', 'apple', 'soap'], ['can', 'egg'], ['geode', 'chips']]
  const samples = []
  for (let cycle = 1; cycle <= 40; cycle++) {
    for (const id of scenes[cycle % scenes.length]) if (!simulation.spawn(id)) throw new Error(`Could not place the ${id}`)
    simulation.move('lower')
    await run(300, stopped)
    simulation.move('stop')
    await run(300, stopped)
    simulation.startReplay()
    if (!simulation.replaying) throw new Error('Nothing to replay')
    await run(120, () => !simulation.replaying)
    simulation.stopReplay()
    simulation.resetPress()
    await run(300, stopped)
    simulation.clear()
    for (const direction of ['undo', 'undo', 'redo', 'undo', 'redo', 'redo']) {
      await run(300, stopped)
      const { sceneRevision } = simulation
      simulation.travelHistory(direction)
      if (simulation.sceneRevision === sceneRevision) throw new Error(`Could not ${direction}`)
    }
    await run(300, stopped)
    if (cycle % 5) continue
    collect()
    const { past, future } = simulation.history
    const { heapUsed, arrayBuffers } = process.memoryUsage()
    samples.push({
      cycle, 'WebAssembly (MB)': +(memory.buffer.byteLength / MB).toFixed(1),
      'saved scenes': past.length + future.length,
      'saved scenes (MB)': +([...past, ...future].reduce((sum, { scene }) => sum + scene.bytes.byteLength, 0) / MB).toFixed(1),
      'heap (MB)': +(heapUsed / MB).toFixed(1), 'buffers (MB)': +(arrayBuffers / MB).toFixed(1),
    })
  }
  simulation.dispose()
  return samples
}

/** Runs in the page before anything else, and counts what the app creates and gives back. */
function instrument() {
  const counts = window.soak = { frames: [], textures: 0, buffers: 0, arrays: 0, programs: 0, targets: 0, pieces: 0 }
  const gl = WebGL2RenderingContext.prototype
  for (const [type, key] of Object.entries({
    Texture: 'textures', Buffer: 'buffers', VertexArray: 'arrays', Program: 'programs', Framebuffer: 'targets',
  })) {
    const [create, remove] = [gl[`create${type}`], gl[`delete${type}`]]
    gl[`create${type}`] = function () { counts[key]++; return create.call(this) }
    gl[`delete${type}`] = function (object) { if (object) counts[key]--; remove.call(this, object) }
  }
  const post = Worker.prototype.postMessage
  const listening = new WeakSet()
  Worker.prototype.postMessage = function (message, ...rest) {
    if (!listening.has(this)) this.addEventListener('message', () => counts.pieces--)
    listening.add(this)
    counts.pieces += message.requests?.length ?? 0
    post.call(this, message, ...rest)
  }
  const next = window.requestAnimationFrame
  window.requestAnimationFrame = callback => next.call(window, time => {
    const start = performance.now()
    callback(time)
    counts.frames.push(performance.now() - start)
  })
}

async function soakPage(url, scenes, { framePress, homePosition, homeTarget }) {
  const browser = await chromium.launch({
    args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : ['--enable-unsafe-swiftshader'],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 840 } })
    page.setDefaultTimeout(20_000)
    page.on('pageerror', error => failures.push(`${scenes[0]}: ${error.message}`))
    page.on('console', message => {
      // React Three Fiber still uses a clock that three has deprecated.
      if (['error', 'warning'].includes(message.type()) && !message.text().includes('THREE.Clock')) failures.push(`${scenes[0]}: ${message.text()}`)
    })
    await page.addInitScript(instrument)
    const devtools = await page.context().newCDPSession(page)
    await page.goto(url)
    await page.getByRole('button', { name: 'Sandbox', exact: true }).click()
    // Everything is loaded and warmed up before the first round.
    await page.waitForFunction(() => {
      const tiles = [...document.querySelectorAll('.catalogue-item')]
      return tiles.length && tiles.every(tile => !tile.disabled)
    })
    const box = await page.locator('.viewport canvas').boundingBox()
    const camera = new PerspectiveCamera()
    framePress(camera, box.width, box.height)
    camera.position.fromArray(homePosition)
    camera.lookAt(...homeTarget)
    camera.updateMatrixWorld()
    const button = name => page.getByRole('button', { name, exact: true })
    const click = name => button(name).click()
    // A springy object keeps the ram moving for a moment, and a click in that time is ignored.
    async function clickUntil(name, done) {
      for (let i = 0; i < 20 && !await done(); i++) {
        await click(name)
        await page.waitForTimeout(200)
      }
    }
    async function drop(name, x) {
      const tile = button(name)
      await tile.scrollIntoViewIfNeeded()
      await tile.hover()
      await page.mouse.down()
      const point = new Vector3(x, 0, 0.3).project(camera)
      await page.mouse.move(box.x + (point.x + 1) * box.width / 2, box.y + (1 - point.y) * box.height / 2, { steps: 4 })
      await page.waitForSelector('.viewport canvas[data-placement="valid"]', { timeout: 5000 })
        .catch(() => { throw new Error(`Could not place the ${name}`) })
      await page.mouse.up()
      await page.waitForSelector('.viewport canvas:not([data-placement])')
    }

    for (const name of ['Ram speed', 'Force']) {
      const slider = page.getByRole('slider', { name })
      await slider.press('End')
      await slider.blur()
    }
    const samples = []
    for (let round = 1; round <= rounds; round++) {
      await page.evaluate(() => { window.soak.crushing = [] })
      for (const [left, right] of scenes) {
        await drop(left, -0.32)
        await drop(right, 0.58)
        await page.evaluate(() => { window.soak.frames = [] })
        await page.keyboard.down('ArrowDown')
        await page.waitForTimeout(2600)
        await page.keyboard.up('ArrowDown')
        await page.evaluate(() => { window.soak.crushing.push(...window.soak.frames) })
        await clickUntil('Replay last crush', () => button('Exit replay').isVisible())
        await click('Exit replay')
        await click('Reset press')
        await page.waitForFunction(element => element.disabled, await button('Reset press').elementHandle())
        await click('Remove all')
        for (const direction of ['Undo', 'Redo', 'Undo', 'Redo']) await click(direction)
      }
      // Reallocate the mirror and shadow maps with debris on the bench, then
      // return to the same quality for comparable resource counts each round.
      await click('Undo')
      await click('Settings')
      for (const level of ['0', '1', '2']) {
        await page.getByRole('slider', { name: 'Quality' }).fill(level)
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      }
      await page.keyboard.press('Escape')
      await click('Redo')
      await page.waitForFunction(() => window.soak.pieces === 0, undefined, { timeout: 10_000 })
        .catch(() => failures.push(`${scenes[0]}: a worker left pieces unanswered`))
      // Long enough for the particles to fade and the frames to stop.
      await page.waitForTimeout(2000)
      await devtools.send('HeapProfiler.collectGarbage')
      const { usedSize, backingStorageSize } = await devtools.send('Runtime.getHeapUsage')
      const { crushing, frames, ...counts } = await page.evaluate(() => window.soak)
      const sorted = crushing.sort((a, b) => a - b)
      samples.push({
        round, 'heap (MB)': +(usedSize / MB).toFixed(1), 'buffers (MB)': +(backingStorageSize / MB).toFixed(1), ...counts,
        'frame p50 (ms)': +sorted[Math.floor(sorted.length / 2)].toFixed(1), 'frame p95 (ms)': +sorted[Math.floor(sorted.length * 0.95)].toFixed(1),
      })
    }
    return samples
  } finally {
    await browser.close()
  }
}

const server = await createServer({ server: { host: '127.0.0.1', port: 4175, strictPort: true, hmr: false, watch: null }, logLevel: 'error' })
try {
  await server.listen()
  const view = await server.ssrLoadModule('/src/scene/pressView.ts')
  const [physics, ...browsers] = await Promise.all([
    soakPhysics(server), ...pages.map(scenes => soakPage(server.resolvedUrls.local[0], scenes, view)),
  ])
  console.table(physics)
  steady('physics', physics, 2, { 'WebAssembly (MB)': 1, 'saved scenes': 0, 'saved scenes (MB)': 2, 'heap (MB)': 4, 'buffers (MB)': 3 })
  for (const [i, samples] of browsers.entries()) {
    console.log(pages[i].flat().join(', '))
    console.table(samples)
    steady(pages[i][0], samples, 1, { textures: 0, buffers: 0, arrays: 0, programs: 0, targets: 0, 'heap (MB)': 4, 'frame p95 (ms)': 6 })
    steady(pages[i][0], samples, 2, { 'buffers (MB)': 4 })
  }
  for (const failure of failures) console.error(failure)
  if (failures.length) process.exitCode = 1
} finally {
  await server.close()
}
