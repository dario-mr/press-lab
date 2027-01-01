// Films a crush in the game with its sound, one video for each press head. The physics advances frame by frame
// instead of by the clock, so a slow computer can't make the video stutter.
//   pnpm film keyboard               into .previews/keyboard/film
//   pnpm film keyboard --slow        at half speed
import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import { withGame } from './gamePage.mjs'

const heads = ['flat', 'cylinder', 'wedge', 'point']
const { values: { slow }, positionals: [id, ...others] } = parseArgs({ allowPositionals: true, options: { slow: { type: 'boolean' } } })
if (!id || others.length) throw new Error('Name one object, such as: pnpm film keyboard')
try {
  execFileSync('ffmpeg', ['-version'])
} catch {
  throw new Error('Filming needs ffmpeg: brew install ffmpeg')
}

/** Runs in the page before the app. Drives the press, and keeps every frame with the sounds that belong to it. */
function takeOver({ flat, slow, width, height }) {
  const film = window.capture = { tick: 0, held: 0, rest: 0, waiting: 0, log: [] }
  const canvas = new OffscreenCanvas(width, height)
  const pen = canvas.getContext('2d')
  let saving = Promise.resolve()
  Promise.all([
    import('/src/simulation/PressSimulation.ts'), import('/src/simulation/placement.ts'),
    import('/src/scene/SandboxInteraction.ts'), import('/src/audio/SoundEngine.ts'),
  ]).then(([{ PressSimulation }, { occupiedBounds }, { SandboxInteraction }, { soundEngine }]) => {
    const { advance } = PressSimulation.prototype
    const { get: moving } = Object.getOwnPropertyDescriptor(PressSimulation.prototype, 'running')
    // The app stops drawing when everything is at rest. The film goes on for a moment.
    Object.defineProperty(PressSimulation.prototype, 'running', { get() { return film.rolling || moving.call(this) } })
    const fixedStep = 1 / 120

    PressSimulation.prototype.advance = function (delta) {
      // While loading, the game also rehearses a lamp in a simulation of its own.
      film.simulation ??= this
      if (this !== film.simulation) return advance.call(this, delta)
      if (!film.rolling || window.unshaped > 0 || film.waiting > 6) return 0
      const { press } = this
      if (film.top === undefined) {
        film.top = Math.max(...[...this.workpieces.values()].map(piece => occupiedBounds(piece).max.y))
        // Most of the way down is empty air.
        while (press.gap > film.top + 0.6) advance.call(this, fixedStep)
        film.lowest = press.gap
        this.drainSoundEvents()
        // The bed reflects the view of the frame before, so place the camera first.
        return 0
      }
      const ticks = slow ? 1 : 2
      for (let i = 0; i < ticks; i++) {
        if (moving.call(this)) advance.call(this, fixedStep)
        film.tick++
        if (film.released !== undefined) continue
        // It can go on trembling against something tough.
        if (press.gap < film.lowest - 0.002) {
          film.lowest = press.gap
          film.held = 0
        } else film.held++
        if (film.held > 90) {
          this.resetPress()
          film.released = film.tick
        }
      }
      const since = film.tick - film.released
      if (!moving.call(this)) film.rest++
      film.done = (film.rest > 45 && since > 220) || since > 900
      if (film.done) film.rolling = false
      film.fresh = true
      return ticks * fixedStep
    }

    soundEngine.update = (machine, events, listener) => {
      if (film.fresh) film.log.push({ machine: { ...machine, timeScale: slow ? 0.5 : 1 }, events, listener: listener.clone() })
    }

    const { updateCamera } = SandboxInteraction.prototype
    SandboxInteraction.prototype.updateCamera = function () {
      updateCamera.call(this)
      const orbit = this.orbit.current
      if (!orbit || film.top === undefined) return
      const middle = Math.max(0.13, film.top * 0.45)
      const above = { eye: [0.55, 0.85, 2.3], target: [0, middle, 0] }
      // The plate is as wide as the bed and hides the crush from above. Look in under its edge, and rise once it lifts.
      const under = { eye: [0.3, 0.07, 2.3], target: [0, middle, 0] }
      const lifted = Math.min(1, Math.max(0, (film.tick - (film.released ?? Infinity) - 12) / 180))
      const rise = flat ? lifted * lifted * (3 - 2 * lifted) : 1
      const between = key => under[key].map((value, i) => value + (above[key][i] - value) * rise)
      this.camera.position.set(...between('eye'))
      orbit.target.set(...between('target'))
      if (!film.fresh) return
      film.fresh = false
      // The app draws before this runs, and the canvas is only cleared later.
      queueMicrotask(() => {
        pen.drawImage(document.querySelector('.viewport canvas'), 0, 0, width, height)
        const picture = canvas.convertToBlob({ type: 'image/jpeg', quality: 0.93 })
        film.waiting++
        saving = saving.then(async () => {
          await window.saveFrame(new Uint8Array(await (await picture).arrayBuffer()).toBase64())
          film.waiting--
        })
      })
    }
    film.ready = true
  })
}

