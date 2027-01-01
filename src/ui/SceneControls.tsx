import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { presetCategories, scenePresets, softBodyPresets, surprisePreset, type ScenePreset } from '../presets/catalogue'
import { settledPreset } from '../presets/settled'
import { workpieceDefinitions, type WorkpieceId } from '../objects/workpieceDefinitions'
import { prioritize } from '../rendering/catalogueLoader'
import type { PressSimulation } from '../simulation/PressSimulation'
import { hasImportedModel, loadWorkpieceAsset } from '../rendering/workpieceAssets'
import { deleteScene, listScenes, readScene, writeScene } from './sceneStorage'
import { sceneFormat } from '../simulation/sceneState'
import { decodeScene, encodeScene, sharingProblem } from '../simulation/sharedScene'
import { CampaignPicker, campaignProgress } from './CampaignPicker'
import { tooltip } from './Tooltip'

const tabs = ['Presets', 'My scenes', 'Campaign'] as const
const filters = ['All', ...presetCategories] as const
const shareKey = '#scene='

function loadAssets(ids: readonly WorkpieceId[]) {
  prioritize(ids)
  return Promise.all(ids.filter(hasImportedModel).map(loadWorkpieceAsset))
}

function SceneCard({ name, image, preset, disabled, onClick }: {
  name: string
  image?: string
  preset?: ScenePreset
  disabled: boolean
  onClick: () => void
}) {
  return (
    <button className="scene-card" disabled={disabled} onClick={onClick}
      aria-label={preset ? `Open preset ${name}` : `Load ${name}`}
      aria-describedby={preset && `teaser-${preset.id}`}>
      {image && <img src={image} alt="" />}
      <span>
        {preset && <small>{preset.category}</small>}
        <strong>{name}</strong>
        {preset && <span id={`teaser-${preset.id}`}>{preset.teaser}</span>}
      </span>
    </button>
  )
}

// The gallery, preset badge and incoming links share one load order.
export function useSceneSetup(simulation: PressSimulation | undefined, loaded: () => void) {
  const [notice, setNotice] = useState('')
  const [opening, setOpening] = useState(false)
  const previous = useRef<ScenePreset>(undefined)
  // Only the most recent request may replace the scene.
  const requests = useRef(0)
  const openSetup = useCallback(async (source: ScenePreset | string, gallery?: HTMLDialogElement, report = setNotice, challenge = false) => {
    if (!simulation) return
    const link = typeof source === 'string'
    const request = ++requests.current
    const revision = simulation.editRevision
    const current = () => request === requests.current && (!gallery || gallery.open)
    if (!link) setOpening(true)
    setNotice('')
    try {
      const scene = link ? await decodeScene(source) : source.scene
      if (!scene) throw new Error('Invalid link')
      const [snapshot] = await Promise.all([
        link ? undefined : settledPreset(source.id),
        loadAssets(scene.pieces.map(piece => piece.id)),
      ])
      if (!current()) return
      if (simulation.editRevision !== revision) {
        report(link ? 'The scene changed while the link was loading. Open it again.'
          : 'The scene changed while the preset was loading. Try again.')
        return
      }
      const preset = link ? undefined : source.id
      simulation.exitChallenge()
      const opened = challenge && !link ? simulation.startChallenge(source.id, scene, snapshot)
        : snapshot ? simulation.loadScene(snapshot, { settled: true, preset })
        : simulation.loadSharedScene(scene, { settle: !link, preset })
      if (!opened) throw new Error('Scene unavailable')
      if (!link) previous.current = source
      loaded()
      gallery?.close()
    } catch {
      if (current()) report(link ? 'This shared scene could not be opened.' : 'Could not load the preset. Check your connection and reopen the page to try again.')
    } finally {
      if (!link) setOpening(false)
    }
  }, [simulation, loaded])

  // Pasting a link into an open tab changes only the hash, without a reload.
  useEffect(() => {
    if (!simulation) return
    function openShared() {
      if (!location.hash.startsWith(shareKey)) return
      const code = location.hash.slice(shareKey.length)
      window.history.replaceState(null, '', location.pathname + location.search)
      void openSetup(code)
    }
    openShared()
    window.addEventListener('hashchange', openShared)
    return () => window.removeEventListener('hashchange', openShared)
  }, [simulation, openSetup])

  return { requests, notice, setNotice, openSetup, opening, previous }
}

