import type { Goal } from './achievements'
import { Medal } from './TrophyCase'

/** Shows one achievement until its exit animation ends. The status region stays mounted so screen readers announce each one. */
export function AchievementToast({ goal, images, done }: {
  goal?: Goal
  images: ReadonlyMap<string, string>
  done: () => void
}) {
  return (
    <div role="status" aria-label="Achievement">
      {goal && (
        <div key={goal.name} className="achievement-toast" onAnimationEnd={event => {
          if (event.animationName === 'toast-out') done()
        }}>
          <div aria-hidden="true"><Medal goal={goal} src={images.get(goal.art)} /></div>
          <div>
            <small>Achievement unlocked</small>
            <strong>{goal.name}</strong>
            <p>{goal.requirement}</p>
          </div>
        </div>
      )}
    </div>
  )
}
