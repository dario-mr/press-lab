import { useState } from 'react'

type Axis = 'x' | 'y' | 'z'

export function RotationInput({ disabled, rotate }: {
  disabled: boolean
  rotate: (axis: Axis, degrees: number) => boolean
}) {
  const [axis, setAxis] = useState<Axis>('y')
  const [degrees, setDegrees] = useState('90')
  const [blocked, setBlocked] = useState(false)
  const angle = Number(degrees)
  return (
    <form aria-label="Precise rotation" onSubmit={event => {
      event.preventDefault()
      setBlocked(!rotate(axis, angle))
    }} onChange={() => setBlocked(false)}>
      <select aria-label="Rotation axis" value={axis} onChange={event => setAxis(event.target.value as Axis)}>
        <option value="x">X</option>
        <option value="y">Y</option>
        <option value="z">Z</option>
      </select>
      <label>
        <input aria-label="Rotate by degrees" type="number" step="any" value={degrees}
          onChange={event => setDegrees(event.target.value)} />
        °
      </label>
      <button disabled={disabled || !Number.isFinite(angle) || angle % 360 === 0}>Turn</button>
      {blocked && <span role="alert">No room to turn here</span>}
    </form>
  )
}