type Props = {
  capturePreview: RefObject<(() => string) | null>
  simulation?: PressSimulation
  readings?: ReturnType<PressSimulation['snapshot']>
  history: (direction: 'undo' | 'redo') => void
  clean: () => void
  clearScene: () => void
  loaded: () => void
  setup: ReturnType<typeof useSceneSetup>
}

export function SceneControls({ capturePreview, simulation, readings, history, loaded, clean, clearScene, setup }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [tab, setTab] = useState<typeof tabs[number]>('Presets')
  const [progress, setProgress] = useState(() => campaignProgress())
  const [filter, setFilter] = useState<typeof filters[number]>('All')
  const [query, setQuery] = useState('')
  const search = query.trim().toLowerCase()
  const visiblePresets = scenePresets.filter(({ name, teaser, category, scene }) =>
    (filter === 'All' || category === filter) &&
    [name, teaser, category, ...scene.pieces.map(piece => workpieceDefinitions[piece.id].name)]
      .some(text => text.toLowerCase().includes(search)))
  const [saved, setSaved] = useState(new Map<string, string | undefined>())
  const [savedQuery, setSavedQuery] = useState('')
  const savedSearch = savedQuery.trim().toLowerCase()
  const visibleSaved = [...saved].filter(([key]) => key.toLowerCase().includes(savedSearch))
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<string>()
  const copyTimer = useRef<number>(undefined)
  const [copied, setCopied] = useState('')
  const enabled = readings?.canSpawn
  const blocked = readings?.placing ? 'Finish placement first' : readings?.replaying ? 'Stop replay first'
    : !enabled ? 'Wait for the press to stop' : undefined

  const { requests, notice, openSetup } = setup
  const busy = saving || setup.opening

  // The dialog itself scrolls on short screens. Ignore layout changes during its exit transition.
  const offsets = useRef({ Presets: { grid: 0, dialog: 0 }, 'My scenes': { grid: 0, dialog: 0 }, Campaign: { grid: 0, dialog: 0 } })
  const presetsGrid = useRef<HTMLDivElement>(null)
  const savedGrid = useRef<HTMLDivElement>(null)
  const campaignGrid = useRef<HTMLDivElement>(null)
  const grid = tab === 'Presets' ? presetsGrid : tab === 'Campaign' ? campaignGrid : savedGrid
  const restoreScroll = useCallback(() => {
    if (!dialog.current?.open || !grid.current) return
    dialog.current.scrollTop = offsets.current[tab].dialog
    grid.current.scrollTop = offsets.current[tab].grid
  }, [tab, grid])
  useLayoutEffect(restoreScroll, [restoreScroll, saved])

  function rememberScroll() {
    if (!dialog.current?.open || !grid.current) return
    offsets.current[tab] = { grid: grid.current.scrollTop, dialog: dialog.current.scrollTop }
  }

  function refreshSaved() {
    void run(async () => setSaved(await listScenes()))
  }

  function open() {
    setProgress(campaignProgress())
    setup.setNotice('')
    dialog.current?.showModal()
    for (const preset of softBodyPresets) void settledPreset(preset.id)
    dialog.current!.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus({ preventScroll: true })
    restoreScroll()
    if (tab === 'My scenes') refreshSaved()
  }

  function openPreset(preset: ScenePreset, challenge = false) {
    if (challenge && !progress.levels.some(level => level.preset === preset && level.unlocked)) return
    setError('')
    void openSetup(preset, dialog.current!, setError, challenge)
  }

  async function share() {
    if (!simulation) return
    const scene = simulation.shareScene()
    const problem = sharingProblem(scene)
    window.clearTimeout(copyTimer.current)
    setCopied('')
    setError(problem ?? '')
    if (problem) return
    try {
      // Start the clipboard write during the click, while compression is still pending.
      const base = location.origin + location.pathname + location.search + shareKey
      const link = encodeScene(scene).then(code => new Blob([base, code], { type: 'text/plain' }))
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': link })])
      setCopied('Copied')
    } catch {
      setCopied('Copy failed')
    }
    copyTimer.current = window.setTimeout(() => setCopied(''), 2500)
  }

  async function run(action: () => Promise<void>) {
    setError('')
    setSaving(true)
    try {
      await action()
    } catch {
      setError('Could not access this scene. Check browser storage or try another save.')
    } finally {
      setSaving(false)
    }
  }

  function selectTab(next: typeof tab) {
    if (busy || next === tab) return
    dialog.current!.dataset.switched = ''
    setTab(next)
    setDeleting(undefined)
    setError('')
    if (next === 'My scenes') refreshSaved()
  }

  return (
    <div className="scene-tools" hidden={!!readings?.challenge}>
      <div className="history-tools" role="group" aria-label="History">
        <button className="bar-tool compact" disabled={!enabled || !readings.canUndo} aria-keyshortcuts="Meta+Z Control+Z" {...tooltip(blocked ?? (readings?.canUndo ? 'Undo (Ctrl/Cmd+Z)' : 'No edits to undo'))} aria-label="Undo"
          onClick={() => history('undo')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5 3 11l6 6M4 11h11a6 6 0 0 1 6 6v2" /></svg>
          <span>Undo</span>
        </button>
        <button className="bar-tool compact" disabled={!enabled || !readings.canRedo} {...tooltip(blocked ?? (readings?.canRedo ? 'Redo (Ctrl/Cmd+Shift+Z)' : 'No edits to redo'))} aria-label="Redo"
          onClick={() => history('redo')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 6 6-6 6m5-6H9a6 6 0 0 0-6 6v2" /></svg>
          <span>Redo</span>
        </button>
      </div>
      <button type="button" className="bar-tool" {...tooltip(blocked ?? 'Clean the bench and press heads, keeping all objects')}
        disabled={!enabled || !readings.soiled} onClick={clean}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M21 3 13 11M10 12l2-2 3 3-2 2M10 12c-2 2-4 3-8 3 3 4 7 6 12 6l-1-6zM9 17l-2 2m4-1-1 2M3 6h5M5.5 3.5v5" />
        </svg>
        <span>Clean</span>
      </button>
      <button type="button" className="bar-tool" data-destructive {...tooltip(readings?.replaying ? 'Stop replay first' : 'Remove all objects and reset the press')}
        disabled={!readings || readings.replaying || (!readings.workpieceCount && !readings.soiled && !readings.placing && readings.atTop)} onClick={clearScene}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
        </svg>
        <span>Remove all</span>
      </button>
      {notice && <span role="status" className="scene-notice">{notice}</span>}
      <button ref={trigger} className="bar-tool scenes-button" disabled={!enabled || busy} {...tooltip(blocked ?? 'Save, load or share a scene')} onClick={open}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 19V5h6l2 3h10v11z" /></svg>
        <span>Scenes</span>
      </button>
      <dialog ref={dialog} closedby="any" aria-labelledby="scene-title" className="scene-dialog"
        onScrollCapture={rememberScroll} onClose={() => {
          delete dialog.current!.dataset.switched
          setCopied('')
          setName('')
          setError('')
          setDeleting(undefined)
          trigger.current?.focus()
        }}>
        <div className="scene-heading">
          <h2 id="scene-title">Scenes</h2>
          <button className="share-setup" disabled={busy || !readings?.workpieceCount} aria-live="polite"
            {...tooltip(readings?.workpieceCount
              ? 'Copy a link to the setup before crushing, without damage or debris.'
              : 'Add an object to the scene to share your setup.')} onClick={() => void share()}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d={copied === 'Copied' ? 'M4 12l5 5L20 6' : 'M12 15V3m-5 5 5-5 5 5M5 12H3v9h18v-9h-2'} />
            </svg>
            {copied || 'Share setup'}
          </button>
          <button aria-label="Close scenes" onClick={() => dialog.current?.close()}>×</button>
        </div>
        <div className="scene-tabs" role="tablist" aria-label="Scenes">
          {tabs.map((label, index) => <button key={label} role="tab" id={`scene-tab-${index}`}
            aria-controls={`scene-panel-${index}`} aria-selected={tab === label} tabIndex={tab === label ? 0 : -1}
            aria-disabled={busy} onClick={() => selectTab(label)} onKeyDown={event => {
              if (busy) return
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                : event.key === 'ArrowRight' ? (index + 1) % tabs.length
                : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : undefined
              if (next === undefined) return
              event.preventDefault()
              selectTab(tabs[next])
              document.getElementById(`scene-tab-${next}`)?.focus()
            }}>{label}</button>)}
        </div>
        <div role="tabpanel" id="scene-panel-0" aria-labelledby="scene-tab-0" hidden={tab !== 'Presets'}>
          <div className="preset-search">
            <input type="search" aria-label="Search presets" placeholder="Search presets or objects" value={query}
              onChange={event => {
                offsets.current.Presets.grid = 0
                setQuery(event.target.value)
              }} />
            <button className="surprise-button" aria-label="Surprise me" {...tooltip('Surprise me')} disabled={busy || !enabled || !visiblePresets.length}
              onClick={() => openPreset(surprisePreset(visiblePresets, setup.previous.current))}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 6h2c6 0 8 12 14 12h2m-3-3 3 3-3 3M3 18h2c2 0 3-1 5-3.5M14 9.5C16 7 17 6 19 6h2m-3-3 3 3-3 3" />
              </svg>
            </button>
          </div>
          <div className="preset-filters" role="group" aria-label="Preset category">
            {filters.map(category => <button key={category} aria-pressed={filter === category}
              disabled={busy}
              onClick={() => {
                if (filter !== category) offsets.current.Presets.grid = 0
                setFilter(category)
              }}>{category}</button>)}
          </div>
          <div ref={presetsGrid} className="scene-grid" key={filter + search}>
            {!visiblePresets.length && <p role="status">No matching presets. Try another search or category.</p>}
            {visiblePresets.map(preset => {
              const level = progress.levels.find(level => level.preset === preset)
              return (
                <div key={preset.id} className="preset-card">
                  <SceneCard preset={preset} name={preset.name} image={preset.thumbnail} disabled={busy || !enabled}
                    onClick={() => openPreset(preset)} />
                  {level && (
                    <button className="play-challenge" disabled={busy || !enabled || !level.unlocked}
                      aria-label={`Play challenge ${preset.name}`} onClick={() => openPreset(preset, true)}>
                      {level.unlocked ? 'Play challenge' : 'Campaign locked'}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
        <div role="tabpanel" id="scene-panel-1" aria-labelledby="scene-tab-1" hidden={tab !== 'My scenes'}>
          <p>Save the current scene, including damage and debris.</p>
          <form onSubmit={event => {
            event.preventDefault()
            if (!simulation || !name.trim() || busy) return
            void run(async () => {
              const scene = simulation.saveScene()
              const image = capturePreview.current!()
              await writeScene(name.trim(), scene, image)
              dialog.current?.close()
            })
          }}>
            <input aria-label="Scene name" placeholder="Scene name" maxLength={60}
              value={name} onChange={event => setName(event.target.value)} />
            <button disabled={busy || !name.trim()}>{saved.has(name.trim()) ? 'Overwrite' : 'Save'}</button>
          </form>
          <div className="saved-search">
            <input type="search" aria-label="Search my scenes" placeholder="Search my scenes" value={savedQuery}
              onChange={event => {
                offsets.current['My scenes'].grid = 0
                setSavedQuery(event.target.value)
              }} />
          </div>
          <div ref={savedGrid} className="scene-grid saved-list" key={savedSearch}>
            {savedSearch && !visibleSaved.length && !saving && <p role="status">No matching scenes.</p>}
            {visibleSaved.map(([key, image]) => <div className="saved-scene" key={key}>
              <SceneCard name={key} image={image} disabled={busy || deleting === key}
                onClick={() => void run(async () => {
                  const request = ++requests.current
                  const scene = await readScene(key)
                  if (scene.format !== sceneFormat) {
                    setError('This scene was saved in an incompatible format.')
                    return
                  }
                  await loadAssets(scene.pieces.map(piece => piece.id))
                  if (!dialog.current?.open || request !== requests.current) return
                  if (!simulation?.loadScene(scene)) throw new Error('Scene unavailable')
                  loaded()
                  dialog.current?.close()
                })} />
              {deleting === key ? <div className="delete-confirmation" role="group" aria-label={`Delete ${key}`}>
                <button autoFocus disabled={busy} onClick={() => setDeleting(undefined)}>Cancel</button>
                <button disabled={busy} onClick={() => void run(async () => {
                  await deleteScene(key)
                  const next = new Map(saved)
                  next.delete(key)
                  setSaved(next)
                  setDeleting(undefined)
                })}>Confirm delete</button>
              </div> :
                <button disabled={busy} aria-label={`Delete ${key}`} {...tooltip('Delete scene')} data-destructive onClick={() => setDeleting(key)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
                  </svg>
                </button>}
            </div>)}
          </div>
        </div>
        <div role="tabpanel" id="scene-panel-2" aria-labelledby="scene-tab-2" hidden={tab !== 'Campaign'}>
          <CampaignPicker progress={progress} grid={campaignGrid} disabled={busy || !enabled} play={preset => openPreset(preset, true)} />
        </div>
        {error && <p role="alert">{error}</p>}
      </dialog>
    </div>
  )
}
