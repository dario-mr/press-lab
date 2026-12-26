import type { SceneState } from './sceneState'
import type { SimulationSpeed } from './SimulationClock'

// Press inputs since a crush began, timed in simulation steps, so the crush can be run again from its start.
type Recording = { scene: SceneState; start: number; inputs: { step: number; apply: () => void }[] }

/** Records the press inputs of a crush and plays them back. The simulation puts the scenes in place. */
export class ReplayController {
  /** The last crush. Any other edit makes it stale. */
  recording?: Recording
  private playback?: { recording: Recording; start: number; next: number; end: SceneState; speed: SimulationSpeed }

  get playing() { return Boolean(this.playback) }

  record(scene: SceneState, step: number) {
    this.recording = { scene, start: step, inputs: [] }
  }

  /** Inputs are ignored during a replay and recorded during a crush. */
  input(step: number, apply: () => void) {
    if (this.playback) return
    const { recording } = this
    recording?.inputs.push({ step: step - recording.start, apply })
    apply()
  }

  /** Play the recording from this step. Keeps the scene and speed to put back afterwards. */
  play(recording: Recording, step: number, end: SceneState, speed: SimulationSpeed) {
    this.playback = { recording, start: step, next: 0, end, speed }
  }

  /** Apply the inputs that are due. Returns whether the crush has run its course. */
  update(step: number, running: () => boolean) {
    const { playback } = this
    if (!playback) return false
    const { inputs } = playback.recording
    // Idle time before an input took no steps, so an input is also due once everything has come to rest.
    while (playback.next < inputs.length && (inputs[playback.next].step <= step - playback.start || !running())) {
      inputs[playback.next++].apply()
    }
    return playback.next === inputs.length && !running()
  }

  /** End the playback. Returns the scene and speed to put back. */
  stop() {
    const { playback } = this
    this.playback = undefined
    return playback
  }
}
