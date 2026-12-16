import { init } from '@dimforge/rapier3d-compat'
import { useCallback, useEffect, useState } from 'react'
import { PlacementControls, type PlacementEdit, type PlacementMode } from './components/PlacementControls'
import { workpieceCatalogue, type WorkpieceId, type WorkpiecePose } from './objects/workpieceDefinitions'
import { PressControls } from './components/PressControls'
import { Workshop } from './components/Workshop'
import { PressSimulation } from './simulation/PressSimulation'

export default function App() {
  const [simulation, setSimulation] = useState<PressSimulation>()
  const [readings, setReadings] = useState<ReturnType<PressSimulation['snapshot']>>()
  const [error, setError] = useState(false)
  const [selectedId, setSelectedId] = useState<number>()
  const [editing, setEditing] = useState<PlacementEdit>()
  const selected = selectedId === undefined ? undefined : simulation?.workpieces.get(selectedId)
  const selectedDefinition = selected && workpieceCatalogue.find(({ id }) => id === selected.definition.id)
  const edit = editing && simulation?.placement === editing.draft ? editing : undefined
  const valid = Boolean(edit && simulation?.validateDraft(edit.draft, edit.pose))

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

  const refresh = useCallback(() => {
    if (simulation) setReadings(simulation.snapshot())
  }, [simulation])

  const begin = useCallback((target: number | WorkpieceId, at?: { x: number; z: number }, orientation?: WorkpiecePose['orientation']) => {
    const draft = simulation?.beginPlacement(target, at, orientation)
    if (!draft) return
    setEditing({ draft, pose: draft.initialPose, mode: 'translate' })
    refresh()
  }, [simulation, refresh])

  const update = useCallback((pose: WorkpiecePose) => {
    setEditing((current) => current && { ...current, pose })
  }, [])

  const cancel = useCallback(() => {
    if (!edit) return
    simulation?.cancelPlacement(edit.draft)
    setEditing(undefined)
    refresh()
  }, [edit, simulation, refresh])

  useEffect(() => {
    if (!edit) return
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') cancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [edit, cancel])

  function setMode(mode: PlacementMode) {
    setEditing((current) => current && { ...current, mode })
  }

  function apply() {
    if (!edit) return
    const instance = simulation?.applyPlacement(edit.draft, edit.pose)
    if (!instance) return
    setSelectedId(instance.id)
    setEditing(undefined)
    refresh()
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
              ? <Workshop simulation={simulation} selectedId={selected?.id} select={setSelectedId}
                  edit={edit} valid={valid} update={update} drop={begin} />
              : <div className="viewport-message" role={error ? 'alert' : 'status'}>
                {error ? 'The physics engine could not start.' : 'Starting physics engine…'}
              </div>}
          </div>
          {selected && !edit && (
            <div className="selected-workpiece">
              <strong>{selected.definition.name}</strong>
              {selected.lifecycle === 'active' && (
                <button type="button" disabled={!readings?.canSpawn} onClick={() => begin(selected.id)}>Edit placement</button>
              )}
              <button type="button" disabled={!readings?.canSpawn || !selectedDefinition} onClick={() => {
                if (selectedDefinition) begin(selectedDefinition.id, undefined, selected.pose?.orientation)
              }}>Duplicate</button>
              <button type="button" onClick={() => { simulation?.remove(selected.id); refresh() }}>Delete</button>
            </div>
          )}
        </section>

        <PressControls simulation={simulation} readings={readings} refresh={refresh}
          selected={selected} select={setSelectedId} begin={begin}
          editor={edit && <PlacementControls edit={edit} valid={valid} update={update} setMode={setMode}
            align={() => { if (simulation) update(simulation.alignDraft(edit.draft, edit.pose)) }}
            apply={apply} cancel={cancel} />} />
      </div>
    </main>
  )
}
