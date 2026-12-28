import { useEffect, useRef, useState } from 'react'
import type { WorkpieceId } from '../objects/workpieceDefinitions'
import { prioritize } from '../rendering/catalogueLoader'
import type { PressSimulation } from '../simulation/PressSimulation'
import { hasImportedModel, loadWorkpieceAsset } from '../rendering/workpieceAssets'
import { sceneFormat, type SceneState } from '../simulation/sceneState'
import { decodeScene, encodeScene, sharingProblem } from '../simulation/sharedScene'

const shareKey = '#scene='

function loadAssets(ids: readonly WorkpieceId[]) {
  prioritize(ids)
  return Promise.all(ids.filter(hasImportedModel).map(loadWorkpieceAsset))
}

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
  clean: () => void
  clearScene: () => void
  loaded: () => void
}

export function SceneControls({ simulation, readings, history, loaded, clean, clearScene }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [names, setNames] = useState<string[]>([])
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<string>()
  const [notice, setNotice] = useState('')
  const [copied, setCopied] = useState('')
  // Counts the links opened. A newer one overrules any load still in progress.
  const requests = useRef(0)
  const enabled = readings?.canSpawn
  const blocked = readings?.placing ? 'Finish placement first' : readings?.replaying ? 'Stop replay first'
    : !enabled ? 'Wait for the press to stop' : undefined

  // A shared link opens straight into its scene; the hash is dropped so later edits are not mistaken for it.
  // Pasting a link into an open tab changes only the hash, without a reload.
  useEffect(() => {
    if (!simulation) return
    async function openShared() {
      if (!location.hash.startsWith(shareKey)) return
      const code = location.hash.slice(shareKey.length)
      window.history.replaceState(null, '', location.pathname + location.search)
      setNotice('')
      const request = ++requests.current
      const revision = simulation!.editRevision
      try {
        const scene = await decodeScene(code)
        if (!scene) throw new Error('Invalid link')
        await loadAssets(scene.pieces.map(piece => piece.id))
        if (request !== requests.current) return
        // Work done in the meantime is newer than the link.
        if (simulation!.editRevision !== revision) {
          setNotice('The scene changed while the link was loading. Open it again.')
          return
        }
        if (!simulation!.loadSharedScene(scene)) throw new Error('Scene unavailable')
        loaded()
      } catch {
        if (request === requests.current) setNotice('This shared scene could not be opened.')
      }
    }
    void openShared()
    window.addEventListener('hashchange', openShared)
    return () => window.removeEventListener('hashchange', openShared)
  }, [simulation, loaded])

  async function share() {
    if (!simulation) return
    const scene = simulation.shareScene()
    const problem = sharingProblem(scene)
    setError(problem ?? '')
    if (problem) return
    try {
      const url = `${location.origin}${location.pathname}${location.search}${shareKey}${await encodeScene(scene)}`
      await navigator.clipboard.writeText(url)
      setCopied('Link copied')
    } catch {
      setCopied('Copy failed')
    }
    window.setTimeout(() => setCopied(''), 2500)
  }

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
    setNotice('')
    setDeleting(undefined)
    dialog.current?.showModal()
    void run(async () => setNames((await storage(store => store.getAllKeys())).map(String)))
  }

  return (
    <div className="scene-tools">
      <div className="history-tools" role="group" aria-label="History">
        <button className="bar-tool compact" disabled={!enabled || !readings.canUndo} aria-keyshortcuts="Meta+Z Control+Z" title={blocked ?? (readings?.canUndo ? 'Undo (Ctrl/Cmd+Z)' : 'No edits to undo')} aria-label="Undo"
          onClick={() => history('undo')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5 3 11l6 6M4 11h11a6 6 0 0 1 6 6v2" /></svg>
          <span>Undo</span>
        </button>
        <button className="bar-tool compact" disabled={!enabled || !readings.canRedo} title={blocked ?? (readings?.canRedo ? 'Redo (Ctrl/Cmd+Shift+Z)' : 'No edits to redo')} aria-label="Redo"
          onClick={() => history('redo')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 6 6-6 6m5-6H9a6 6 0 0 0-6 6v2" /></svg>
          <span>Redo</span>
        </button>
      </div>
      <button type="button" className="bar-tool" title={blocked ?? 'Clean the bench and press heads, keeping all objects'}
        disabled={!enabled || !readings.soiled} onClick={clean}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M21 3 13 11M10 12l2-2 3 3-2 2M10 12c-2 2-4 3-8 3 3 4 7 6 12 6l-1-6zM9 17l-2 2m4-1-1 2M3 6h5M5.5 3.5v5" />
        </svg>
        <span>Clean</span>
      </button>
      <button type="button" className="bar-tool" data-destructive title={readings?.replaying ? 'Stop replay first' : 'Remove all objects and reset the press'}
        disabled={!readings || readings.replaying || (!readings.workpieceCount && !readings.soiled && !readings.placing && readings.atTop)} onClick={clearScene}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
        </svg>
        <span>Remove all</span>
      </button>
      {notice && <span role="status" className="scene-notice">{notice}</span>}
      <button className="bar-tool scenes-button" disabled={!enabled || busy} title={blocked ?? 'Save, load or share a scene'} onClick={open}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 19V5h6l2 3h10v11z" /></svg>
        <span>Scenes</span>
      </button>
      <dialog ref={dialog} aria-labelledby="scene-title" className="scene-dialog">
        <div className="scene-heading">
          <h2 id="scene-title">Scenes</h2>
          <button aria-label="Close scenes" onClick={() => dialog.current?.close()}>×</button>
        </div>
        <p>Save the current scene, including damage and debris.</p>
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
        <div className="saved-scene">
          <div>
            <h3>Share this setup</h3>
            <p>The link rebuilds the setup before crushing.</p>
          </div>
          <button type="button" disabled={!readings?.workpieceCount} title={readings?.workpieceCount ? undefined : 'Add an object to share a setup'}
            onClick={() => void share()}>{copied || 'Copy link'}</button>
        </div>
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
              const request = ++requests.current
              const scene = await storage<SceneState>(store => store.get(key))
              if (scene.format !== sceneFormat) {
                setError('This scene was saved in an incompatible format.')
                return
              }
              await loadAssets(scene.pieces.map(piece => piece.id))
              if (!dialog.current?.open || request !== requests.current) return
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
