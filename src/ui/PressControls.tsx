import { useCallback, useEffect, useRef, type ButtonHTMLAttributes, type PointerEvent } from 'react'
import { replayPreferences } from './replayPreferences'
import { pressSettings, type PressCommand } from '../simulation/PressController'
import { bedFixtureIds, bedFixtures, type BedFixture } from '../simulation/bedFixtures'
import { pressHeadIds, pressHeads, type PressHead } from '../simulation/pressHeads'
import type { PressSimulation } from '../simulation/PressSimulation'
import { simulationSpeeds } from '../simulation/SimulationClock'
import { tooltip } from './Tooltip'

type Snapshot = ReturnType<PressSimulation['snapshot']>
type Direction = Exclude<PressCommand, 'stop'>
type Hold = { direction: Direction; button: HTMLButtonElement; input: number | string }

// Side profiles of each tool on the end of the ram.
const headIcons: Record<PressHead, string> = {
  flat: 'M8 0h4v4H8zM2 4h16v5H2z',
  point: 'M8 0h4v6H8zM6 6h8l-4 11z',
  wedge: 'M8 0h4v6H8zM3 6h14l-7 10z',
  cylinder: 'M8 0h4v14H8z',
}

// Side profiles of each fixture on the bed.
const fixtureIcons: Record<BedFixture, string> = {
  none: 'M1 12h18v4H1z',
  vblock: 'M2 6h5l3 4 3-4h5v10H2z',
  ring: 'M2 9a8 8 0 1 0 16 0a8 8 0 1 0-16 0zM6.3 9a3.7 3.7 0 1 1 7.4 0a3.7 3.7 0 1 1-7.4 0z',
  spikes: 'M1 13h18v3H1zM2 13l1.5-6L5 13zM8.5 13l1.5-6 1.5 6zM15 13l1.5-6 1.5 6z',
}

const playbackLabels = {
  1: ['Normal', '1×'],
  0.5: ['Slow', '½×'],
  0.25: ['Extra slow', '¼×'],
} as const

// A pointer drag hands control back to the press. Keyboard focus keeps native slider navigation.
const sliderProps = {
  onPointerUp: (event: PointerEvent<HTMLInputElement>) => event.currentTarget.blur(),
  onPointerCancel: (event: PointerEvent<HTMLInputElement>) => event.currentTarget.blur(),
}

interface Props {
  simulation?: PressSimulation
  readings?: Snapshot
  refresh: () => void
}

