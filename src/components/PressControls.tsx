import { useCallback, useEffect, useRef, type ButtonHTMLAttributes } from 'react'
import { pressSettings, type PressCommand } from '../simulation/PressController'
import type { PressSimulation } from '../simulation/PressSimulation'

type Snapshot = ReturnType<PressSimulation['snapshot']>
type Direction = Exclude<PressCommand, 'stop'>
type Hold = { direction: Direction; button: HTMLButtonElement; input: number | string }

interface Props {
  simulation?: PressSimulation
  readings?: Snapshot
  refresh: () => void
  toggleRun: () => void
  reset: () => void
}

export function PressControls({ simulation, readings, refresh, toggleRun, reset }: Props) {
  const hold = useRef<Hold>(null)
  const { speed, force } = pressSettings
  const canControl = Boolean(simulation && readings && !readings.placing)
  const isManual = !readings?.cycleActive
  const speedValue = readings?.speed ?? speed.initial
  const forceValue = readings?.maxForce ?? force.initial
  const canRun = readings?.canPauseOrResume || ((readings?.workpieceCount ?? 0) > 0 && readings?.atTop)
  let action = 'Run experiment'
  if (readings?.canPauseOrResume) action = readings.paused ? 'Resume' : 'Pause'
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

  const startHold = useCallback((direction: Direction, button: HTMLButtonElement, input: Hold['input']) => {
    // A new press of the other direction takes over; its release or the old one's no longer matters.
    if (!simulation || simulation.placement || hold.current?.direction === direction
      || (direction === 'lower' ? simulation.press.atBottom : simulation.press.atTop)) return

    hold.current = { direction, button, input }
    simulation.move(direction)
    if (simulation.paused) simulation.toggleRun()
    refresh()
  }, [simulation, refresh])

  // Hold ArrowDown or ArrowUp anywhere to lower or raise, like holding the buttons.
  const lowerButton = useRef<HTMLButtonElement>(null)
  const raiseButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const keys: Record<string, [Direction, typeof lowerButton]> = {
      ArrowDown: ['lower', lowerButton], ArrowUp: ['raise', raiseButton],
    }
    function onKeyDown(event: KeyboardEvent) {
      const binding = keys[event.key]
      const target = event.target
      if (!binding || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      // Sliders and text fields use the arrow keys themselves.
      if (target instanceof HTMLElement && target.closest('input, select, textarea, [contenteditable="true"]')) return
      const [direction, button] = binding
      if (!button.current || button.current.disabled) return
      event.preventDefault()
      if (!event.repeat) startHold(direction, button.current, event.key)
    }
    function onKeyUp(event: KeyboardEvent) {
      if (keys[event.key]) endHold(undefined, event.key)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [startHold, endHold])

  function holdButton(direction: Direction): ButtonHTMLAttributes<HTMLButtonElement> {
    return {
      onPointerDown(event) {
        // A second finger counts too, so both buttons can be held at once.
        if (event.button !== 0) return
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
    <section className="control-section press-control" aria-labelledby="press-control-title">
      <h2 id="press-control-title">Press control</h2>
      <div className="press-actions">
        <button className="run-button" type="button" disabled={!canControl || !canRun} onClick={toggleRun}>
          <span className={action === 'Pause' ? 'icon-pause' : 'icon-play'} aria-hidden="true" />
          {action}
        </button>
        <button className="secondary-button reset-button" type="button" disabled={!simulation}
          onClick={() => { hold.current = null; reset() }}>
          <span aria-hidden="true">↺</span> Reset
        </button>
        <div className="action-row press-buttons">
          <button ref={lowerButton} className="secondary-button lower-button hold-button" type="button"
            aria-keyshortcuts="ArrowDown" title="Hold to lower (↓ key)" disabled={!canControl || readings?.atBottom}
            data-active={isManual && readings?.command === 'lower'} {...holdButton('lower')}>
            <span aria-hidden="true">↓</span> Lower
          </button>
          <button ref={raiseButton} className="secondary-button hold-button" type="button"
            aria-keyshortcuts="ArrowUp" title="Hold to raise (↑ key)" disabled={!canControl || readings?.atTop}
            data-active={isManual && readings?.command === 'raise'} {...holdButton('raise')}>
            <span aria-hidden="true">↑</span> Raise
          </button>
        </div>
      </div>
      <div className="sliders" aria-label="Actuator settings">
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
      </div>
    </section>
  )
}
