import { init } from '@dimforge/rapier3d-compat'
import { useCallback, useEffect, useState } from 'react'
import { PressControls } from './components/PressControls'
import { Workshop } from './components/Workshop'
import { PressSimulation } from './simulation/PressSimulation'

export default function App() {
  const [simulation, setSimulation] = useState<PressSimulation>()
  const [readings, setReadings] = useState<ReturnType<PressSimulation['snapshot']>>()
  const [error, setError] = useState(false)

  useEffect(() => {
    let disposed = false
    let trial: PressSimulation | undefined
    let interval: number | undefined

    init().then(() => {
      if (disposed) return
      trial = new PressSimulation()
      setSimulation(trial)
      setReadings(trial.snapshot())
      interval = window.setInterval(() => {
        if (trial) setReadings(trial.snapshot())
      }, 150)
    }).catch(() => {
      if (!disposed) setError(true)
    })

    return () => {
      disposed = true
      window.clearInterval(interval)
      trial?.dispose()
    }
  }, [])

  const specimen = readings?.specimen ?? 'ball'

  const refresh = useCallback(() => {
    if (simulation) setReadings(simulation.snapshot())
  }, [simulation])

  return (
    <main className="lab">
      <header className="intro">
        <div>
          <h2 className="brand"><span className="press-mark" aria-hidden="true" />Press Lab</h2>
        </div>
      </header>

      <div className="workbench">
        <section className="stage" aria-label="Compression test">
          <div className="viewport" aria-label="Interactive 3D hydraulic press">
            {simulation
              ? <Workshop simulation={simulation} specimen={specimen} />
              : <div className="viewport-message" role={error ? 'alert' : 'status'}>
                {error ? 'The physics engine could not start.' : 'Starting physics engine…'}
              </div>}
          </div>
        </section>

        <PressControls simulation={simulation} readings={readings} refresh={refresh} />
      </div>
    </main>
  )
}
