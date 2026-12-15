import { init } from '@dimforge/rapier3d-compat'
import { useEffect, useState } from 'react'
import { PressControls } from './components/PressControls'
import { Workshop } from './components/Workshop'
import { PressSimulation } from './simulation/PressSimulation'

function Reading({ label, value, unit }: { label: string; value?: string; unit: string }) {
  return (
    <div className="reading">
      <dt>{label}</dt>
      <dd><span>{value ?? '–'}</span>{value !== undefined && <> <small>{unit}</small></>}</dd>
    </div>
  )
}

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

  const phase = readings?.phase
  const paused = readings?.paused ?? false
  const activePhase = phase === 'Ready' ? undefined : phase
  const status = paused ? (activePhase ? `Paused · ${activePhase}` : 'Paused') : activePhase
  const specimen = readings?.specimen ?? 'ball'

  function refresh() {
    if (simulation) setReadings(simulation.snapshot())
  }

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
            {status && (
              <div className="phase" role="status" data-active={Boolean(!paused &&
                (readings?.cycleActive || readings?.command === 'lower' || readings?.command === 'raise'))}>
                <span aria-hidden="true" />{status}
              </div>
            )}
          </div>

          <dl className="telemetry" aria-label="Live simulation statistics">
            <Reading label="Plate gap" value={readings?.gap.toFixed(2)} unit="m" />
            <Reading label="Object height" value={readings?.height?.toFixed(2)} unit="m" />
            <Reading label="Compression" value={readings?.compression?.toFixed(1)} unit="%" />
            <Reading label="Render rate" value={readings?.fps ? String(readings.fps) : undefined} unit="FPS" />
            <Reading label="Physics rate" value={readings ? String(readings.stepRate) : undefined} unit="Hz" />
            <Reading label="Solver per frame" value={readings?.solverMs.toFixed(1)} unit="ms" />
            <Reading label="Solver per step" value={readings?.solverStepMs?.toFixed(2)} unit="ms" />
          </dl>
        </section>

        <PressControls simulation={simulation} readings={readings} refresh={refresh} />
      </div>
    </main>
  )
}
