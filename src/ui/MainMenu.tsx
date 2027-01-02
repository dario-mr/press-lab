import type { ReactNode } from 'react'
import sandbox from '../presets/last-one-standing.jpg'
import campaign from '../presets/save-the-egg.jpg'
import build from '../presets/great-wall.jpg'
import shift from '../presets/disco-inferno.jpg'
import { TopBar } from './TopBar'

export type GameMode = 'Sandbox' | 'Campaign'

const modes = [
  { name: 'Sandbox', icon: 'M12 3l4.5 7.5h-9zM3.5 14h7v7h-7zM21 17.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z', image: sandbox, description: 'Pick any object. Crush it your way.' },
  { name: 'Campaign', icon: 'M5 21V3m0 1c5-2.5 9 2.5 14 0v10c-5 2.5-9-2.5-14 0', image: campaign, description: 'Beat challenges and earn stars.' },
  { name: 'Build Mode', icon: 'M3 5h18v14H3zM3 12h18M9 5v7m6-7v7m-3 0v7', image: build, description: 'Build a shelter. Test it under load.' },
  { name: 'Night Shift', icon: 'M20 14.5A8.5 8.5 0 1 1 9.5 4 7 7 0 0 0 20 14.5z', image: shift, description: 'Race the clock. Three mistakes end the shift.' },
] as const

export function MainMenu({ enter, settings }: { enter: (mode: GameMode) => void; settings: ReactNode }) {
  return (
    <main className="main-menu">
      <TopBar trail={<span className="crumb">Press Lab</span>}>{settings}</TopBar>
      <section>
        <h1>Choose a mode</h1>
        <div className="mode-grid">
          {modes.map(({ name, icon, image, description }, index) => {
            const available = name === 'Sandbox' || name === 'Campaign'
            return (
              <button key={name} disabled={!available} aria-label={name} aria-describedby={`mode-${index} soon-${index}`}
                onClick={() => available && enter(name)}>
                <img src={image} alt="" />
                <strong>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg>
                  {name}
                </strong>
                <span id={`mode-${index}`}>{description}</span>
                {!available && <em id={`soon-${index}`}>Coming soon</em>}
              </button>
            )
          })}
        </div>
      </section>
    </main>
  )
}
