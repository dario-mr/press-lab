import type { Vector } from '@dimforge/rapier3d-compat'
import type { Matrix4, Vector2 } from 'three'
import { shotsFor } from './soundPalette'
import type { Volume } from './volume'
import type { MachineSound, SoundEvent } from '../simulation/soundEvents'

const maxVoices = 14
const kindCooldown = 0.03 // seconds between voices of the same kind and material

/** Caps simultaneous voices and repeats of one sound; pure so it can be tested without Web Audio. */
export class VoiceLimiter {
  private ends: number[] = []
  private last = new Map<string, number>()

  admit(key: string, now: number, duration: number, cooldown = kindCooldown) {
    this.ends = this.ends.filter((end) => end > now)
    if (this.ends.length >= maxVoices || now - (this.last.get(key) ?? -Infinity) < cooldown) return false
    this.ends.push(now + duration)
    this.last.set(key, now)
    return true
  }
}

const sampleUrls = import.meta.glob<string>('../assets/audio/*.mp3', { eager: true, query: '?url', import: 'default' })

// Trim dead air once at decode time so even a short tap includes the attack.
function attackOffset(buffer: AudioBuffer) {
  let first = buffer.length
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const index = buffer.getChannelData(channel).findIndex(value => Math.abs(value) > 0.03)
    if (index >= 0) first = Math.min(first, index)
  }
  return first === buffer.length ? 0 : Math.max(0, first / buffer.sampleRate - 0.008)
}

const cylinder = { x: 0, y: 2.47, z: 0 }

// Full level within a few metres; the home view, about 9 m away, hears a little over half.
const spatial = (context: AudioContext, { x, y, z }: Vector) => new PannerNode(context, {
  panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 4, rolloffFactor: 0.6, positionX: x, positionY: y, positionZ: z,
})

interface Band { filter: BiquadFilterNode; gain: GainNode }

export class SoundEngine {
  private context?: AudioContext
  private output?: GainNode
  private master?: GainNode
  private loudness = 1
  private machine?: PannerNode
  private hydraulics?: { rumble: Band; whine: Band; hiss: Band }
  private readonly samples = new Map<string, { buffer: AudioBuffer; offset: number }[]>()
  private motor?: { source: AudioBufferSourceNode; gain: GainNode }
  private readonly limiter = new VoiceLimiter()

  private idleTimer?: number

  // The looping pump still consumes audio render time even at zero gain.
  private scheduleSuspend() {
    window.clearTimeout(this.idleTimer)
    this.idleTimer = window.setTimeout(() => this.suspend(), 2500)
  }

  /** Starting the audio system can take a fifth of a second. Autoplay may start it running immediately. */
  prepare() {
    if (typeof AudioContext === 'undefined') return
    if (!this.context) this.build(new AudioContext())
    this.scheduleSuspend()
  }

  /** Browsers only allow audio after a user gesture, so call this from one. */
  unlock() {
    this.prepare()
    if (this.context?.state === 'suspended' && !document.hidden) void this.context.resume()
  }

  setVolume({ level, muted }: Volume) {
    // Squared, because hearing is closer to logarithmic: half way then sounds about half as loud.
    this.loudness = muted ? 0 : level * level
    // A sudden step would click.
    if (this.context) this.master?.gain.setTargetAtTime(this.loudness, this.context.currentTime, 0.02)
  }

  suspend() {
    window.clearTimeout(this.idleTimer)
    if (this.context?.state === 'running') void this.context.suspend()
  }

  /** Keep the recording's lead-in so the scrape starts as the bristles touch down. */
  broom(direction?: Vector2) {
    this.unlock()
    const [clip] = this.samples.get('broom') ?? []
    if (!this.context || !clip) return
    const now = this.context.currentTime
    const { x, y: z } = direction ?? { x: 0, y: 0 }
    const space = spatial(this.context, { x: -x - z, y: 0, z: x - z })
    space.positionX.linearRampToValueAtTime(x - z, now + 0.62)
    space.positionZ.linearRampToValueAtTime(x + z, now + 0.62)
    const source = new AudioBufferSourceNode(this.context, { buffer: clip.buffer })
    source.connect(new GainNode(this.context, { gain: 0.68 })).connect(space).connect(this.output!)
    source.onended = () => space.disconnect()
    source.start(now)
  }

  /** A vacuum truck spins up, pulls, and dies away as the hose lifts out, all within `seconds`. */
  vacuum(seconds: number, position: Vector) {
    this.unlock()
    const [clip] = this.samples.get('vacuum') ?? []
    if (!this.context || !clip) return
    const now = this.context.currentTime
    const end = now + seconds
    const space = spatial(this.context, position)
    const gain = new GainNode(this.context, { gain: 0 })
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(0.18, now + 0.3)
    gain.gain.setValueAtTime(0.18, end - 0.45)
    gain.gain.linearRampToValueAtTime(0, end)
    const source = new AudioBufferSourceNode(this.context, { buffer: clip.buffer, playbackRate: 0.6 })
    source.playbackRate.setValueAtTime(0.6, now)
    source.playbackRate.linearRampToValueAtTime(1, now + 0.4)
    source.playbackRate.setValueAtTime(1, end - 0.45)
    source.playbackRate.linearRampToValueAtTime(0.5, end)
    source.connect(gain).connect(space).connect(this.output!)
    source.onended = () => space.disconnect()
    source.start(now, clip.offset)
    source.stop(end)
  }

