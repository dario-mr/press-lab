import type { RefObject } from 'react'

export function LeaveDialog({ dialog, leave }: { dialog: RefObject<HTMLDialogElement | null>; leave: () => void }) {
  return (
    <dialog ref={dialog} closedby="any" aria-labelledby="leave-title" className="scene-dialog leave-dialog">
      <h2 id="leave-title">Leave this attempt?</h2>
      <p>You’ll lose this run. Your stars and achievements are safe.</p>
      <div className="action-row">
        <button className="secondary-button" autoFocus onClick={() => dialog.current?.close()}>Keep playing</button>
        <button className="secondary-button" data-primary onClick={leave}>Leave</button>
      </div>
    </dialog>
  )
}
