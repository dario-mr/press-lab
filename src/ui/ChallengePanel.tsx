import type { ScenePreset } from '../presets/catalogue'
import type { PressSimulation } from '../simulation/PressSimulation'

type Snapshot = ReturnType<PressSimulation['snapshot']>

const failures: Record<string, string> = {
  'save-the-egg': 'The egg cracked.',
  'safe-parking': 'The car took damage.',
  'last-bulb': 'The smallest bulb broke.',
  'mission-impossible': 'A bulb broke.',
  'defuse-the-bomb': 'A bulb broke.',
  'dont-wake-the-dog': 'The press touched the Shiba.',
}

export function ChallengePanel({ preset, challenge, command, retry }: {
  preset: ScenePreset
  challenge: NonNullable<Snapshot['challenge']>
  command: Snapshot['command']
  retry: () => void
}) {
  const { completed, required, satisfied, failure, result } = challenge
  const status = failure ? 'Challenge failed'
    : result ? 'Challenge complete'
    : satisfied && command === 'stop' ? 'Checking for damage…'
    : `Targets · ${completed} / ${required}`
  return (
    <section className="challenge-panel" aria-label="Challenge">
      <small>Precision challenge</small>
      <h2>{preset.name}</h2>
      <p>{preset.teaser}</p>
      <div role="status" data-result={failure ? 'lost' : result}>
        <strong>{status}</strong>
        {failure && <p>{failures[preset.id]}</p>}
      </div>
      {!failure && !result && <p className="challenge-hint">Hold Lower to press. Release to stop and let the pieces settle.</p>}
      <button className="secondary-button" onClick={retry}>Retry challenge</button>
    </section>
  )
}
