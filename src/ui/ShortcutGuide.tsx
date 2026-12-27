import type { RefObject } from 'react'

const groups = [
  ['Place and press', [
    ['Start from a focused catalogue tile', 'Enter'],
    ['Move the preview', 'Arrow keys'],
    ['Move in 1 cm steps', 'Shift + arrows'],
    ['Place the object', 'Enter'],
    ['Cancel or deselect', 'Esc'],
    ['Hold to lower / raise', '↓ / ↑', 'S / W'],
    ['Hold a focused press button', 'Space', 'Enter'],
  ]],
  ['Edit the scene', [
    ['Previous / next object', '[', ']'],
    ['Select multiple objects', 'Shift + click'],
    ['Move one object', 'G then Shift + arrows'],
    ['Resize one object', 'E then Shift + ↑ / ↓'],
    ['Turn by an exact angle', 'R then use Turn'],
    ['Duplicate', 'Ctrl/⌘ + D'],
    ['Delete', 'Delete', 'Backspace'],
    ['Undo', 'Ctrl/⌘ + Z'],
    ['Redo', 'Ctrl/⌘ + Shift + Z'],
  ]],
  ['Replay', [
    ['Play or pause', 'Space'],
    ['Previous / next frame', '← / →'],
    ['Jump to contact / fracture', 'C / F'],
    ['Hide or show controls', 'H'],
    ['Show controls or exit replay', 'Esc'],
  ]],
  ['Camera and help', [
    ['Orbit / pan', 'Drag / right-drag'],
    ['Zoom', 'Scroll'],
    ['Focus an object', 'Double-click'],
    ['Reset the camera', '0'],
    ['Show shortcuts', '?'],
  ]],
] as const

export function ShortcutGuide({ dialog }: { dialog: RefObject<HTMLDialogElement | null> }) {
  return <>
    <button className="shortcut-button" type="button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)"
      aria-keyshortcuts="?" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>?</button>
    <dialog ref={dialog} className="scene-dialog shortcut-guide" aria-labelledby="shortcuts-title">
      <div className="scene-heading">
        <h2 id="shortcuts-title">Keyboard shortcuts</h2>
        <button type="button" aria-label="Close shortcuts" onClick={() => dialog.current?.close()}>×</button>
      </div>
      {groups.map(([heading, rows]) => <section key={heading}>
        <h3>{heading}</h3>
        <dl>{rows.map(([action, ...keys]) => <div key={action}>
          <dt>{action}</dt>
          <dd>{keys.map(key => <kbd key={key}>{key}</kbd>)}</dd>
        </div>)}</dl>
      </section>)}
    </dialog>
  </>
}
