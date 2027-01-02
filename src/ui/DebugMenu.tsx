import { useRef } from 'react'
import type { ScenePreset } from '../presets/catalogue'
import { recordWin, resetAchievements, resetLevel, type Goal } from './achievements'
import { tooltip } from './Tooltip'

/** Development only. Sets the saved score of one level or all of them, and resets the achievements. */
export function DebugMenu({ levels, goals, changed }: { levels: { preset: ScenePreset; stars: number }[]; goals: Goal[]; changed: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  function score(presets: ScenePreset[], stars: number) {
    for (const { id } of presets) {
      // Scores only ever go up, so clear the old one first.
      resetLevel(id)
      if (stars) recordWin(id, stars, stars > 1)
    }
    changed()
  }
  const rows = [
    { name: 'All levels', presets: levels.map(level => level.preset), stars: Math.min(...levels.map(level => level.stars)) },
    ...levels.map(({ preset, stars }, index) => ({ name: `${index + 1}. ${preset.name}`, presets: [preset], stars })),
  ]
  return <>
    <button className="bar-tool compact" aria-haspopup="dialog" aria-label="Debug" {...tooltip('Debug')} onClick={() => dialog.current?.showModal()}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 9a4 4 0 0 1 8 0v6a4 4 0 0 1-8 0zM8 12h8M9 6 7 3m8 3 2-3M8 10 4 8m4 5H3m5 3-4 3m12-9 4-2m-4 5h5m-5 3 4 3" /></svg>
      <span>Debug</span>
    </button>
    <dialog ref={dialog} closedby="any" aria-labelledby="debug-title" className="scene-dialog debug-menu">
      <div className="scene-heading">
        <h2 id="debug-title">Debug</h2>
        <button aria-label="Close debug menu" onClick={() => dialog.current?.close()}>×</button>
      </div>
      <ul>
        <li role="group" aria-label="Achievements">
          <span>Achievements</span>
          <small>{goals.filter(goal => goal.earned).length} / {goals.length}</small>
          <button onClick={() => {
            resetAchievements()
            changed()
          }}>Reset</button>
        </li>
        {rows.map(({ name, presets, stars }) => <li key={name} role="group" aria-label={name}>
          <span>{name}</span>
          <div>
            {[1, 2, 3].map(count => <button key={count} aria-label={`Complete with ${count} of 3 stars`} onClick={() => score(presets, count)}>
              {count <= stars ? '★' : '☆'}
            </button>)}
          </div>
          <button onClick={() => score(presets, 0)}>Reset</button>
        </li>)}
      </ul>
    </dialog>
  </>
}
