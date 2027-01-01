import type { ReactNode } from 'react'
import sandbox from '../presets/last-one-standing.jpg'
import campaign from '../presets/save-the-egg.jpg'
import build from '../presets/great-wall.jpg'
import shift from '../presets/disco-inferno.jpg'
import { TopBar } from './TopBar'

export type GameMode = 'Sandbox' | 'Campaign'

const modes = [
  { name: 'Sandbox', image: sandbox, description: 'Pick any object. Crush it your way.' },
  { name: 'Campaign', image: campaign, description: 'Beat challenges and earn stars.' },
  { name: 'Build Mode', image: build, description: 'Build a shelter. Test it under load.' },
  { name: 'Night Shift', image: shift, description: 'Race the clock. Three mistakes end the shift.' },
] as const

export function MainMenu({ enter, settings }: { enter: (mode: GameMode) => void; settings: ReactNode }) {
  return (
    <main className="main-menu">
      <TopBar trail={<span className="crumb">Press Lab</span>}>{settings}</TopBar>
      <section>
        <h1>Choose a mode</h1>
        <div className="mode-grid">
          {modes.map(({ name, image, description }, index) => {
            const available = name === 'Sandbox' || name === 'Campaign'
            return (
              <button key={name} disabled={!available} aria-label={name} aria-describedby={`mode-${index} soon-${index}`}
                onClick={() => available && enter(name)}>
                <img src={image} alt="" />
                <strong>{name}</strong>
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
