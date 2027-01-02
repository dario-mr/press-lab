import { useEffect, useEffectEvent, useState } from 'react'
import { bestStars } from './challengeScores'
import { recordWin, type Goal } from './achievements'
import { challenges, type ScenePreset } from '../presets/catalogue'
import type { PressSimulation } from '../simulation/PressSimulation'
import { tooltip } from './Tooltip'

type Snapshot = ReturnType<PressSimulation['snapshot']>
type Challenge = NonNullable<Snapshot['challenge']>

const briefs: Record<string, { goal: string; rule: string; failure?: string }> = {
  'save-the-egg': { goal: 'Crack the bridge', rule: 'Keep the egg intact', failure: 'The egg broke.' },
  'safe-parking': { goal: 'Collapse the crate', rule: 'Don’t damage the car', failure: 'The car took damage.' },
  'last-bulb': { goal: 'Pop four bulbs', rule: 'Save the smallest', failure: 'The smallest bulb popped.' },
  'mission-impossible': { goal: 'Free the coins', rule: 'Don’t pop either bulb', failure: 'A bulb popped.' },
  'defuse-the-bomb': { goal: 'Break the alarm clock', rule: 'Don’t pop either bulb', failure: 'A bulb popped.' },
  'dont-wake-the-dog': { goal: 'Break the tile roof', rule: 'Don’t touch the Shiba', failure: 'The press touched the Shiba.' },
  'domino-effect': { goal: 'Shatter both lava lamps', rule: 'Topple all six tiles in one downstroke. Keep the wedge off the lamps.' },
  'glass-castle': { goal: 'Send a glass shard 200 cm', rule: 'Measured from where its bottle stood', failure: 'No shard flew far enough.' },
  'smoothie': { goal: 'Cover 30% of the bed in juice', rule: 'Only wet prints from the fruit count', failure: 'Too much of the bed stayed dry.' },
  'color-bomb': { goal: 'Mix 200 cm² of green paint', rule: 'Press blue and yellow together on the bed', failure: 'Not enough paint turned green.' },
  'weakest-link': { goal: 'Predict what breaks first', rule: 'Your pick locks when you lower the press' },
}

/** By stars earned. */
const praise = ['', 'Good enough!', 'Crushed it!', 'Flawless!']

export const RetryIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8.5 8.5 0 1 1 1 7M4 4v6h6" /></svg>

