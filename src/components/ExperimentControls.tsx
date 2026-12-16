import { useState } from 'react'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { defaultWorkpiece, workpieceCatalogue, type WorkpieceId, type WorkpiecePose } from '../objects/workpieceDefinitions'
import type { Placement } from '../simulation/placement'
import type { PressSimulation } from '../simulation/PressSimulation'
import { workpieceDragType } from './catalogueDrag'

export function ExperimentControls({ simulation, readings, refresh, selectedItem, select, begin }: {
  simulation?: PressSimulation
  readings?: ReturnType<PressSimulation['snapshot']>
  refresh: () => void
  selectedItem?: WorkpieceInstance
  select: (id: number) => void
  begin: (item: number | WorkpieceId, at?: { x: number; z: number }, orientation?: WorkpiecePose['orientation']) => void
}) {
  const [selected, setSelected] = useState<WorkpieceId>(defaultWorkpiece.id)
  const [placementError, setPlacementError] = useState(false)
  const items = Array.from(simulation?.workpieces.values() ?? [])
  const canSpawn = Boolean(readings?.canSpawn)
  const placing = Boolean(readings?.placing)

  function add(placement?: Placement) {
    if (!simulation) return
    const instance = simulation.spawn(selected, placement)
    setPlacementError(!instance)
    refresh()
  }

  return (
    <section className="control-section experiment-controls" aria-label="Build experiment">
      <h2>Build experiment</h2>
      <select aria-label="Workpiece to add" value={selected} disabled={!simulation || placing}
        onChange={(event) => {
          const definition = workpieceCatalogue.find(({ id }) => id === event.currentTarget.value)
          if (definition) setSelected(definition.id)
          setPlacementError(false)
        }}>
        {workpieceCatalogue.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
      <div className="press-buttons">
        <button type="button" disabled={!canSpawn} onClick={() => add()}>Add beside</button>
        <button type="button" disabled={!canSpawn} draggable={canSpawn} onClick={() => begin(selected)}
          title="Click or drag into the viewport"
          onDragStart={(event) => {
            event.dataTransfer.setData(workpieceDragType, selected)
            event.dataTransfer.effectAllowed = 'copy'
          }}>Place…</button>
        <button type="button" disabled={!simulation || placing || items.length === 0} onClick={() => {
          simulation?.clear()
          setPlacementError(false)
          refresh()
        }}>Clear</button>
      </div>
      {!canSpawn && !placing && simulation && <p className="experiment-hint">Open the press fully to add workpieces.</p>}
      {placementError && canSpawn && (
        <p className="experiment-hint" role="status">No room for that workpiece here.</p>
      )}
      <ul className="experiment-objects" aria-label="Active workpieces">
        {items.map((item, index) => {
          const label = `${item.definition.name} ${index + 1}`
          return (
            <li key={item.id}>
              <button type="button" className="workpiece-select" disabled={placing}
                aria-pressed={selectedItem?.id === item.id} onClick={() => select(item.id)}>
                {label}{item.fragments && ` · ${item.fragments.length} fragments`}
              </button>
              <div className="press-buttons">
                <button type="button" aria-label={`Stack on ${label}`} disabled={!canSpawn}
                  onClick={() => add({ stackOn: item.id })}>Stack here</button>
                <button type="button" aria-label={`Remove ${label}`} disabled={placing} onClick={() => {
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
