import { afterEach, expect, it, vi } from 'vitest'
import { bestStars, saveStars } from '../src/ui/challengeScores'

afterEach(() => { vi.unstubAllGlobals() })

it('keeps the highest score per assignment across reloads and weaker wins', async () => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key), setItem: (key: string, value: string) => values.set(key, value) })
  saveStars('last-bulb', 2)
  saveStars('last-bulb', 3)
  vi.resetModules()
  const reloaded = await import('../src/ui/challengeScores')
  expect(reloaded.saveStars('last-bulb', 1)).toBe(3)
  expect(reloaded.bestStars('safe-parking')).toBe(0)
  expect([...values.values()]).toEqual(['3'])
})

it('remembers the session best when storage is unavailable', () => {
  const denied = () => { throw new Error('Storage disabled') }
  vi.stubGlobal('localStorage', { getItem: denied, setItem: denied })
  expect(bestStars('save-the-egg')).toBe(0)
  saveStars('save-the-egg', 2)
  saveStars('save-the-egg', 1)
  expect(bestStars('save-the-egg')).toBe(2)
})