export function ChallengePanel({ preset, challenge, command, canReplay, opening, leave, retry, replay, open, predict, announce }: {
  preset: ScenePreset
  challenge: Challenge
  command: Snapshot['command']
  canReplay: boolean
  opening: boolean
  leave: () => void
  retry: () => void
  replay: () => void
  predict: (index: number) => void
  open: (preset: ScenePreset) => void
  announce: (unlocked: Goal[]) => void
}) {
  const { completed, required, satisfied, failure, result, score, chain, measurement, prediction, checking } = challenge
  const { stars, downstrokes, minGap, requiredGap } = score
  const [best, setBest] = useState(() => bestStars(preset.id))
  const record = useEffectEvent(() => {
    const { best, unlocked } = recordWin(preset.id, stars, score.singleStroke)
    setBest(best)
    if (unlocked.length) announce(unlocked)
  })
  useEffect(() => {
    if (stars) record()
  }, [preset.id, stars, score.singleStroke])
  const verdict = failure ? 'lost' : result
  const { goal, rule } = briefs[preset.id]
  const next = challenges[challenges.indexOf(preset) + 1]

  function failed() {
    if (prediction) return `${prediction.first!.map(i => prediction.choices[i]).join(' and ')} broke first.`
    if (!chain) return briefs[preset.id].failure
    if (failure!.reason === 'second-stroke') return 'You started a second downstroke.'
    if (failure!.reason === 'contact') return 'The wedge touched a lava lamp.'
    if (!chain.tipped) return 'The first tile stayed upright.'
    return completed === 1 ? 'One lamp stayed intact.' : 'The chain stopped before both lamps shattered.'
  }

  const waiting = !verdict && command === 'stop' && (satisfied || (measurement && completed > 0))
  function note() {
    if (verdict) return measurement?.label
    if (waiting) return measurement || prediction ? 'Settling…' : 'Checking for damage…'
    if (measurement) return satisfied ? 'Goal reached' : measurement.label
    if (prediction) return satisfied && 'Correct prediction'
    return chain && `Tiles ${chain.tipped} / ${chain.total}`
  }

  const unit = measurement?.unit ?? ''
  const progress = chain ? (chain.tipped + completed) / (chain.total + required) : completed / required
  const bonuses = [
    chain ? { label: 'Release before the last tile tips', earned: chain.earlyRelease, missed: chain.earlyRelease === false }
      : { label: 'One downstroke', value: downstrokes, earned: score.singleStroke, missed: downstrokes > 1 },
    score.areaBonus ? { label: `Mix ${score.areaBonus} cm² of green`, earned: score.precise, missed: !score.precise && !!result }
      : { label: `Stay above ${requiredGap} cm`, value: `${minGap} cm`, earned: score.precise, missed: !score.precise },
  ]
  return (
    <section className="challenge-panel" aria-label="Challenge">
      <header>
        <button className="secondary-button" aria-label="Back to campaign" {...tooltip('Back to campaign')} onClick={leave}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <h2>{preset.name}</h2>
        <p role="img" aria-label={`Best ${best} of 3 stars`}>Best <span>{'★'.repeat(best)}{'☆'.repeat(3 - best)}</span></p>
      </header>
      <div className="goal-card" data-result={verdict}>
        <div role="status">
          <strong>{verdict === 'lost' ? failed() : verdict ? praise[stars] : goal}</strong>
          {verdict !== 'won' && <p>{verdict ? 'No stars this time' : rule}</p>}
          {stars > 0 && <span className="earned-stars" aria-label={`${stars} of 3 stars`} role="img">
            {'★'.repeat(stars)}{'☆'.repeat(3 - stars)}
          </span>}
          {!verdict && !prediction && <div className="goal-meter"><div style={{ width: `${Math.min(1, progress) * 100}%` }} /></div>}
          {(!verdict || measurement) && <div className="goal-count">
            <span>
              {waiting && <svg viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="10" cy="10" r="8" />
                <circle cx="10" cy="10" r="8" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - checking} />
              </svg>}
              {note()}
            </span>
            {!prediction && <span>{chain && 'Lamps '}{completed}{unit} / {required}{unit}</span>}
          </div>}
        </div>
        {/* Top to bottom, as the layers are stacked under the press. */}
        {prediction && <div className="prediction" role="group" aria-label="First layer to break">
          {prediction.choices.map((name, i) => <button key={name} className="secondary-button"
            disabled={downstrokes > 0} aria-pressed={prediction.selected === i} onClick={() => predict(i)}>{name}</button>).reverse()}
        </div>}
      </div>
      <h3>Bonus goals</h3>
      <ul>
        {bonuses.map(({ label, value, earned, missed }) => {
          const state = stars > 0 && earned ? 'Earned' : missed ? 'Missed' : 'Open'
          return <li key={label} data-state={state}>
            {/* Stars only ever mean a score, so the goals get ticks. */}
            <span role="img" aria-label={state}>{{ Earned: '✓', Missed: '✗', Open: '○' }[state]}</span>
            {label}
            <strong>{value}</strong>
          </li>
        })}
      </ul>
      <footer>
        {result === 'won' && next && (
          <button className="secondary-button" data-primary disabled={opening} onClick={() => open(next)}>
            Next: {next.name}
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6" /></svg>
          </button>
        )}
        <div className="action-row">
          <button className="secondary-button" data-primary={verdict === 'lost' || undefined} onClick={retry}><RetryIcon />Retry</button>
          <button className="secondary-button" disabled={!canReplay} onClick={replay}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="3" /><path d="M16 10l6-3v10l-6-3z" /></svg>
            Replay
          </button>
        </div>
      </footer>
    </section>
  )
}
