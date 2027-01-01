import { useRef, type CSSProperties } from 'react'
import type { achievements } from './achievements'
import { tooltip } from './Tooltip'

type Goal = ReturnType<typeof achievements>[number]

/** The ring has one arc per step and closes once earned. The object inside gains its colour as the steps fill. */
function Medal({ goal: { name, count, target, earned }, src }: { goal: Goal; src?: string }) {
  const gap = target === 1 ? 0 : target * 0.015
  const arc = `${1 - gap} ${gap} `
  const ring = { cx: 50, cy: 50, r: 46, pathLength: target, strokeDashoffset: -gap / 2 }
  return (
    <div className="medal" style={{ '--progress': count / target } as CSSProperties}>
      <svg viewBox="0 0 100 100" role="progressbar" aria-label={name} aria-valuenow={count} aria-valuemin={0} aria-valuemax={target}>
        <circle {...ring} strokeDasharray={arc} />
        <circle {...ring} strokeDasharray={earned ? undefined : `${arc.repeat(count)}0 ${target}`} />
      </svg>
      <img src={src} alt="" />
    </div>
  )
}

export function TrophyCase({ goals, images }: { goals: Goal[]; images: ReadonlyMap<string, string> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const earned = goals.filter(goal => goal.earned).length
  // Earned medals lead, then the ones closest to completion.
  const shelf = [...goals].sort((a, b) => b.count / b.target - a.count / a.target)
  return <>
    <button className="bar-tool" aria-haspopup="dialog" aria-label={`Achievements · ${earned} / ${goals.length}`} {...tooltip('Achievements')}
      onClick={() => dialog.current?.showModal()}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10v6a5 5 0 0 1-10 0zM7 5H3c0 4 2 5 4 5m10-5h4c0 4-2 5-4 5m-5 4v6m-4 0h8" /></svg>
      <span>{earned} / {goals.length}</span>
    </button>
    <dialog ref={dialog} closedby="any" aria-labelledby="trophy-title" className="scene-dialog trophy-case">
      <div className="scene-heading">
        <h2 id="trophy-title">Achievements <small>{earned} of {goals.length} earned</small></h2>
        <button aria-label="Close achievements" onClick={() => dialog.current?.close()}>×</button>
      </div>
      <ul>
        {shelf.map((goal, index) => (
          <li key={goal.name} data-earned={goal.earned} style={{ '--index': index } as CSSProperties}>
            <Medal goal={goal} src={images.get(goal.art)} />
            <h3>{goal.name}</h3>
            <p>{goal.requirement}</p>
            {goal.earned
              ? <svg className="goal-status" viewBox="0 0 24 24" role="img" aria-label="Earned"><path d="M4 12.5l5.5 5.5L20 7" /></svg>
              : <span className="goal-status">{goal.count} / {goal.target}</span>}
          </li>
        ))}
      </ul>
    </dialog>
  </>
}
