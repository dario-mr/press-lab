import { useEffect, useState } from 'react'
import { bestStars } from './challengeScores'
import { recordWin } from './achievements'
import { challenges, type ScenePreset } from '../presets/catalogue'
import type { PressSimulation } from '../simulation/PressSimulation'

type Snapshot = ReturnType<PressSimulation['snapshot']>
type Challenge = NonNullable<Snapshot['challenge']>

const rules: Record<string, { protect: string; failure: string }> = {
  'save-the-egg': { protect: 'The egg', failure: 'The egg broke.' },
  'safe-parking': { protect: 'The car', failure: 'The car took damage.' },
  'last-bulb': { protect: 'The smallest bulb', failure: 'The smallest bulb popped.' },
  'mission-impossible': { protect: 'Both bulbs', failure: 'A bulb popped.' },
  'defuse-the-bomb': { protect: 'Both bulbs', failure: 'A bulb popped.' },
  'dont-wake-the-dog': { protect: 'The Shiba', failure: 'The press touched the Shiba.' },
}

export const RetryIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8.5 8.5 0 1 1 1 7M4 4v6h6" /></svg>

export function ChallengePanel({ preset, challenge, command, canReplay, opening, retry, replay, open, predict }: {
  preset: ScenePreset
  challenge: Challenge
  command: Snapshot['command']
  canReplay: boolean
  opening: boolean
  retry: () => void
  replay: () => void
  predict: (index: number) => void
  open: (preset: ScenePreset) => void
}) {
  const { completed, required, satisfied, failure, result, score, chain, measurement, prediction } = challenge
  const { stars, downstrokes, minGap, requiredGap } = score
  const [best, setBest] = useState(() => bestStars(preset.id))
  const [unlocked, setUnlocked] = useState<string[]>([])
  useEffect(() => {
    if (!stars) return
    const win = recordWin(preset.id, stars, score.singleStroke)
    setBest(win.best)
    setUnlocked(win.unlocked)
  }, [preset.id, stars, score.singleStroke])
  const bonus = (earned: boolean) => stars > 0 && (
    <span className="bonus-mark" aria-label={earned ? 'Earned' : 'Missed'}>{earned ? '★' : '☆'}</span>
  )
  const next = challenges[challenges.indexOf(preset) + 1]
  function detail() {
    if (measurement) return `${measurement.label} · ${completed}${measurement.unit} / ${required}${measurement.unit}`
    if (prediction) {
      if (prediction.first) return `First to break · ${prediction.first.map(i => prediction.choices[i]).join(', ')}`
      return prediction.selected === undefined ? 'Choose a layer to enable Lower.' : `Your pick · ${prediction.choices[prediction.selected]}`
    }
    if (chain) {
      if (failure?.reason === 'second-stroke') return 'You started a second downstroke.'
      if (failure?.reason === 'contact') return 'The wedge touched a lava lamp.'
      if (failure?.reason === 'stalled') {
        if (!chain.tipped) return 'The first tile stayed upright.'
        return completed === 1 ? 'One lamp stayed intact.' : 'The chain stopped before both lamps shattered.'
      }
      return !result && `Tiles · ${chain.tipped} / ${chain.total}`
    }
    return failure ? rules[preset.id].failure : !result && `Protect · ${rules[preset.id].protect}`
  }
  const description = detail()
  const status = failure ? 'Challenge failed'
    : result ? 'Challenge complete'
    : satisfied && command === 'stop' ? 'Checking for damage…'
    : measurement ? satisfied ? 'Goal reached' : command === 'stop' && completed ? 'Settling…' : 'Measuring'
    : prediction ? satisfied ? 'Correct prediction' : 'Which breaks first?'
    : chain ? `Lamps · ${completed} / ${required}`
    : `Targets · ${completed} / ${required}`
  return (
    <section className="challenge-panel" aria-label="Challenge">
      <small>{measurement || prediction ? 'Questionable Science' : chain ? 'Chain reaction' : 'Precision challenge'}</small>
      <h2>{preset.name}</h2>
      <p>{preset.teaser}</p>
      <div role="status" data-result={failure ? 'lost' : result}>
        <strong>{status}</strong>
        {stars > 0 && <span className="earned-stars" aria-label={`${stars} of 3 stars`} role="img">
          {'★'.repeat(stars)}{'☆'.repeat(3 - stars)}
        </span>}
        {description && <p>{description}</p>}
        {stars > 0 && unlocked.length > 0 && <p className="achievement-notice">Unlocked · {unlocked.join(' · ')}</p>}
      </div>
      {prediction && <div className="prediction" role="group" aria-label="First layer to break">
        {prediction.choices.map((name, i) => <button key={name} className="secondary-button"
          disabled={downstrokes > 0} aria-pressed={prediction.selected === i} onClick={() => predict(i)}>{name}</button>)}
      </div>}
      <div className="action-row">
        <button className="secondary-button" onClick={retry}><RetryIcon />Retry</button>
        <button className="secondary-button" disabled={!canReplay} onClick={replay}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="3" /><path d="M16 10l6-3v10l-6-3z" /></svg>
          Watch replay
        </button>
      </div>
      {result === 'won' && next && (
        <button className="secondary-button next-challenge" disabled={opening} onClick={() => open(next)}>
          Next: {next.name}
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6" /></svg>
        </button>
      )}
      <div className="challenge-score">
        <div>Bonus stars <span>Best {best} / 3</span></div>
        {chain ? <div data-missed={chain.earlyRelease === false}>
          <span>{bonus(!!chain.earlyRelease)}Release before the last tile tips</span>
        </div> : <div data-missed={downstrokes > 1}><span>{bonus(score.singleStroke)}One downstroke</span> <span>{downstrokes}</span></div>}
        <div data-missed={!score.precise && (!score.areaBonus || !!result)}>
          {score.areaBonus ? <span>{bonus(score.precise)}Mix {score.areaBonus} cm² of green</span> : <>
            <span>{bonus(score.precise)}Gap ≥ {requiredGap} cm</span> <span>Min {minGap} cm</span>
          </>}
        </div>
      </div>
      {!failure && !result && <p className="challenge-hint">{chain
        ? 'Hold Lower until the first tile tips. Release and watch the chain reaction.'
        : measurement ? 'Hold Lower to press. After release, the result counts once motion settles or three seconds pass.'
        : prediction ? 'Your pick locks when you lower the press.'
        : 'Hold Lower to press. Release to stop and let the pieces settle.'}</p>}
    </section>
  )
}