export function PressControls({ simulation, readings, refresh }: Props) {
  const hold = useRef<Hold>(null)
  const canControl = Boolean(simulation && readings && !readings.placing)
  const prediction = readings?.challenge?.prediction
  const awaitingPick = prediction && prediction.selected === undefined
  const canDrive = !awaitingPick && canControl && !readings?.replaying && !readings?.challenge?.result
  const blocked = awaitingPick ? 'Pick a layer first' : readings?.placing ? 'Finish placing the object first' : readings?.replaying ? 'Stop replay first' : undefined
  const rate = readings?.simulationSpeed ?? 1
  const [label, multiplier] = playbackLabels[rate]
  const endHold = useCallback((button?: HTMLButtonElement, input?: Hold['input']) => {
    const active = hold.current
    if (!active || (button && active.button !== button) || (input !== undefined && active.input !== input)) return

    hold.current = null
    if (simulation?.press.command === active.direction) {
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
    if (!simulation || simulation.placement || (hold.current?.direction === direction && simulation.press.command === direction)
      || (direction === 'lower' ? simulation.press.atBottom : simulation.press.atTop)) return

    hold.current = { direction, button, input }
    simulation.move(direction)
    refresh()
  }, [simulation, refresh])

  // Hold ArrowDown/S or ArrowUp/W anywhere to lower or raise, like holding the buttons.
  const lowerButton = useRef<HTMLButtonElement>(null)
  const raiseButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const keys: Record<string, [Direction, typeof lowerButton]> = {
      arrowdown: ['lower', lowerButton], arrowup: ['raise', raiseButton],
      s: ['lower', lowerButton], w: ['raise', raiseButton],
    }
    // Caps Lock sends capitals, and can change between a press and its release.
    function onKeyDown(event: KeyboardEvent) {
      const key = event.key.toLowerCase()
      const binding = keys[key]
      const target = event.target
      if (!binding || event.defaultPrevented || event.isComposing || document.querySelector('dialog[open], [popover=auto]:popover-open') || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      if (target instanceof HTMLElement && target.closest('input, select, textarea, [contenteditable="true"]')) return
      const [direction, button] = binding
      if (!button.current || button.current.disabled) return
      event.preventDefault()
      if (!event.repeat) startHold(direction, button.current, key)
    }
    function onKeyUp(event: KeyboardEvent) {
      const key = event.key.toLowerCase()
      if (keys[key]) endHold(undefined, key)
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
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        if (!event.repeat) startHold(direction, event.currentTarget, event.key)
      },
      onKeyUp(event) {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        endHold(event.currentTarget, event.key)
      },
      onBlur: (event) => endHold(event.currentTarget),
    }
  }

  return (
    <section className="control-section press-control" aria-label="Press control">
      <div className="press-actions" data-challenge={!!readings?.challenge}>
        <div className="action-row press-buttons">
          <button ref={lowerButton} className="secondary-button lower-button hold-button" type="button"
            aria-keyshortcuts="ArrowDown S" {...tooltip(blocked ?? (readings?.atBottom ? 'Already at the bottom' : 'Hold ↓ or S, or focus and hold Space or Enter'))} disabled={!canDrive || readings?.atBottom}
            data-active={readings?.command === 'lower'} {...holdButton('lower')}>
            <span aria-hidden="true">↓</span> Lower
          </button>
          <button ref={raiseButton} className="secondary-button hold-button" type="button"
            aria-keyshortcuts="ArrowUp W" {...tooltip(blocked ?? (readings?.atTop ? 'Already at the top' : 'Hold ↑ or W, or focus and hold Space or Enter'))} disabled={!canDrive || readings?.atTop}
            data-active={readings?.command === 'raise'} {...holdButton('raise')}>
            <span aria-hidden="true">↑</span> Raise
          </button>
        </div>
        {!readings?.challenge && <button className="secondary-button" type="button" disabled={!canDrive || readings?.atTop}
          aria-label="Reset press" {...tooltip(blocked ?? (readings?.atTop ? 'Press is already raised' : 'Raise the ram fully and keep the objects in place'))} onClick={() => {
            hold.current = null
            simulation?.resetPress()
            refresh()
          }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 4h14M12 20V9M6 14l6-6 6 6" />
          </svg>
        </button>}
        <span className="press-separator" aria-hidden="true" />
        {!readings?.challenge && <button className="secondary-button replay-launch" type="button" disabled={!readings?.canReplay}
          aria-label="Replay last crush"
          {...tooltip(readings?.canReplay
            ? 'Replay the last crush with slow motion and frame controls'
            : blocked ?? 'Lower the press from the top and stop it to replay a crush')} onClick={() => {
            simulation?.startReplay(replayPreferences.rate, replayPreferences.follow)
            refresh()
          }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4 10a8.5 8.5 0 1 1 1 7M4 4v6h6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M11 9v7l5-3.5z" fill="currentColor" />
          </svg>
          <span>Replay</span>
        </button>}
        <label className="playback-speed">
          <span>Playback <output>{multiplier}</output></span>
          <input type="range" {...sliderProps} aria-label="Playback speed" aria-valuetext={`${label} ${multiplier}`}
            min={0} max={simulationSpeeds.length - 1} step={1} value={simulationSpeeds.indexOf(rate)}
            disabled={!canControl} onChange={event => {
              simulation?.setSimulationSpeed(simulationSpeeds[event.currentTarget.valueAsNumber])
              refresh()
            }} />
        </label>
      </div>
    </section>
  )
}

export function PressSetup({ simulation, readings, refresh }: Props) {
  const { speed, force } = pressSettings
  const canControl = Boolean(simulation && readings && !readings.placing && !readings.replaying)
  const setupBlocked = readings?.placing ? 'Finish placement first' : readings?.replaying ? 'Stop replay first'
    : !readings?.canSpawn ? 'Wait for the press to stop' : undefined
  const speedValue = readings?.speed ?? speed.initial
  const forceValue = readings?.maxForce ?? force.initial

  return (
    <section className="press-setup" aria-labelledby="press-title">
      <h2 id="press-title">Press</h2>
      <div className="press-heads" role="group" aria-label="Press head">
        {pressHeadIds.map(id => {
          const reason = setupBlocked ?? (readings?.fittableHeads.includes(id) || readings?.head === id ? undefined : 'Something under the press leaves no room for this head')
          return <button key={id} className="secondary-button" type="button" aria-pressed={readings?.head === id}
            disabled={!canControl || !readings?.fittableHeads.includes(id)}
            {...tooltip(reason)} aria-description={reason ?? pressHeads[id].description}
            onClick={() => { simulation?.setHead(id); refresh() }}>
            <svg viewBox="0 0 20 18" aria-hidden="true"><path d={headIcons[id]} /></svg>
            {pressHeads[id].name}
          </button>
        })}
      </div>
      <div className="press-heads" role="group" aria-label="Bed fixture">
        {bedFixtureIds.map(id => {
          const reason = setupBlocked ?? (readings?.fittableFixtures.includes(id) || readings?.fixture === id ? undefined : 'Clear the middle of the bed to fit this fixture')
          return <button key={id} className="secondary-button" type="button" aria-pressed={readings?.fixture === id}
            disabled={!canControl || !readings?.fittableFixtures.includes(id)}
            {...tooltip(reason)} aria-description={reason ?? bedFixtures[id].description}
            onClick={() => { simulation?.setFixture(id); refresh() }}>
            <svg viewBox="0 0 20 18" aria-hidden="true"><path d={fixtureIcons[id]} /></svg>
            {bedFixtures[id].name}
          </button>
        })}
      </div>
      <div className="sliders" aria-label="Actuator settings">
        <label>
          <span>Ram speed <output>{speedValue.toFixed(2)} m/s</output></span>
          <input type="range" {...sliderProps} aria-label="Ram speed" min={speed.min} max={speed.max} step={speed.step} value={speedValue}
            disabled={!canControl} onChange={(event) => { simulation?.setSpeed(event.currentTarget.valueAsNumber); refresh() }} />
        </label>
        <label>
          <span>Force <output>{forceValue.toLocaleString('en-US')} N</output></span>
          <input type="range" {...sliderProps} aria-label="Force" min={force.min} max={force.max} step={force.step} value={forceValue}
            disabled={!canControl} onChange={(event) => { simulation?.setMaxForce(event.currentTarget.valueAsNumber); refresh() }} />
        </label>
      </div>
    </section>
  )
}
