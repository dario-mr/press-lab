import { afterEach, expect, it, vi } from 'vitest'
import { SimulationClock } from '../src/simulation/SimulationClock'
import { fixedStep } from '../src/simulation/rig.mjs'

afterEach(() => { vi.restoreAllMocks() })

it('accumulates fractional ticks at slow speed and discards pending time on pause', () => {
  const clock = new SimulationClock()
  const step = vi.fn()
  const advance = (running = true) => clock.advance(fixedStep, 0.5, () => running, step)
  expect(advance()).toBe(0)
  expect(advance()).toBe(fixedStep)
  expect(advance()).toBe(0)
  expect(advance(false)).toBe(0)
  expect(advance()).toBe(0)
  expect(step).toHaveBeenCalledTimes(1)
})

it('drops overdue whole ticks when another tick would exceed the solver budget', () => {
  const clock = new SimulationClock()
  vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(7)
  const step = vi.fn()
  const advance = (ticks: number) => clock.advance(fixedStep * ticks, 1, () => true, step)
  expect(advance(4.5)).toBe(fixedStep)
  expect(advance(0.75)).toBe(fixedStep)
  expect(step).toHaveBeenCalledTimes(2)
})
