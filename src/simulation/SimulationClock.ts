import { fixedStep } from './rig.mjs'

export const simulationSpeeds = [0.25, 0.5, 1] as const
export type SimulationSpeed = typeof simulationSpeeds[number]

const solverFrameBudgetMs = 12

export class SimulationClock {
  private accumulator = 0
  private performance = { frames: 0, steps: 0, solverMs: 0, elapsed: 0 }
  private metrics = { fps: 0, stepRate: 0, solverMs: 0, solverStepMs: undefined as number | undefined }

  discardPendingTime() {
    this.accumulator = 0
  }

  advance(delta: number, speed: number, running: () => boolean, step: () => void) {
    if (!Number.isFinite(delta) || delta <= 0) return 0

    const sample = this.performance
    sample.frames++
    sample.elapsed += delta
    if (!running()) {
      this.accumulator = 0
      return 0
    }

    this.accumulator += Math.min(delta, 0.05) * speed
    if (this.accumulator < fixedStep) return 0
    const started = performance.now()
    let elapsed = 0
    let simulated = 0

    while (this.accumulator >= fixedStep && running()) {
      step()
      this.accumulator -= fixedStep
      simulated += fixedStep
      sample.steps++
      const total = performance.now() - started
      const lastTickMs = total - elapsed
      elapsed = total
      if (elapsed + lastTickMs > solverFrameBudgetMs) {
        // Drop overdue ticks so a slow frame can't trigger an even longer catch-up frame.
        this.accumulator %= fixedStep
        break
      }
    }

    sample.solverMs += elapsed
    return simulated
  }

  resetMetrics() {
    const sample = this.performance
    sample.frames = sample.steps = sample.solverMs = sample.elapsed = 0
    this.metrics.stepRate = this.metrics.solverMs = 0
    this.metrics.solverStepMs = undefined
  }

  snapshot(running: boolean) {
    const sample = this.performance
    if (sample.elapsed >= 0.45) {
      this.metrics = {
        fps: Math.round(sample.frames / sample.elapsed),
        stepRate: Math.round(sample.steps / sample.elapsed),
        solverMs: sample.solverMs / sample.frames,
        solverStepMs: sample.steps > 0 ? sample.solverMs / sample.steps : undefined,
      }
      sample.frames = sample.steps = sample.solverMs = sample.elapsed = 0
    }

    return {
      ...this.metrics,
      stepRate: running ? this.metrics.stepRate : 0,
      solverMs: running ? this.metrics.solverMs : 0,
      solverStepMs: running ? this.metrics.solverStepMs : undefined,
    }
  }
}
