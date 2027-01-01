import { expect, it } from 'vitest'
import { challenges } from '../src/presets/catalogue'
import { campaignProgress } from '../src/ui/CampaignPicker'

it('unlocks precisely the next assignment after each one-star win', () => {
  const completed = new Set<string>()
  for (const preset of challenges) {
    const { levels, next, total } = campaignProgress(id => Number(completed.has(id)))
    expect(next?.preset).toBe(preset)
    expect(total).toBe(completed.size)
    expect(levels.filter(level => level.unlocked).map(level => level.preset.id)).toEqual([...completed, preset.id])
    completed.add(preset.id)
  }
  const finished = campaignProgress(() => 3)
  expect(finished.next).toBeUndefined()
  expect(finished.total).toBe(33)
  expect(finished.goals.filter(goal => goal.earned)).toHaveLength(6)
  expect(finished.levels.every(level => level.unlocked)).toBe(true)
})

it('keeps earned stars and recommends the first unfinished level when scores have gaps', () => {
  const { levels, next, total } = campaignProgress(id => id === 'last-bulb' ? 2 : 0)
  expect(next?.preset.id).toBe('save-the-egg')
  expect(total).toBe(2)
  expect(levels.map(level => level.unlocked)).toEqual([true, false, true, true, false, false, false, false, false, false, false])
  expect(levels.flatMap(level => level.chapter?.name ?? [])).toEqual(['First Day', 'Handle with Care', 'Collateral Damage', 'Chain Reaction', 'Questionable Science'])
})

it('completes a chapter with one star in each of its levels', () => {
  const stars: Record<string, number> = { 'save-the-egg': 1, 'safe-parking': 1, 'last-bulb': 3, 'domino-effect': 1, 'weakest-link': 3 }
  const { levels, chapterDone } = campaignProgress(id => stars[id] ?? 0)
  expect(levels.flatMap(({ chapter }, index) => chapter && chapterDone(index) ? chapter.name : [])).toEqual(['First Day', 'Chain Reaction'])
})
