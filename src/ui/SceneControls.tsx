import { useRef, useState } from 'react'
import type { PressSimulation } from '../simulation/PressSimulation'
import { hasWorkpieceAsset, loadWorkpieceAsset } from '../rendering/workpieceAssets'
import { sceneFormat, type SceneState } from '../simulation/sceneState'

function storage<T>(request: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('press-lab', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('scenes')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('scenes', 'readwrite')
      const result = request(tx.objectStore('scenes'))
      tx.oncomplete = () => resolve(result.result)
      tx.onabort = () => reject(tx.error)
      db.close()
    }
  })
}

type Props = {
  simulation?: PressSimulation
  readings?: ReturnType<PressSimulation['snapshot']>
  history: (direction: 'undo' | 'redo') => void
  clearScene: () => void
  loaded: () => void
}

export function SceneControls({ simulation, readings, history, loaded, clearScene }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [names, setNames] = useState<string[]>([])
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<string>()
  const enabled = readings?.canSpawn

  async function run(action: () => Promise<void>) {
    setError('')
    setBusy(true)
    try {
      await action()
    } catch {
      setError('Could not access this scene. Check browser storage or try another save.')
    } finally {
      setBusy(false)
    }
  }

  function open() {
    setName('')
    setDeleting(undefined)
    dialog.current?.showModal()
    void run(async () => setNames((await storage(store => store.getAllKeys())).map(String)))
  }

  return (
    <div className="scene-tools">
      <button disabled={!enabled || !readings.canUndo} aria-keyshortcuts="Meta+Z Control+Z" title="Undo (Ctrl/Cmd+Z)" aria-label="Undo"
        onClick={() => history('undo')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5 3 11l6 6M4 11h11a6 6 0 0 1 6 6v2" /></svg>
      </button>
      <button disabled={!enabled || !readings.canRedo} title="Redo (Ctrl/Cmd+Shift+Z)" aria-label="Redo"
        onClick={() => history('redo')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 6 6-6 6m5-6H9a6 6 0 0 0-6 6v2" /></svg>
      </button>
      <button type="button" aria-label="Clear scene" title="Clear scene"
        disabled={!readings || (!readings.workpieceCount && !readings.placing && readings.atTop)} onClick={clearScene}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
        </svg>
      </button>
      <button disabled={!enabled || busy} title="Save or load scenes" onClick={open}>Scenes</button>
      <dialog ref={dialog} aria-labelledby="scene-title" className="scene-dialog">
        <div className="scene-heading">
          <h2 id="scene-title">Scenes</h2>
          <button aria-label="Close scenes" onClick={() => dialog.current?.close()}>×</button>
        </div>
        <p>Saved on this device.</p>
        <form onSubmit={event => {
          event.preventDefault()
          if (!simulation || !name.trim() || busy) return
          void run(async () => {
            const scene = simulation.saveScene()
            await storage(store => store.put(scene, name.trim()))
            dialog.current?.close()
          })
        }}>
          <input autoFocus aria-label="Scene name" placeholder="Scene name" maxLength={60}
            value={name} onChange={event => setName(event.target.value)} />
          <button disabled={busy || !name.trim()}>{names.includes(name.trim()) ? 'Overwrite' : 'Save'}</button>
        </form>
        {error && <p role="alert">{error}</p>}
        {names.map(key => <div className="saved-scene" key={key}>
          <span>{key}</span>
          {deleting === key ? <>
            <button disabled={busy} onClick={() => setDeleting(undefined)}>Cancel</button>
            <button disabled={busy} onClick={() => void run(async () => {
              await storage(store => store.delete(key))
              setNames(names.filter(item => item !== key))
              setDeleting(undefined)
            })}>Confirm delete</button>
          </> : <>
            <button disabled={busy} aria-label={`Load ${key}`} onClick={() => void run(async () => {
              const scene = await storage<SceneState>(store => store.get(key))
              if (scene.format !== sceneFormat) {
                setError('This scene was saved in an incompatible format.')
                return
              }
              await Promise.all(scene.pieces.filter(piece => hasWorkpieceAsset(piece.id)).map(piece => loadWorkpieceAsset(piece.id)))
              if (!dialog.current?.open) return
              if (!simulation?.loadScene(scene)) throw new Error('Scene unavailable')
              loaded()
              dialog.current?.close()
            })}>Load</button>
            <button disabled={busy} aria-label={`Delete ${key}`} onClick={() => setDeleting(key)}>Delete</button>
          </>}
        </div>)}
      </dialog>
    </div>
  )
}
