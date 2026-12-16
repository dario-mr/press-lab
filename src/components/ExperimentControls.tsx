import { useState } from 'react'
import { defaultWorkpiece, workpieceCatalogue, type WorkpieceId } from '../objects/workpieceDefinitions'
import type { Placement } from '../simulation/placement'
import type { PressSimulation } from '../simulation/PressSimulation'

export function ExperimentControls({ simulation, readings, refresh }: {
  simulation?: PressSimulation
  readings?: ReturnType<PressSimulation['snapshot']>
  refresh: () => void
}) {
  const [selected, setSelected] = useState<WorkpieceId>(defaultWorkpiece.id)
  const [placementError, setPlacementError] = useState(false)
  const items = Array.from(simulation?.workpieces.values() ?? [])
  const canSpawn = Boolean(readings?.canSpawn)

  function add(placement?: Placement) {
    if (!simulation) return
    const instance = simulation.spawn(selected, placement)
    setPlacementError(!instance)
    refresh()
  }

  return (
    <section className="control-section experiment-controls" aria-label="Build experiment">
      <h2>Build experiment</h2>
      <select aria-label="Workpiece to add" value={selected} disabled={!simulation}
        onChange={(event) => {
          const definition = workpieceCatalogue.find(({ id }) => id === event.currentTarget.value)
          if (definition) setSelected(definition.id)
          setPlacementError(false)
        }}>
        {workpieceCatalogue.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
      <div className="press-buttons">
        <button type="button" disabled={!canSpawn} onClick={() => add()}>Add beside</button>
        <button type="button" disabled={!simulation || items.length === 0} onClick={() => {
          simulation?.clear()
          setPlacementError(false)
          refresh()
        }}>Clear</button>
      </div>
      {!canSpawn && simulation && <p className="experiment-hint">Open the press fully to add workpieces.</p>}
      {placementError && canSpawn && (
        <p className="experiment-hint" role="status">No room for that workpiece here.</p>
      )}
      <ul className="experiment-objects" aria-label="Active workpieces">
        {items.map((item, index) => {
          const label = `${item.definition.name} ${index + 1}`
          return (
            <li key={item.id}>
              <span>{label}{item.fragments && ` · ${item.fragments.length} fragments`}</span>
              <div className="press-buttons">
                <button type="button" aria-label={`Stack on ${label}`} disabled={!canSpawn}
                  onClick={() => add({ stackOn: item.id })}>Stack here</button>
                <button type="button" aria-label={`Remove ${label}`} onClick={() => {
                  simulation?.remove(item.id)
                  setPlacementError(false)
                  refresh()
                }}>Remove</button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
