import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import type { PressSimulation } from '../simulation/PressSimulation'
import { fixedStep } from '../simulation/rig.mjs'
import { saveReplayPreferences } from './replayPreferences'
import { simulationSpeeds } from '../simulation/SimulationClock'
import { tooltip } from './Tooltip'

type Snapshot = ReturnType<PressSimulation['snapshot']>
type Props = {
  simulation: PressSimulation
  timeline: NonNullable<Snapshot['timeline']>
  speed: Snapshot['simulationSpeed']
  /** Whether it replays a lost challenge. */
  failed: boolean
  refresh: () => void
}

const seconds = (step: number, precision = 3) => (step * fixedStep).toFixed(precision)

// Switching between the grid and fixed positioning changes the containing block.
// Measure both layouts in viewport coordinates and animate the live canvas between them.
function frameBounds(stage: HTMLElement) {
  const { top, left, width, height } = stage.getBoundingClientRect()
  const { borderRadius, borderWidth } = getComputedStyle(stage)
  return { position: 'fixed', zIndex: '20', top: top + 'px', left: left + 'px',
    width: width + 'px', height: height + 'px', borderRadius, borderWidth }
}

export function ReplayControls({ simulation, timeline, speed, failed, refresh }: Props) {
  const [hidden, setHidden] = useState(false)
  const controls = useRef<HTMLElement>(null)
  const previous = useRef<ReturnType<typeof frameBounds> | null>(null)

  function setFullscreen(value: boolean) {
    const stage = controls.current?.parentElement
    if (stage && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      previous.current = frameBounds(stage)
    }
    setHidden(value)
  }

  useLayoutEffect(() => {
    const stage = controls.current?.parentElement
    if (!stage || !previous.current) return
    const from = previous.current
    previous.current = null
    const motion = stage.animate([from, frameBounds(stage)], {
      duration: 300, easing: 'cubic-bezier(.4, 0, .2, 1)',
    })
    return () => motion.cancel()
  }, [hidden])

  const { position, duration, target, contact, decisive, paused, autoSlow, follow } = timeline
  const fracture = decisive ?? timeline.fracture
  const cursor = target ?? position
  const percent = (step: number) => `${100 * step / Math.max(1, duration)}%`
  const markers = [
    { name: 'Contact', step: contact, key: 'C' },
    { name: failed ? 'Failure' : 'Fracture', step: fracture, key: 'F' },
  ]

  function seek(step: number) {
    simulation.seekReplay(step)
    refresh()
  }

  function configure(options: Parameters<PressSimulation['configureReplay']>[0]) {
    simulation.configureReplay(options)
    refresh()
  }

  function exitReplay() {
    simulation.stopReplay()
    refresh()
  }

  // Snap in screen pixels so the capture distance stays consistent across recording lengths.
  // Frame buttons and keyboard navigation always bypass snapping.
  function scrub(event: PointerEvent<HTMLInputElement>) {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - left
    let tick = Math.round(x / width * duration)
    let nearest = event.pointerType === 'touch' ? 16 : 10
    for (const { step } of markers) {
      if (step === undefined || step === 0 || !duration) continue
      const distance = Math.abs(x - width * step / duration)
      if (distance < nearest && x > 2 && x < width - 2) {
        nearest = distance
        tick = step
      }
    }
    seek(tick)
  }

  useEffect(() => {
    const reveal = () => setFullscreen(false)
    function doubleClick(event: MouseEvent) {
      // Consume the gesture before the canvas can also focus the clicked object.
      event.stopPropagation()
      reveal()
    }
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        document.querySelector('dialog[open], [popover=auto]:popover-open')) return
      const name = event.key.toLowerCase()
      if (event.target instanceof HTMLElement && event.target.closest('select, textarea, input:not([type=range]), [contenteditable=true]')) return
      if (event.repeat && !['arrowleft', 'arrowright'].includes(name)) return
      switch (name) {
        case 'escape': if (hidden) reveal(); else exitReplay(); break
        case 'h': setFullscreen(!hidden); break
        case ' ': configure({ paused: !paused }); break
        case 'arrowleft': seek(cursor - 1); break
        case 'arrowright': seek(cursor + 1); break
        case 'c': if (contact !== undefined) seek(contact); break
        case 'f': if (fracture !== undefined) seek(fracture); break
        default: return
      }
      event.preventDefault()
    }
    if (hidden) window.addEventListener('dblclick', doubleClick, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('dblclick', doubleClick, true)
      window.removeEventListener('keydown', key, true)
    }
  })

  const playLabel = paused ? 'Play' : 'Pause'
  const camera = follow ? 'Follow fragment' : 'Free camera'
  // Keep the labels on separate sides of the midpoint even for simultaneous events.
  const split = contact !== undefined && fracture !== undefined
    ? `clamp(34px, ${percent((contact + fracture) / 2)}, 100% - 34px)` : undefined

  return (
    <section ref={controls} className="press-control replay-control" aria-label="Replay controls" inert={hidden}>
      <div className="replay-track">
        <output {...tooltip(target === undefined ? undefined : 'Seeking')}>{seconds(cursor, paused ? 3 : 2)}</output>
        <div className="replay-rail">
          <div className="replay-progress" style={{ width: percent(cursor) }} />
          {markers.map(({ name, step, key }, index) => {
            if (step === undefined) return null
            const at = percent(step)
            const label = !split ? at : index ? `max(${at}, ${split} + 34px)` : `min(${at}, ${split} - 34px)`
            return <div key={name}>
              <span className="replay-tick" style={{ left: at }} />
              <button className="replay-marker" style={{ left: label }} aria-current={cursor === step ? 'time' : undefined}
                {...tooltip(`${name} · ${seconds(step)} s (${key})`)} onClick={() => seek(step)}>{name}</button>
            </div>
          })}
          <span className="replay-thumb" style={{ left: percent(cursor) }} />
          <input type="range" min={0} max={duration} value={cursor} aria-label="Replay timeline"
            aria-busy={target !== undefined} aria-valuetext={`Frame ${cursor} of ${duration}`}
            onPointerDown={event => {
              if (event.button !== 0 || !event.isPrimary) return
              event.preventDefault()
              event.currentTarget.setPointerCapture(event.pointerId)
              scrub(event)
            }}
            onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event) }}
            onChange={event => seek(event.currentTarget.valueAsNumber)} />
        </div>
        <span>{seconds(duration, 2)} s</span>
      </div>
      <div className="replay-actions">
        <div>
          <label className="replay-choice" {...tooltip('Playback speed')} data-active={autoSlow}>
            {autoSlow ? <>Auto<span className="replay-wide"> slow</span></> : `${speed}×`}
            <select aria-label="Playback speed" value={autoSlow ? 'auto' : speed} onChange={event => {
              const rate = simulationSpeeds.find(rate => String(rate) === event.target.value) ?? 'auto'
              saveReplayPreferences({ rate })
              if (rate !== 'auto') simulation.setSimulationSpeed(rate)
              configure({ autoSlow: rate === 'auto' })
              event.currentTarget.blur()
            }}>
              {simulationSpeeds.map(rate => <option key={rate} value={rate}>{rate}×</option>)}
              <option value="auto">Auto slow</option>
            </select>
          </label>
          {fracture !== undefined && <label className="replay-choice" {...tooltip(camera)} data-active={follow}>
            <svg viewBox="0 0 24 24"><rect x="2" y="6" width="14" height="12" rx="3" /><path d="M16 10l6-3v10l-6-3z" /></svg>
            <span className="replay-wide">{camera}</span>
            <select aria-label="Replay camera" value={camera} onChange={event => {
              const follow = event.target.value === 'Follow fragment'
              saveReplayPreferences({ follow })
              configure({ follow })
              event.currentTarget.blur()
            }}>
              <option>Free camera</option><option>Follow fragment</option>
            </select>
          </label>}
        </div>
        <div className="replay-transport">
          <button aria-label="Previous frame" {...tooltip('Previous frame (←)')} disabled={!cursor} onClick={() => seek(cursor - 1)}>
            <svg viewBox="0 0 24 24"><path d="M4 5h2v14H4zm15 0v14L8 12z" /></svg>
          </button>
          <button className="replay-play" aria-label={playLabel} {...tooltip(`${playLabel} (Space)`)} onClick={() => configure({ paused: !paused })}>
            <svg viewBox="0 0 24 24"><path d={paused ? 'M6 4v16l14-8z' : 'M5 4h5v16H5zM14 4h5v16h-5z'} /></svg>
          </button>
          <button aria-label="Next frame" {...tooltip('Next frame (→)')} disabled={cursor >= duration} onClick={() => seek(cursor + 1)}>
            <svg viewBox="0 0 24 24"><path d="M18 5h2v14h-2zM5 5v14l11-7z" /></svg>
          </button>
        </div>
        <div>
          <button aria-label="Hide controls" {...tooltip('Hide controls (H) · Double-click or press Esc to return')}
            onClick={event => { event.stopPropagation(); setFullscreen(true) }}>
            <svg viewBox="0 0 24 24"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5" /></svg>
          </button>
          <span className="press-separator" />
          <button aria-label="Exit replay" {...tooltip('Exit replay (Esc)')} onClick={exitReplay}>
            <span className="replay-wide">Exit replay</span>
            <svg viewBox="0 0 24 24"><path d="M6 6l12 12M6 18L18 6" /></svg>
          </button>
        </div>
      </div>
    </section>
  )
}
