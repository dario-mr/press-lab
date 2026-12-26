import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { WorkpieceThumbnail } from './ObjectCatalogue'
import type { GizmoMode } from '../scene/SandboxInteraction'

const actions = {
  deselect: {
    name: 'Deselect object', shortcut: 'Esc', keys: 'Escape',
    icon: <path d="m6 6 12 12M18 6 6 18" />,
  },
  move: {
    name: 'Move', shortcut: 'G', keys: 'G',
    icon: <path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3" />,
  },
  rotate: {
    name: 'Rotate', shortcut: 'R', keys: 'R',
    icon: <path d="M20 11a8 8 0 0 0-14-5L4 8m0-4v4h4m-4 5a8 8 0 0 0 14 5l2-2m0 4v-4h-4" />,
  },
  resize: {
    name: 'Resize', shortcut: 'E', keys: 'E',
    icon: <path d="M14 10l6-6m-5 0h5v5M10 14l-6 6m5 0H4v-5" />,
  },
  duplicate: {
    name: 'Duplicate', shortcut: 'Ctrl/Cmd+D', keys: 'Control+D Meta+D',
    icon: <><rect x="4" y="8" width="12" height="12" rx="2" /><path d="M8 8V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2" /></>,
  },
  delete: {
    name: 'Delete', shortcut: 'Delete / Backspace', keys: 'Delete Backspace',
    icon: <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />,
  },
}

function ActionButton({ action, disabled = false, pressed, onClick, detail }: {
  action: keyof typeof actions
  disabled?: boolean
  pressed?: boolean
  onClick: () => void
  detail?: string
}) {
  const { name, shortcut, keys, icon } = actions[action]
  return (
    <span className="selection-action">
      <button type="button" className="selection-icon-button" data-destructive={action === 'delete' || undefined}
        aria-label={name} aria-description={detail} aria-keyshortcuts={keys} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{icon}</svg>
      </button>
      <span className="selection-tooltip" aria-hidden="true">
        {name} <kbd>{shortcut}</kbd>
        {detail && <span className="selection-tooltip-detail">{detail}</span>}
      </span>
    </span>
  )
}

export function SelectionPanel({ selected, count, active, thumbnail, canEdit, canResize, mode, setMode, duplicate, remove, deselect }: {
  count: number
  active: boolean
  selected?: WorkpieceInstance
  thumbnail?: string
  canEdit: boolean
  canResize: boolean
  mode: GizmoMode
  setMode: (mode: GizmoMode) => void
  duplicate: () => void
  remove: () => void
  deselect: () => void
}) {
  if (!selected) return null
  const editReason = !canEdit ? 'Stop the press and finish placement or replay first' : undefined
  const transformReason = editReason ?? (!active ? 'Restore broken objects first' : undefined)
  const transformationDisabled = Boolean(transformReason)
  const activeMode = mode === 'scale' && !canResize ? 'translate' : mode

  return (
    <section className="control-section selection" aria-labelledby="selected-object-title">
      <div className="selection-summary">
        <WorkpieceThumbnail src={thumbnail} />
        <div>
          <h2 className="selection-label" id="selected-object-title">Selected object</h2>
          <strong className="selection-name" aria-live="polite">{count > 1 ? `${count} objects` : selected.definition.name}</strong>
        </div>
        <ActionButton action="deselect" onClick={deselect} />
      </div>
      <div className="selection-toolbar" role="group" aria-label="Object actions">
        <div className="selection-modes" role="group" aria-label="Transformation modes">
          <ActionButton action="move" detail={transformReason} disabled={transformationDisabled} pressed={active && activeMode === 'translate'}
            onClick={() => setMode('translate')} />
          <ActionButton action="rotate" detail={transformReason ?? (count > 1 ? 'Select one object to rotate' : undefined)} disabled={transformationDisabled || count > 1} pressed={active && activeMode === 'rotate'}
            onClick={() => setMode('rotate')} />
          <ActionButton action="resize" disabled={transformationDisabled || !canResize} pressed={active && activeMode === 'scale'}
            onClick={() => setMode('scale')} detail={transformReason ?? (count > 1 ? 'Select one object to resize' : !canResize ? 'Restore the damaged object before resizing' : undefined)} />
        </div>
        <div className="selection-commands" role="group" aria-label="Object commands">
          <ActionButton action="duplicate" detail={transformReason} disabled={transformationDisabled} onClick={duplicate} />
          <ActionButton action="delete" detail={editReason} disabled={!canEdit} onClick={remove} />
        </div>
      </div>
    </section>
  )
}
