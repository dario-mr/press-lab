import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { challenges } from '../src/presets/catalogue'

const storage = new Map<string, string>()
beforeEach(() => {
  storage.clear()
  vi.resetModules()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
})
afterEach(() => vi.unstubAllGlobals())

it('announces each achievement once, including multiple awards on the final win', async () => {
  const { achievements, recordWin } = await import('../src/ui/achievements')
  expect(achievements().every(goal => !goal.earned && goal.count === 0)).toBe(true)
  expect(recordWin('save-the-egg', 3, true).unlocked).toEqual(['First Day'])
  expect(recordWin('save-the-egg', 3, true).unlocked).toEqual([])
  for (const { id } of challenges.slice(1, -1)) recordWin(id, 3, true)
  expect(recordWin('weakest-link', 3, true).unlocked).toEqual(['Lab Technician', 'Perfectionist', 'Scientist'])
  expect(achievements().every(goal => goal.earned && goal.count === goal.target)).toBe(true)
  vi.resetModules()
  const reload = await import('../src/ui/achievements')
  expect(reload.achievements()).toEqual(achievements())
  expect(reload.recordWin('weakest-link', 1, false)).toEqual({ best: 3, unlocked: [] })
})

it('counts distinct one-stroke wins even if a later win ties the previous score', async () => {
  storage.set('press-lab-stars-domino-effect', '1')
  storage.set('press-lab-stars-last-bulb', '3')
  storage.set('press-lab-stars-save-the-egg', '2')
  const { achievements, recordWin } = await import('../src/ui/achievements')
  const steady = () => achievements().find(goal => goal.name === 'Steady Hand')!
  expect(steady().count).toBe(2)
  recordWin('save-the-egg', 2, false)
  expect(steady().count).toBe(2)
  recordWin('save-the-egg', 2, true)
  recordWin('save-the-egg', 2, true)
  expect(steady().count).toBe(3)
  expect(recordWin('domino-effect', 3, true).unlocked).toEqual(['Chain Reaction'])
  recordWin('safe-parking', 2, true)
  vi.resetModules()
  const reload = await import('../src/ui/achievements')
  expect(reload.recordWin('smoothie', 2, true).unlocked).toEqual(['Steady Hand'])
})

it('keeps session progress without storage and awards Scientist independently', async () => {
  const denied = () => { throw new Error('Storage disabled') }
  vi.stubGlobal('localStorage', { getItem: denied, setItem: denied })
  const { recordWin, achievements } = await import('../src/ui/achievements')
  for (const id of ['smoothie', 'color-bomb', 'glass-castle']) recordWin(id, 2, true)
  expect(recordWin('weakest-link', 2, true).unlocked).toEqual(['Scientist'])
  expect(achievements().filter(goal => goal.earned).map(goal => goal.name)).toEqual(['First Day', 'Scientist'])
  expect(recordWin('save-the-egg', 2, true).unlocked).toEqual(['Steady Hand'])
})
