import { shotsFor } from './soundPalette'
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

export class SoundEngine {
  private context?: AudioContext
  private output?: GainNode
  private readonly samples = new Map<string, { buffer: AudioBuffer; offset: number }[]>()
  private motor?: { source: AudioBufferSourceNode; gain: GainNode }
  private readonly limiter = new VoiceLimiter()

  private idleTimer?: number

  // The looping pump still consumes audio render time even at zero gain.
  private scheduleSuspend() {
    window.clearTimeout(this.idleTimer)
    this.idleTimer = window.setTimeout(() => this.suspend(), 2500)
  }

  /** Browsers only allow audio after a user gesture, so call this from one. */
  unlock() {
    if (typeof AudioContext === 'undefined') return
    if (!this.context) this.build(new AudioContext())
    this.scheduleSuspend()
    if (this.context?.state === 'suspended' && !document.hidden) void this.context.resume()
  }

  suspend() {
    window.clearTimeout(this.idleTimer)
    if (this.context?.state === 'running') void this.context.suspend()
  }

  private build(context: AudioContext) {
    this.context = context
    const compressor = context.createDynamicsCompressor()
    compressor.connect(context.destination)
    this.output = context.createGain()
    this.output.gain.value = 0.6
    this.output.connect(compressor)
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
    gain.connect(this.output!)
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

  /** Call once per rendered frame with the simulation's current output. */
  update(machine: MachineSound, events: readonly SoundEvent[]) {
    const { context, motor } = this
    if (!context || document.hidden) return
    if (machine.motor || machine.strain || events.length) {
      this.scheduleSuspend()
      if (context.state === 'suspended') void context.resume()
    } else if (context.state !== 'running') return
    const now = context.currentTime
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
    for (const shot of shotsFor(event)) {
      const clips = this.samples.get(shot.group)
      if (!clips?.length) continue
      const { buffer, offset } = clips[Math.floor(Math.random() * clips.length)]
      const [low, high] = shot.rate ?? [0.95, 1.05]
      const rate = low + Math.random() * (high - low)
      const delay = shot.delay ?? 0
      const duration = Math.min(shot.duration ?? Infinity, (buffer.duration - offset) / rate)
      if (!this.limiter.admit(`${key}:${shot.group}`, now, delay + duration, shot.cooldown)) continue

      const source = context.createBufferSource()
      source.buffer = buffer
      source.playbackRate.value = rate
      const gain = context.createGain()
      // Perceived loudness grows roughly with the square of the physical intensity.
      gain.gain.value = shot.gain * (0.12 + 0.88 * event.intensity * event.intensity)
      source.connect(gain).connect(this.output!)
      source.onended = () => gain.disconnect()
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
