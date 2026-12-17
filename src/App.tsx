import { init } from '@dimforge/rapier3d-compat'
import { useCallback, useEffect, useRef, useState } from 'react'
import { soundEngine } from './audio/SoundEngine'
import { ObjectCatalogue, useCatalogueThumbnails } from './components/ObjectCatalogue'
import { PressControls } from './components/PressControls'
import { SelectionPanel } from './components/SelectionPanel'
import type { GizmoMode, SandboxInteraction } from './components/SandboxInteraction'
import { Workshop } from './components/Workshop'
import { PressSimulation } from './simulation/PressSimulation'

export default function App() {
  const [simulation, setSimulation] = useState<PressSimulation>()
  const [readings, setReadings] = useState<ReturnType<PressSimulation['snapshot']>>()
  const [error, setError] = useState(false)
  const [selectedId, setSelectedId] = useState<number>()
  const [mode, setMode] = useState<GizmoMode>('translate')
  const interaction = useRef<SandboxInteraction>(null)
  const { images, availableAssets } = useCatalogueThumbnails()
  const selected = selectedId === undefined ? undefined : simulation?.workpieces.get(selectedId)
  const canResize = Boolean(selected?.canResize)

  useEffect(() => {
    let disposed = false
    let trial: PressSimulation | undefined
    let interval: number | undefined
    init().then(() => {
      if (disposed) return
      trial = new PressSimulation('empty')
      setSimulation(trial)
      setReadings(trial.snapshot())
      interval = window.setInterval(() => {
        if (trial) setReadings(trial.snapshot())
      }, 120)
    }).catch(() => {
      if (!disposed) setError(true)
    })
    return () => {
      disposed = true
      window.clearInterval(interval)
      trial?.dispose()
    }
  }, [])

  useEffect(() => {
    const unlock = () => soundEngine.unlock()
    // A hidden tab stops rendering, so suspend rather than leave the motor droning.
    const visibility = () => document.hidden ? soundEngine.suspend() : soundEngine.unlock()
    window.addEventListener('pointerdown', unlock, true)
    window.addEventListener('keydown', unlock, true)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('pointerdown', unlock, true)
      window.removeEventListener('keydown', unlock, true)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])

  const refresh = useCallback(() => {
    if (simulation) setReadings(simulation.snapshot())
  }, [simulation])

  const select = useCallback((id?: number) => {
    setSelectedId(id)
    setMode('translate')
  }, [])

  function deselect() {
    interaction.current?.cancel()
    interaction.current?.select()
  }

  const remove = useCallback(() => {
    if (selectedId === undefined || !simulation?.canSpawn || !simulation.remove(selectedId)) return
    interaction.current?.select()
    refresh()
  }, [selectedId, simulation, refresh])

  const toggleRun = useCallback(() => {
    simulation?.toggleRun()
    refresh()
  }, [simulation, refresh])

  function reset() {
    interaction.current?.cancel()
    interaction.current?.select()
    simulation?.resetExperiment()
    refresh()
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing
        || document.activeElement?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return
      const sandbox = interaction.current
      const key = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && !event.altKey && key === 'd') {
        event.preventDefault()
        if (!event.repeat) sandbox?.duplicate()
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
      if (key === 'escape') {
        if (!sandbox?.cancel()) sandbox?.select()
      } else if (key === ' ' && !(event.target instanceof HTMLElement && event.target.closest('button, a'))) {
        if (!sandbox?.busy && readings?.canPauseOrResume) {
          event.preventDefault()
          toggleRun()
        }
      } else if (selectedId !== undefined && !sandbox?.busy) {
        if (key === 'delete' || key === 'backspace') {
          event.preventDefault()
          remove()
        } else if ((key === 'g' || key === 'r') && simulation?.canSpawn) {
          setMode(key === 'g' ? 'translate' : 'rotate')
        } else if (key === 's' && simulation?.canSpawn && canResize) {
          setMode('scale')
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canResize, readings?.canPauseOrResume, remove, selectedId, simulation, toggleRun])

  return (
    <main className="lab">
      <header className="intro">
        <h1 className="brand"><span className="press-mark" aria-hidden="true" />Press Lab</h1>
      </header>

      <div className="workbench">
        <div className="workbench-sidebar">
          <ObjectCatalogue images={images} enabled={Boolean(readings?.canSpawn || readings?.placing)} availableAssets={availableAssets} start={(id, event) => {
            interaction.current?.startCatalogue(id, event && { id: event.pointerId, element: event.currentTarget })
          }} />
          <SelectionPanel selected={selected} thumbnail={selected && images?.get(selected.definition.id)}
            canEdit={Boolean(readings?.canSpawn)} canResize={canResize} mode={mode} setMode={setMode}
            duplicate={() => interaction.current?.duplicate()} remove={remove} deselect={deselect} />

          <PressControls simulation={simulation} readings={readings} refresh={refresh} toggleRun={toggleRun} reset={reset} />
        </div>

        <section className="stage" aria-label="Compression test" onContextMenu={(event) => event.preventDefault()}>
          <div className="viewport" aria-label="Interactive 3D hydraulic press">
            {simulation
              ? <Workshop simulation={simulation} interaction={interaction} selectedId={selected?.id} select={select}
                  refresh={refresh} mode={mode} />
              : <div className="viewport-message" role={error ? 'alert' : 'status'}>
                {error ? 'The physics engine could not start.' : 'Starting physics engine…'}
              </div>}
          </div>
          {interaction.current?.placingNew && readings?.placing && (
            <p className="viewport-hint">Place in the scene · Esc to cancel</p>
          )}
        </section>
      </div>
    </main>
  )
}
