import { pressSettings } from '../simulation/PressController'
import {
  isCrushable, iterationOptions, simulationSpeeds, substepOptions,
  type PressSimulation, type Specimen,
} from '../simulation/PressSimulation'

const specimenNames: Record<Specimen, string> = {
  ball: 'Rubber sphere',
  can: 'Aluminium can',
  block: 'Rigid block',
  empty: 'Empty bed',
}

const simulationSpeedLabels = { 1: '1×', 0.5: '½×', 0.25: '¼×' }

type Snapshot = ReturnType<PressSimulation['snapshot']>

interface Props {
  simulation?: PressSimulation
  readings?: Snapshot
  refresh: () => void
}

export function PressControls({ simulation, readings, refresh }: Props) {
  const { speed, force } = pressSettings
  const canControl = Boolean(simulation && readings)
  const specimen = readings?.specimen ?? 'ball'
  const isManual = !readings?.cycleActive
  const speedValue = readings?.speed ?? speed.initial
  const forceValue = readings?.maxForce ?? force.initial
  let action = specimen === 'can' ? 'Run can test' : 'Run ball test'
  if (readings?.canPauseOrResume) action = readings.paused ? 'Resume' : 'Pause'
  else if (readings?.phase === 'Complete') action = 'Run again'

  return (
    <aside className="controls" aria-label="Press controls">
      <section className="control-section">
        <h2>Workpiece</h2>
        <select aria-label="Workpiece" value={specimen} disabled={!canControl}
          onChange={(event) => {
            simulation?.reset(event.currentTarget.value as Specimen)
            refresh()
          }}>
          {Object.entries(specimenNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        {(isCrushable(specimen) || readings?.canPauseOrResume) && (
          <button className="run-button" type="button" disabled={!canControl}
            onClick={() => { simulation?.toggleRun(); refresh() }}>
            <span className={action === 'Pause' ? 'icon-pause' : 'icon-play'} aria-hidden="true" />
            {action}
          </button>
        )}
      </section>

      <section className="control-section">
        <h2>Press control</h2>
        <div className="press-buttons">
          <button className="lower-button" type="button" disabled={!canControl || readings?.atBottom}
            aria-pressed={isManual && readings?.command === 'lower'} onClick={() => { simulation?.move('lower'); refresh() }}>
            <span aria-hidden="true">↓</span> Lower
          </button>
          <button type="button" disabled={!canControl || readings?.atTop}
            aria-pressed={isManual && readings?.command === 'raise'} onClick={() => { simulation?.move('raise'); refresh() }}>
            <span aria-hidden="true">↑</span> Raise
          </button>
          <button type="button" disabled={!canControl || (isManual && readings?.command === 'stop')}
            onClick={() => { simulation?.move('stop'); refresh() }}>
            <span className="icon-stop" aria-hidden="true" /> Stop
          </button>
          <button type="button" disabled={!canControl} onClick={() => { simulation?.reset(); refresh() }}>
            <span aria-hidden="true">↺</span> Reset
          </button>
        </div>
      </section>

      <section className="control-section" aria-labelledby="simulation-heading">
        <h2 id="simulation-heading">Simulation</h2>
        <div className="simulation-speeds" role="group" aria-label="Simulation speed">
          {simulationSpeeds.map((rate) => (
            <button key={rate} type="button" disabled={!canControl}
              aria-pressed={(readings?.simulationSpeed ?? 1) === rate}
              onClick={() => { simulation?.setSimulationSpeed(rate); refresh() }}>
              {simulationSpeedLabels[rate]}
            </button>
          ))}
        </div>
      </section>

      <section className="control-section sliders" aria-label="Actuator settings">
        <label>
          <span>Travel speed <output>{speedValue.toFixed(2)} m/s</output></span>
          <input type="range" aria-label="Travel speed" min={speed.min} max={speed.max} step={speed.step} value={speedValue}
            disabled={!canControl} onChange={(event) => { simulation?.setSpeed(event.currentTarget.valueAsNumber); refresh() }} />
        </label>
        <label>
          <span>Maximum force <output>{forceValue.toLocaleString('en-US')} N</output></span>
          <input type="range" aria-label="Maximum force" min={force.min} max={force.max} step={force.step} value={forceValue}
            disabled={!canControl} onChange={(event) => { simulation?.setMaxForce(event.currentTarget.valueAsNumber); refresh() }} />
        </label>
      </section>

      <details className="control-section physics-settings">
        <summary>Physics settings</summary>
        <div>
          <label>
            Substeps per tick
            <select value={readings?.substeps ?? substepOptions[0]} disabled={!canControl}
              onChange={(event) => {
                simulation?.setSubsteps(Number(event.currentTarget.value) as typeof substepOptions[number])
                refresh()
              }}>
              {substepOptions.map((count) => <option key={count}>{count}</option>)}
            </select>
          </label>
          <label>
            Solver iterations
            <select value={readings?.solverIterations ?? iterationOptions[0]} disabled={!canControl}
              onChange={(event) => {
                simulation?.setSolverIterations(Number(event.currentTarget.value) as typeof iterationOptions[number])
                refresh()
              }}>
              {iterationOptions.map((count) => <option key={count}>{count}</option>)}
            </select>
          </label>
        </div>
      </details>

      {readings?.contactLoad !== undefined && (
        <dl className="load-reading">
          <dt>Measured plate load</dt>
          <dd><span>{Math.round(readings.contactLoad).toLocaleString('en-US')}</span> <small>N</small></dd>
        </dl>
      )}
    </aside>
  )
}