  private build(context: AudioContext) {
    this.context = context
    const compressor = context.createDynamicsCompressor()
    // After the compressor, so turning it down doesn't change the mix.
    this.master = new GainNode(context, { gain: this.loudness })
    compressor.connect(this.master).connect(context.destination)
    this.output = context.createGain()
    // Distance attenuation brings the home view back to its former level.
    this.output.gain.value = 1.05
    this.output.connect(compressor)
    this.machine = spatial(context, cylinder)
    this.machine.connect(this.output)
    this.startHydraulics(context)
    void this.load(context)
  }

  private async load(context: AudioContext) {
    await Promise.all(Object.entries(sampleUrls).map(async ([path, url]) => {
      try {
        const buffer = await context.decodeAudioData(await (await fetch(url)).arrayBuffer())
        const group = path.split('/').pop()!.replace(/(-\d+)?\.mp3$/, '')
        if (group === 'motor-loop') {
          this.startMotor(context, buffer)
          return
        }
        this.samples.set(group, [...this.samples.get(group) ?? [], { buffer, offset: attackOffset(buffer) }])
      } catch { /* A missing clip only silences that sound. */ }
    }))
  }

  private startMotor(context: AudioContext, buffer: AudioBuffer) {
    const gain = context.createGain()
    gain.gain.value = 0
    gain.connect(this.machine!)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.loop = true
    // MP3 encoder padding sits at both ends; looping inside it keeps the loop gapless.
    source.loopStart = 0.05
    source.loopEnd = buffer.duration - 0.05
    source.connect(gain)
    source.start()
    this.motor = { source, gain }
  }

  // Under load the cylinder labours, the pump whines higher and the relief valve hisses.
  private startHydraulics(context: AudioContext) {
    // A second of noise loops without an audible seam.
    const noise = context.createBuffer(1, context.sampleRate, context.sampleRate)
    const samples = noise.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
    const source = new AudioBufferSourceNode(context, { buffer: noise, loop: true })
    const band = (type: BiquadFilterType, frequency: number, Q: number): Band => {
      const filter = new BiquadFilterNode(context, { type, frequency, Q })
      const gain = new GainNode(context, { gain: 0 })
      source.connect(filter).connect(gain).connect(this.machine!)
      return { filter, gain }
    }
    this.hydraulics = { rumble: band('lowpass', 120, 0.7), whine: band('bandpass', 560, 24), hiss: band('bandpass', 3200, 0.9) }
    source.start()
  }

  /** Call once per rendered frame with the simulation's current output and the camera's world matrix. */
  update(machine: MachineSound, events: readonly SoundEvent[], listener: Matrix4) {
    const { context, motor, hydraulics } = this
    if (!context || document.hidden) return
    if (machine.motor || machine.strain || events.length) {
      this.scheduleSuspend()
      if (context.state === 'suspended') void context.resume()
    } else if (context.state !== 'running') return
    const now = context.currentTime
    const e = listener.elements
    // The AudioParam form is missing in Firefox. A camera looks down its local -Z with +Y up.
    context.listener.setPosition(e[12], e[13], e[14])
    context.listener.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6])
    if (hydraulics) {
      // Measured against the labouring pump loop: rumble about level with it, whine and hiss below.
      const { strain } = machine
      hydraulics.rumble.gain.gain.setTargetAtTime(strain * 0.2, now, 0.12)
      hydraulics.whine.filter.frequency.setTargetAtTime(560 + strain * 340, now, 0.25)
      hydraulics.whine.gain.gain.setTargetAtTime(strain * strain * 0.13, now, 0.2)
      // The relief valve only opens close to the limit.
      hydraulics.hiss.gain.gain.setTargetAtTime(strain ** 3 * 0.02, now, 0.3)
    }
    if (motor) {
      motor.gain.gain.setTargetAtTime(machine.motor * 0.08 + machine.strain * 0.065, now, 0.08)
      // The pump labours under load.
      motor.source.playbackRate.setTargetAtTime(1 - machine.strain * 0.25, now, 0.15)
    }
    for (const event of events) this.play(event)
  }

  private play(event: SoundEvent) {
    const context = this.context!
    const key = `${event.kind}:${event.material}`
    const now = context.currentTime
    for (const [layer, shot] of shotsFor(event).entries()) {
      const clips = this.samples.get(shot.group)
      if (!clips?.length) continue
      const { buffer, offset } = clips[Math.floor(Math.random() * clips.length)]
      const [low, high] = shot.rate ?? [0.95, 1.05]
      const rate = low + Math.random() * (high - low)
      const delay = shot.delay ?? 0
      const duration = Math.min(shot.duration ?? Infinity, (buffer.duration - offset) / rate)
      if (!this.limiter.admit(`${key}:${layer}:${shot.group}`, now, delay + duration, shot.cooldown)) continue

      const source = context.createBufferSource()
      source.buffer = buffer
      source.playbackRate.value = rate
      const gain = context.createGain()
      // Perceived loudness grows roughly with the square of the physical intensity.
      gain.gain.value = shot.gain * (0.12 + 0.88 * event.intensity * event.intensity)
      const space = spatial(context, event.position)
      const muffled = shot.lowpass ? source.connect(new BiquadFilterNode(context, { type: 'lowpass', frequency: shot.lowpass })) : source
      muffled.connect(gain).connect(space).connect(this.output!)
      source.onended = () => space.disconnect()
      const start = now + delay
      source.start(start, offset)
      if (shot.duration) {
        gain.gain.setValueAtTime(gain.gain.value, start + duration * 0.65)
        gain.gain.linearRampToValueAtTime(0, start + duration)
        source.stop(start + duration)
      }
    }
  }
}

export const soundEngine = new SoundEngine()