/** Runs in the page after the crush. Plays the log to the game's own sound engine, faster than real time. */
async function soundtrack() {
  const { log } = window.capture
  const { SoundEngine } = await import('/src/audio/SoundEngine.ts')
  const rate = 48000
  const context = new OfflineAudioContext(2, Math.ceil(log.length / 60 * rate), rate)
  const resume = context.resume.bind(context)
  // The engine skips a context that isn't running, and this one is paused at every frame.
  Object.defineProperty(context, 'state', { value: 'running' })
  const engine = new SoundEngine()
  engine.scheduleSuspend = () => {}
  let loading
  const { load } = engine
  engine.load = context => loading = load.call(engine, context)
  engine.build(context)
  await loading
  log.forEach(({ machine, events, listener }, i) => context.suspend(i / 60).then(() => {
    engine.update(machine, events, listener)
    resume()
  }))
  const sound = await context.startRendering()
  const [left, right] = [sound.getChannelData(0), sound.getChannelData(1)]
  const samples = Float32Array.from({ length: left.length * 2 }, (_, i) => (i % 2 ? right : left)[i >> 1])
  return new Uint8Array(samples.buffer).toBase64()
}

async function shoot(game, head, output) {
  const flat = head === 'flat'
  // Tall enough to review on a phone. The flat plate leaves nothing to see above it.
  const size = { width: 1080, height: flat ? 1080 : 1350 }
  const folder = mkdtempSync(join(tmpdir(), 'press-film-'))
  try {
    const page = await (await game.launch()).newPage({ viewport: size, deviceScaleFactor: 1.5 })
    page.setDefaultTimeout(180_000)
    let frames = 0
    await page.exposeFunction('saveFrame', data => writeFileSync(join(folder, `${frames++}.jpg`), data, 'base64'))
    await game.open(page, { id, head }, takeOver, { flat, slow, ...size })
    await page.addStyleTag({ content: '.viewport { position: fixed !important; inset: 0; width: 100vw !important; height: 100vh !important; max-width: none !important; max-height: none !important; margin: 0 !important; border-radius: 0 !important }' })
    // The canvas takes its new size.
    await page.waitForTimeout(1500)
    await page.keyboard.down('s')
    await page.evaluate(() => { window.capture.rolling = true })
    await page.waitForFunction(() => window.capture.done && !window.capture.waiting)
    const expected = await page.evaluate(() => window.capture.log.length)
    if (frames !== expected) throw new Error(`${head}: kept ${frames} of ${expected} frames`)
    const sound = join(folder, 'sound.f32')
    writeFileSync(sound, await page.evaluate(soundtrack), 'base64')
    const video = join(output, `${id}-${head}${slow ? '-slow' : ''}.mp4`)
    await promisify(execFile)('ffmpeg', ['-loglevel', 'error', '-y',
      '-framerate', '60', '-i', join(folder, '%d.jpg'), '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', sound,
      '-vf', 'scale=out_range=tv,format=yuv420p', '-c:v', 'libx264', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', video])
    console.log(`${video} (${(frames / 60).toFixed(1)} s)`)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

await withGame(async game => {
  game.check([id])
  const output = resolve('.previews', id, 'film')
  mkdirSync(output, { recursive: true })
  await Promise.all(heads.map(head => shoot(game, head, output)))
})
