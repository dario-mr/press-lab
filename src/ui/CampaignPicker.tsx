import { useState, type RefObject } from 'react'
import { challenges, type ScenePreset } from '../presets/catalogue'
import { achievements } from './achievements'
import { bestStars } from './challengeScores'

const chapters = [
  { first: 'save-the-egg', name: 'First Day', lesson: 'Hold Lower to press. Release to stop.' },
  { first: 'last-bulb', name: 'Handle with Care', lesson: 'Watch the target count. Release as soon as the last target breaks.' },
  { first: 'defuse-the-bomb', name: 'Collateral Damage', lesson: 'Leave room for falling debris. Protected objects must survive until everything settles.' },
  { first: 'domino-effect', name: 'Chain Reaction', lesson: 'Tip the first tile, then let the falling line do the work.' },
  { first: 'glass-castle', name: 'Questionable Science', lesson: 'Measure the aftermath, mix pigments and predict what will break first.' },
]

export function campaignProgress(score = bestStars) {
  const stars = challenges.map(preset => score(preset.id))
  const levels = challenges.map((preset, index) => ({
    preset, stars: stars[index],
    unlocked: index === 0 || stars[index - 1] > 0 || stars[index] > 0,
    chapter: chapters.find(chapter => chapter.first === preset.id),
  }))
  return {
    levels,
    goals: achievements(levels),
    next: levels.find(level => !level.stars),
    total: stars.reduce((sum, count) => sum + count, 0),
  }
}

export function CampaignPicker({ progress, grid, disabled, play }: {
  progress: ReturnType<typeof campaignProgress>
  grid: RefObject<HTMLDivElement | null>
  disabled: boolean
  play: (preset: ScenePreset) => void
}) {
  const { levels, next, total, goals } = progress
  const [showGoals, setShowGoals] = useState(false)
  return <>
    <div className="campaign-summary">
      <strong>★ {total} / {levels.length * 3}</strong>
      <button className="achievement-toggle" aria-pressed={showGoals} onClick={() => setShowGoals(value => !value)}>
        Achievements · {goals.filter(goal => goal.earned).length} / {goals.length}
      </button>
      {next ? <button className="play-challenge" disabled={disabled} onClick={() => play(next.preset)}>
        {total ? 'Continue' : 'Start'} · {next.preset.name}
      </button> : <strong>All assignments complete</strong>}
    </div>
    {showGoals
      ? <p>Achievements track your best results across assignments. Stars unlock the next assignment.</p>
      : <p>Earn one star to unlock the next assignment. Open any setup in Presets to experiment freely.</p>}
    <div ref={grid} className="scene-grid campaign-grid">
      {showGoals ? goals.map(goal => (
        <section key={goal.name} className="achievement" data-earned={goal.earned}>
          <div>
            <h3>{goal.name}</h3>
            <span>{goal.earned ? '✓ Earned' : `${goal.count} / ${goal.target}`}</span>
          </div>
          <p>{goal.requirement}</p>
          <progress aria-label={goal.name} value={goal.count} max={goal.target} />
        </section>
      )) : levels.map((level, index) => {
        const { preset, stars, unlocked, chapter } = level
        const status = !unlocked ? 'Locked' : level === next ? 'Up next' : stars ? 'Play again' : 'Play'
        return <div key={preset.id} className="campaign-entry">
          {chapter && <header><h3>{chapter.name}</h3><p>{chapter.lesson}</p></header>}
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
  </>
}
