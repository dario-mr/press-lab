import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { challenges } from '../src/presets/catalogue'

const storage = new Map<string, string>()
beforeEach(() => {
  storage.clear()
  vi.resetModules()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
})
afterEach(() => vi.unstubAllGlobals())

const names = (goals: { name: string; earned: boolean }[]) => goals.filter(goal => goal.earned).map(goal => goal.name)

it('earns several achievements on the final win and keeps them after a reload', async () => {
  const { achievements, recordWin } = await import('../src/ui/achievements')
  expect(achievements().every(goal => !goal.earned && goal.count === 0)).toBe(true)
  expect(names(recordWin('save-the-egg', 3, true).unlocked)).toEqual(['First Day'])
  expect(recordWin('save-the-egg', 3, true).unlocked).toEqual([])
  expect(names(achievements())).toEqual(['First Day'])
  for (const { id } of challenges.slice(1, -1)) recordWin(id, 3, true)
  expect(names(achievements())).toEqual(['First Day', 'Steady Hand', 'Chain Reaction'])
  expect(names(recordWin('weakest-link', 3, true).unlocked)).toEqual(['Lab Technician', 'Perfectionist', 'Scientist'])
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
  recordWin('domino-effect', 3, true)
  expect(names(achievements())).toEqual(['First Day', 'Chain Reaction'])
  recordWin('safe-parking', 2, true)
  vi.resetModules()
  const reload = await import('../src/ui/achievements')
  reload.recordWin('smoothie', 2, true)
  expect(names(reload.achievements())).toEqual(['First Day', 'Steady Hand', 'Chain Reaction'])
})

it('keeps session progress without storage and awards Scientist independently', async () => {
  const denied = () => { throw new Error('Storage disabled') }
  vi.stubGlobal('localStorage', { getItem: denied, setItem: denied })
  const { recordWin, achievements } = await import('../src/ui/achievements')
  for (const id of ['smoothie', 'color-bomb', 'glass-castle']) recordWin(id, 2, true)
  recordWin('weakest-link', 2, true)
  expect(names(achievements())).toEqual(['First Day', 'Scientist'])
  recordWin('save-the-egg', 2, true)
  expect(names(achievements())).toEqual(['First Day', 'Steady Hand', 'Scientist'])
})

it('resets one level and the achievements that counted it, for good', async () => {
  const { achievements, recordWin, resetLevel } = await import('../src/ui/achievements')
  recordWin('save-the-egg', 2, true)
  recordWin('domino-effect', 3, true)
  resetLevel('domino-effect')
  expect(names(achievements())).toEqual(['First Day'])
  expect([...storage.keys()]).toEqual(['press-lab-stars-save-the-egg', 'press-lab-single-stroke-save-the-egg'])
  resetLevel('save-the-egg')
  expect(achievements().every(goal => goal.count === 0)).toBe(true)
  expect(storage.size).toBe(0)
})

it('resets the achievements alone and counts a level again once it is won again', async () => {
  const { achievements, recordWin, resetAchievements } = await import('../src/ui/achievements')
  recordWin('save-the-egg', 2, true)
  recordWin('domino-effect', 3, true)
  resetAchievements()
  vi.resetModules()
  const reload = await import('../src/ui/achievements')
  for (const count of [achievements, reload.achievements]) expect(count().every(goal => goal.count === 0)).toBe(true)
  expect(storage.get('press-lab-stars-domino-effect')).toBe('3')
  const { best, unlocked } = reload.recordWin('save-the-egg', 1, false)
  expect(best).toBe(2)
  expect(names(unlocked)).toEqual(['First Day'])
  expect(reload.achievements().find(goal => goal.name === 'Steady Hand')!.count).toBe(0)
})
