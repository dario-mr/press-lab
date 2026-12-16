import { useCallback, useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { pressSettings, type PressCommand } from '../simulation/PressController'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { defaultWorkpiece, findWorkpiece, workpieceCatalogue, type WorkpieceId, type WorkpiecePose } from '../objects/workpieceDefinitions'
import type { PressSimulation } from '../simulation/PressSimulation'
import { ExperimentControls } from './ExperimentControls'

type Snapshot = ReturnType<PressSimulation['snapshot']>
type Direction = Exclude<PressCommand, 'stop'>
type Hold = { direction: Direction; button: HTMLButtonElement; input: number | string }

interface Props {
  simulation?: PressSimulation
  readings?: Snapshot
  refresh: () => void
  selected?: WorkpieceInstance
  select: (id: number) => void
  begin: (item: number | WorkpieceId, at?: { x: number; z: number }, orientation?: WorkpiecePose['orientation']) => void
  editor?: ReactNode
}

export function PressControls({ simulation, readings, refresh, selected, select, begin, editor }: Props) {
  const hold = useRef<Hold>(null)
  const { speed, force } = pressSettings
  const canControl = Boolean(simulation && readings && !readings.placing)
  const experiment = Boolean(readings?.experiment)
  const specimen = experiment ? 'empty' : readings?.specimen ?? defaultWorkpiece.id
  const isManual = !readings?.cycleActive
  const speedValue = readings?.speed ?? speed.initial
  const forceValue = readings?.maxForce ?? force.initial
  const compression = readings?.compression
  const fragments = readings?.fragmentCount ?? 0
  const cycleLabel = experiment ? 'Run experiment' : findWorkpiece(specimen)?.press?.cycle?.label
  const canRun = experiment ? (readings?.workpieceCount ?? 0) > 0 && readings?.atTop : Boolean(cycleLabel)
  let action = cycleLabel ?? 'Run test'
  if (readings?.cycleActive) action = readings.paused ? 'Resume' : 'Pause'
  else if (readings?.phase === 'Complete') action = 'Run again'

  const endHold = useCallback((button?: HTMLButtonElement, input?: Hold['input']) => {
    const active = hold.current
    if (!active || (button && active.button !== button) || (input !== undefined && active.input !== input)) return

    hold.current = null
    if (simulation && !simulation.cycleActive && simulation.press.command === active.direction) {
      simulation.move('stop')
      refresh()
    }
  }, [simulation, refresh])

  useEffect(() => {
    function onBlur() { endHold() }
    function onVisibilityChange() {
      if (document.hidden) endHold()
    }
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [endHold])

  function startHold(direction: Direction, button: HTMLButtonElement, input: Hold['input']) {
    if (!simulation || simulation.placement || hold.current || (direction === 'lower' ? simulation.press.atBottom : simulation.press.atTop)) return

    hold.current = { direction, button, input }
    simulation.move(direction)
    if (simulation.paused) simulation.toggleRun()
    refresh()
  }

  function holdButton(direction: Direction): ButtonHTMLAttributes<HTMLButtonElement> {
    return {
      onPointerDown(event) {
        if (event.button !== 0 || !event.isPrimary) return
        event.currentTarget.setPointerCapture(event.pointerId)
        startHold(direction, event.currentTarget, event.pointerId)
      },
      onPointerUp: (event) => endHold(event.currentTarget, event.pointerId),
      onPointerCancel: (event) => endHold(event.currentTarget, event.pointerId),
      onLostPointerCapture: (event) => endHold(event.currentTarget, event.pointerId),
      onContextMenu: (event) => event.preventDefault(),
      onKeyDown(event) {
        if (event.key !== ' ' && event.key !== 'Enter') return
        event.preventDefault()
        if (!event.repeat) startHold(direction, event.currentTarget, event.key)
      },
      onKeyUp(event) {
        if (event.key !== ' ' && event.key !== 'Enter') return
        event.preventDefault()
        endHold(event.currentTarget, event.key)
      },
      onBlur: (event) => endHold(event.currentTarget),
    }
  }

  return (
    <aside className="controls" aria-label="Press controls">
      {editor}
      <section className="control-section">
        <h2>Workpiece</h2>
        <select aria-label="Workpiece" value={specimen} disabled={!canControl}
          onChange={(event) => {
            const definition = workpieceCatalogue.find(({ id }) => id === event.currentTarget.value)
            if (!definition) return
            hold.current = null
            simulation?.reset(definition.id)
            refresh()
          }}>
          {specimen === 'empty' && <option value="empty">Experiment</option>}
          {workpieceCatalogue.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
        <div className={experiment ? 'workpiece-actions experiment-actions' : 'workpiece-actions'}>
          <button className="run-button" type="button" disabled={!canControl || (isManual && (!canRun || readings?.command !== 'stop'))}
            onClick={() => { simulation?.toggleRun(); refresh() }}>
            <span className={action === 'Pause' ? 'icon-pause' : 'icon-play'} aria-hidden="true" />
            {action}
          </button>
          <button className="reset-button" type="button" disabled={!canControl}
            onClick={() => { hold.current = null; simulation?.reset(); refresh() }}>
            <span aria-hidden="true">↺</span> {experiment ? 'Reset experiment' : 'Reset'}
          </button>
        </div>
        <dl className="compression-reading">
          <dt>{fragments > 0 ? 'Fragments' : experiment ? 'Workpieces' : 'Compression'}</dt>
          <dd>{fragments > 0 ? fragments : experiment ? readings?.workpieceCount : compression === undefined ? '–' : `${compression.toFixed(1)}%`}</dd>
        </dl>
      </section>

      <section className="control-section">
        <h2>Press control</h2>
        <div className="press-buttons">
          <button className="lower-button hold-button" type="button" disabled={!canControl}
            aria-disabled={readings?.atBottom} aria-describedby="press-hold-help"
            data-active={isManual && readings?.command === 'lower'} {...holdButton('lower')}>
            <span aria-hidden="true">↓</span> Lower
          </button>
          <button className="raise-button hold-button" type="button" disabled={!canControl}
            aria-disabled={readings?.atTop} aria-describedby="press-hold-help"
            data-active={isManual && readings?.command === 'raise'} {...holdButton('raise')}>
            <span aria-hidden="true">↑</span> Raise
          </button>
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
      <ExperimentControls simulation={simulation} readings={readings} refresh={refresh}
        selectedItem={selected} select={select} begin={begin} />
    </aside>
  )
}
