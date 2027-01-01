import { fixedStep } from './rig.mjs'
import type { SceneState } from './sceneState'
import type { SimulationSpeed } from './SimulationClock'

type Recording = {
  scene: SceneState
  start: number
  inputs: { step: number; apply: () => void }[]
  duration: number
  contact?: number
  fracture?: number
  /** The last target to break in a challenge, or the failure that ended it. */
  decisive?: number
}

/** All positions are fixed ticks relative to the start of the crush. Idle time adds no ticks. */
export class ReplayController {
  recording?: Recording
  private capturing = false
  private playback?: {
    recording: Recording
    end: SceneState
    speed: SimulationSpeed
    next: number
    position: number
    target?: number
    paused: boolean
    autoSlow: boolean
    follow: boolean
  }

  get playing() { return Boolean(this.playback) }
  get seeking() { return this.playback?.target !== undefined }
  get paused() { return this.playback?.paused }
  get following() { return this.playback?.follow }
  get finished() { return this.playback && this.playback.position >= this.playback.recording.duration }
  get tick() {
    const p = this.playback
    return p && p.recording.start + p.position
  }

  get timeline() {
    const p = this.playback
    if (!p) return
    const { duration, contact, fracture, decisive } = p.recording
    const { position, target, paused, autoSlow, follow } = p
    return { position, target, duration, contact, fracture, decisive, paused, autoSlow, follow }
  }

  rate(manual: SimulationSpeed): SimulationSpeed {
    const p = this.playback
    if (!p?.autoSlow) return manual
    const { fracture, decisive } = p.recording
    const event = decisive ?? fracture
    if (event === undefined) return 1
    const seconds = (p.position - event) * fixedStep
    // A challenge plays on for seconds after it is settled, so return to full speed.
    return seconds >= -0.2 && (decisive === undefined || seconds < 0.5) ? 0.25 : 1
  }

  record(scene: SceneState, start: number) {
    this.recording = { scene, start, inputs: [], duration: 0 }
  }

  /** Put back an earlier recording. Ticks settled since then do not belong to it. */
  reinstate(recording?: Recording) {
    this.capturing = false
    this.recording = recording
  }

  /** Record an input already reflected in the live scene, such as drift between strokes. */
  recordInput(apply: () => void) {
    if (this.playback) return
    const r = this.recording
    this.capturing = Boolean(r)
    r?.inputs.push({ step: r.duration, apply })
  }

  input(apply: () => void) {
    if (this.playback) return
    this.recordInput(apply)
    apply()
  }

  play(recording: Recording, end: SceneState, speed: SimulationSpeed, autoSlow: boolean, follow: boolean) {
    // The settling ticks after restoring the live scene do not belong to this recording.
    this.capturing = false
    this.playback = { recording, end, speed, position: 0, next: 0, paused: !recording.duration, autoSlow, follow }
    this.applyInputs()
  }

  private applyInputs() {
    const p = this.playback
    if (!p) return
    const { inputs } = p.recording
    while (p.next < inputs.length && inputs[p.next].step <= p.position) inputs[p.next++].apply()
  }

  afterStep(contact: boolean, fractured: boolean, decisive = false) {
    const p = this.playback
    if (p) {
      p.position++
      this.applyInputs()
      if (p.position === p.target) p.target = undefined
      if (p.position === p.recording.duration) p.paused = true
    } else if (this.recording && this.capturing) {
      const r = this.recording
      r.duration++
      if (contact) r.contact ??= r.duration
      if (fractured) r.fracture ??= r.duration
      if (decisive) r.decisive = r.duration
    }
  }

  configure(options: { paused?: boolean; autoSlow?: boolean; follow?: boolean }) {
    if (this.playback) Object.assign(this.playback, options)
  }

  seek(step: number) {
    const p = this.playback
    if (!p || !Number.isFinite(step)) return
    p.paused = true
    const target = Math.max(0, Math.min(p.recording.duration, Math.round(step)))
    p.target = target === p.position ? undefined : target
  }

  /** Rewind only once per rendered frame, even when the pointer sends many moves. */
  prepareSeek(restore: (scene: SceneState) => void) {
    const p = this.playback
    if (!p || p.target === undefined || p.target >= p.position) return
    restore(p.recording.scene)
    p.position = p.next = 0
    this.applyInputs()
    if (!p.target) p.target = undefined
  }

  stop() {
    const playback = this.playback
    this.playback = undefined
    return playback
  }
}
