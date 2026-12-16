import { useEffect, useRef } from 'react'
import { Euler, Quaternion } from 'three'
import type { WorkpiecePose } from '../objects/workpieceDefinitions'
import type { PlacementDraft } from '../simulation/placementDraft'

export type PlacementMode = 'translate' | 'rotate'
export interface PlacementEdit {
  readonly draft: PlacementDraft
  readonly pose: WorkpiecePose
  readonly mode: PlacementMode
}

const axes = ['x', 'y', 'z'] as const
const degrees = 180 / Math.PI

function ValueInput({ axis, value, mode, onValue }: {
  axis: typeof axes[number]
  value: number
  mode: PlacementMode
  onValue: (value: number) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const field = input.current
    if (field && field !== document.activeElement) field.value = value.toString()
  }, [value, mode])

  return (
    <label>
      {axis.toUpperCase()}
      <input ref={input} type="number" step={mode === 'rotate' ? 5 : 0.025} defaultValue={value}
        aria-label={`${mode === 'rotate' ? 'Rotation' : 'Position'} ${axis.toUpperCase()}`}
        onChange={(event) => {
          const number = event.currentTarget.valueAsNumber
          if (Number.isFinite(number)) onValue(number)
        }}
        onBlur={(event) => { event.currentTarget.value = value.toString() }} />
    </label>
  )
}

export function PlacementControls({ edit, valid, update, setMode, align, apply, cancel }: {
  edit: PlacementEdit
  valid: boolean
  update: (pose: WorkpiecePose) => void
  setMode: (mode: PlacementMode) => void
  align: () => void
  apply: () => void
  cancel: () => void
}) {
  const { pose, mode, draft } = edit
  const rotation = new Euler().setFromQuaternion(new Quaternion().copy(pose.orientation))
  const rotating = mode === 'rotate'
  return (
    <section className="control-section placement-controls" aria-label="Placement mode">
      <h2>Place {draft.definition.name.toLowerCase()}</h2>
      <div className="press-buttons">
        <button type="button" aria-pressed={!rotating} onClick={() => setMode('translate')}>Move</button>
        <button type="button" aria-pressed={rotating} onClick={() => setMode('rotate')}>Rotate</button>
      </div>
      <div className="placement-axes" role="group" aria-label={rotating ? 'Rotation in degrees' : 'Position in metres'}>
        {axes.map((axis) => (
          <ValueInput key={axis} axis={axis} mode={mode}
            value={Number((rotating ? rotation[axis] * degrees : pose.position[axis]).toFixed(3))}
            onValue={(value) => {
              if (rotating) {
                rotation[axis] = value / degrees
                update({ ...pose, orientation: new Quaternion().setFromEuler(rotation) })
              } else {
                update({ ...pose, position: { ...pose.position, [axis]: value } })
              }
            }} />
        ))}
      </div>
      <div className="press-buttons">
        <button type="button" onClick={align}>Set down</button>
        <button type="button" onClick={() => update({ ...pose, orientation: draft.definition.defaultPose.orientation })}>
          Reset rotation
        </button>
      </div>
      {!valid && <p className="experiment-hint" role="status">Placement overlaps another workpiece or is outside the available space.</p>}
      <div className="press-buttons">
        <button type="button" disabled={!valid} className="placement-apply" onClick={apply}>Apply</button>
        <button type="button" onClick={cancel}>Cancel</button>
      </div>
    </section>
  )
}
