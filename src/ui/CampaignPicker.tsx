import { useEffect, useReducer, useRef, type ReactNode } from 'react'
import { challenges, type ScenePreset } from '../presets/catalogue'
import { achievements } from './achievements'
import { bestStars } from './challengeScores'
import { DebugMenu } from './DebugMenu'
import { TopBar } from './TopBar'
import { Tooltip } from './Tooltip'
import { TrophyCase } from './TrophyCase'

const chapters = [
  { first: 'save-the-egg', name: 'First Day' },
  { first: 'last-bulb', name: 'Handle with Care' },
  { first: 'defuse-the-bomb', name: 'Collateral Damage' },
  { first: 'domino-effect', name: 'Chain Reaction' },
  { first: 'glass-castle', name: 'Questionable Science' },
]

export function campaignProgress(score = bestStars) {
  const stars = challenges.map(preset => score(preset.id))
  const levels = challenges.map((preset, index) => ({
    preset, stars: stars[index],
    unlocked: index === 0 || stars[index - 1] > 0 || stars[index] > 0,
    chapter: chapters.find(chapter => chapter.first === preset.id),
  }))
  const chapterDone = (start: number) => {
    const end = levels.findIndex((level, index) => index > start && level.chapter)
    return levels.slice(start, end < 0 ? undefined : end).every(level => level.stars > 0)
  }
  return {
    levels,
    chapterDone,
    goals: achievements(levels),
    next: levels.find(level => !level.stars),
    total: stars.reduce((sum, count) => sum + count, 0),
  }
}

export function CampaignPicker({ leave, settings, images, problem, disabled, play }: {
  leave: () => void
  settings: ReactNode
  images: ReadonlyMap<string, string>
  problem?: string
  disabled: boolean
  play: (preset: ScenePreset) => void
}) {
  const { levels, chapterDone, next, total, goals } = campaignProgress()
  const [, refresh] = useReducer((count: number) => count + 1, 0)
  const grid = useRef<HTMLDivElement>(null)
  // Open where the player left off.
  useEffect(() => {
    grid.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
  }, [])
  return (
    <main className="campaign-page" aria-label="Campaign">
      <TopBar leave={leave} trail={<h1 className="crumb">Campaign</h1>}>
        <strong className="campaign-stars">★ {total} / {levels.length * 3}</strong>
        <TrophyCase goals={goals} images={images} />
        {import.meta.env.DEV && <DebugMenu levels={levels} goals={goals} changed={refresh} />}
        {settings}
      </TopBar>
      <section>
        {problem && <p role="alert">{problem}</p>}
        <div ref={grid} className="scene-grid campaign-grid">
          {levels.map((level, index) => {
            const { preset, stars, unlocked, chapter } = level
            const status = !unlocked ? 'Locked' : level === next ? 'Up next' : stars ? 'Play again' : 'Play'
            return <div key={preset.id} className="campaign-entry">
              {chapter && <h3>
                {chapter.name}
                {chapterDone(index) && <svg viewBox="0 0 24 24" role="img" aria-label="Completed"><path d="M4 12.5l5.5 5.5L20 7" /></svg>}
              </h3>}
              <button className="campaign-level" disabled={disabled || !unlocked} aria-current={level === next ? 'step' : undefined}
                aria-label={`Play challenge ${preset.name}`} aria-describedby={`objective-${preset.id}`} onClick={() => play(preset)}>
                <img src={preset.thumbnail} alt="" />
                <span id={`objective-${preset.id}`}>
                  <strong>{index + 1}. {preset.name}</strong>
                  {preset.teaser}
                  <span className="level-result">
                    <span role="img" aria-label={`${stars} of 3 stars`}>{'★'.repeat(stars)}{'☆'.repeat(3 - stars)}</span>
                    {status}
                  </span>
                </span>
              </button>
            </div>
          })}
        </div>
      </section>
      <Tooltip />
    </main>
  )
}
