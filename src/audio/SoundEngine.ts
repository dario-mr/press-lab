import type { WorkpieceId } from '../objects/workpieceDefinitions'
import type { MachineSound, SoundEvent } from '../simulation/soundEvents'

const maxVoices = 14
const kindCooldown = 0.03 // seconds between voices of the same kind and material

/** Caps simultaneous voices and repeats of one sound; pure so it can be tested without Web Audio. */
export class VoiceLimiter {
  private ends: number[] = []
  private last = new Map<string, number>()

  admit(key: string, now: number, duration: number) {
    this.ends = this.ends.filter((end) => end > now)
    if (this.ends.length >= maxVoices || now - (this.last.get(key) ?? -Infinity) < kindCooldown) return false
    this.ends.push(now + duration)
    this.last.set(key, now)
    return true
  }
}

const sampleUrls = import.meta.glob<string>('../assets/audio/*.mp3', { eager: true, query: '?url', import: 'default' })

/** A one-shot: a random clip from a group, at a relative gain and playback-rate range. */
interface Shot { group: string; gain: number; rate?: [number, number]; delay?: number }

function shotsFor(event: SoundEvent): Shot[] {
  switch (event.kind) {
    case 'impact': return impactShots[event.material] ?? []
    case 'fracture': return event.material === 'tile'
      ? [{ group: 'tile-break', gain: 1 }, { group: 'tile-shatter', gain: 0.7, delay: 0.04 }]
      // A brick cracks, then crumbles; a little real brick knock gives it weight without a slam.
      : [
          { group: 'brick-break', gain: 1, rate: [0.9, 1.05] },
          { group: 'brick-crumble', gain: 0.55, rate: [0.9, 1.1], delay: 0.04 },
          { group: 'brick-hit', gain: 0.3, rate: [0.95, 1.05] },
        ]
    case 'buckle': return event.material === 'can'
      ? [{ group: 'can-crush', gain: 0.9, rate: [0.85, 1.1] }]
      : [{ group: 'bottle-crunch', gain: 0.6, rate: [0.9, 1.1] }]
    // A dry sponge is effectively silent while it compresses.
    case 'squish': return event.material === 'ball' ? [{ group: 'rubber-squeak', gain: 0.45, rate: [0.9, 1.2] }] : []
    case 'spring': return [{ group: 'spring-boing', gain: 0.35, rate: [0.8, 1.1] }]
    case 'place': return [{ group: 'stone-hit', gain: 0.25, rate: [0.7, 0.85] }]
  }
}

const impactShots: Partial<Record<WorkpieceId, Shot[]>> = {
  brick: [{ group: 'stone-hit', gain: 0.9, rate: [0.85, 1.1] }],
  tile: [{ group: 'stone-hit', gain: 0.6, rate: [1.4, 1.8] }],
  block: [{ group: 'brick-hit', gain: 0.8, rate: [1.1, 1.3] }],
  can: [{ group: 'can-crush', gain: 0.35, rate: [1.2, 1.5] }],
  bottle: [{ group: 'bottle-crunch', gain: 0.35, rate: [1.1, 1.3] }],
  ball: [{ group: 'ball-bounce', gain: 0.7, rate: [0.9, 1.1] }],
  sponge: [{ group: 'ball-bounce', gain: 0.2, rate: [0.55, 0.65] }],
}

export class SoundEngine {
  private context?: AudioContext
  private output?: GainNode
  private readonly samples = new Map<string, AudioBuffer[]>()
  private motor?: { source: AudioBufferSourceNode; gain: GainNode }
  private readonly limiter = new VoiceLimiter()

  /** Browsers only allow audio after a user gesture, so call this from one. */
  unlock() {
    if (typeof AudioContext === 'undefined') return
    if (!this.context) this.build(new AudioContext())
    if (this.context?.state === 'suspended' && !document.hidden) void this.context.resume()
  }

  suspend() {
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
        this.samples.set(group, [...this.samples.get(group) ?? [], buffer])
      } catch { /* A missing clip only silences that sound. */ }
    }))
    this.startMotor(context)
  }

  private startMotor(context: AudioContext) {
    const buffer = this.samples.get('motor-loop')?.[0]
    if (!buffer) return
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
    if (!context || context.state !== 'running') return
    const now = context.currentTime
    if (motor) {
      motor.gain.gain.setTargetAtTime(machine.motor * 0.16, now, 0.08)
      // The pump labours under load.
      motor.source.playbackRate.setTargetAtTime(1 - machine.strain * 0.12, now, 0.15)
    }
    for (const event of events) this.play(event)
  }

  private play(event: SoundEvent) {
    const context = this.context!
    const key = 'material' in event ? `${event.kind}:${event.material}` : event.kind
    const now = context.currentTime
    for (const shot of shotsFor(event)) {
      const clips = this.samples.get(shot.group)
      if (!clips?.length) continue
      const buffer = clips[Math.floor(Math.random() * clips.length)]
      const [low, high] = shot.rate ?? [0.95, 1.05]
      const rate = low + Math.random() * (high - low)
      if (!this.limiter.admit(`${key}:${shot.group}`, now, buffer.duration / rate)) continue

      const source = context.createBufferSource()
      source.buffer = buffer
      source.playbackRate.value = rate
      const gain = context.createGain()
      // Perceived loudness grows roughly with the square of the physical intensity.
      gain.gain.value = shot.gain * (0.12 + 0.88 * event.intensity * event.intensity)
      source.connect(gain).connect(this.output!)
      source.onended = () => gain.disconnect()
      source.start(now + (shot.delay ?? 0))
    }
  }
}

export const soundEngine = new SoundEngine()
