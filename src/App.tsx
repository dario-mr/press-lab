import { init } from '@dimforge/rapier3d-compat'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { soundEngine } from './audio/SoundEngine'
import { ObjectCatalogue, useCatalogueThumbnails } from './ui/ObjectCatalogue'
import { scenePresets } from './presets/catalogue'
import { MainMenu } from './ui/MainMenu'
import { CampaignPicker } from './ui/CampaignPicker'
import { pathOf, readRoute, replaceRoute, showRoute, type Route } from './ui/routes'
import { TopBar } from './ui/TopBar'
import { SceneControls, useSceneSetup } from './ui/SceneControls'
import { RotationInput } from './ui/RotationInput'
import { ReplayControls } from './ui/ReplayControls'
import { ChallengePanel, RetryIcon } from './ui/ChallengePanel'
import { AchievementToast } from './ui/AchievementToast'
import type { Goal } from './ui/achievements'
import { LeaveDialog } from './ui/LeaveDialog'
import { replayPreferences } from './ui/replayPreferences'
import { PressControls, PressSetup } from './ui/PressControls'
import { SelectionPanel } from './ui/SelectionPanel'
import { LoadingMessage } from './ui/LoadingMessage'
import { ShortcutGuide } from './ui/ShortcutGuide'
import { Settings } from './ui/Settings'
import { Tooltip, tooltip } from './ui/Tooltip'
import { reducedMotion, type GizmoMode, type SandboxInteraction } from './scene/SandboxInteraction'
import { savedQuality, saveQuality } from './rendering/quality'
import { Workshop } from './scene/Workshop'
import { PressSimulation } from './simulation/PressSimulation'

export default function App() {
  const [route, setRoute] = useState(readRoute)
  const { game, level } = route
  const [simulation, setSimulation] = useState<PressSimulation>()
  const [readings, setReadings] = useState<ReturnType<PressSimulation['snapshot']>>()
  const [error, setError] = useState(false)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const selectedId = selectedIds.at(-1)
  const [blockedAtGap, setBlockedAtGap] = useState<number>()
  const [snapping, setSnapping] = useState(false)
  const [mode, setMode] = useState<GizmoMode>('translate')
  const [quality, setQuality] = useState(savedQuality)
  const [unlocked, setUnlocked] = useState<Goal[]>([])
  const shortcuts = useRef<HTMLDialogElement>(null)
  const leaveDialog = useRef<HTMLDialogElement>(null)
  const leavingFor = useRef<Route>({})
  const capturePreview = useRef<() => string>(null)
  const interaction = useRef<SandboxInteraction>(null)
  const { images, availability } = useCatalogueThumbnails()
  const selected = selectedId === undefined ? undefined : simulation?.workpieces.get(selectedId)
  const canResize = selectedIds.length === 1 && Boolean(selected?.canResize)
  const damagedSelection = selectedIds.length === 1 && selected?.damaged
  const activeSelection = selectedIds.every(id => simulation?.workpieces.get(id)?.lifecycle === 'active')
  const showRotation = mode === 'rotate' && selectedIds.length === 1 && Boolean(selected) && activeSelection

  useEffect(() => {
    let disposed = false
    let trial: PressSimulation | undefined
    init().then(() => {
      if (disposed) return
      trial = new PressSimulation('empty')
      setSimulation(trial)
      setReadings(trial.snapshot())
    }).catch(() => {
      if (!disposed) setError(true)
    })
    return () => {
      disposed = true
      trial?.dispose()
    }
  }, [])

  useEffect(() => {
    const unlock = () => soundEngine.unlock()
    // A hidden tab stops rendering, so suspend rather than leave the motor droning.
    const visibility = () => document.hidden ? soundEngine.suspend() : soundEngine.unlock()
    window.addEventListener('pointerdown', unlock, true)
    window.addEventListener('keydown', unlock, true)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('pointerdown', unlock, true)
      window.removeEventListener('keydown', unlock, true)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])

  const refresh = useCallback(() => {
    if (simulation) setReadings(simulation.snapshot())
    interaction.current?.invalidate()
  }, [simulation])

  const select = useCallback((ids: number[]) => {
    setBlockedAtGap(undefined)
    setSelectedIds(ids)
    setMode('translate')
  }, [])

  function deselect() {
    interaction.current?.cancel()
    interaction.current?.select()
  }

  const remove = useCallback(() => {
    if (!simulation?.canSpawn || !simulation.removeMany(selectedIds)) return
    interaction.current?.select()
    refresh()
  }, [selectedIds, simulation, refresh])

  const challenge = readings?.challenge
  const activePreset = scenePresets.find(({ id }) => id === readings?.preset)
  const loaded = useCallback(() => {
    interaction.current?.select()
    refresh()
  }, [refresh])

  const setup = useSceneSetup(simulation, loaded, game)
  const playing = game === 'Sandbox' || !!challenge
  // Shared materials hold on to every renderer that drew them, so build one view and keep it.
  const [opened, setOpened] = useState(playing)
  if (playing && !opened) setOpened(true)

  // The campaign can't open a level while the sandbox press is still moving.
  const pressBusy = !challenge && !!readings && !readings.canSpawn && !readings.replaying && !readings.placing

  function go(destination: Route) {
    const attempting = challenge && !challenge.result && !challenge.failure && challenge.score.downstrokes > 0
    if (attempting && !leaveDialog.current?.open) {
      // A held key would keep pressing behind the popup.
      simulation?.move('stop')
      refresh()
      leavingFor.current = destination
      showRoute(route)
      leaveDialog.current?.showModal()
      return
    }
    leaveDialog.current?.close()
    setup.cancelSetup()
    deselect()
    interaction.current?.resetCamera()
    if (!challenge) simulation?.stopReplay()
    // The next level replaces this one once it has loaded.
    else if (!destination.level) simulation?.exitChallenge()
    refresh()
    showRoute(destination)
    setRoute(destination)
  }

  // The browser has already changed the address. Put it back if the player has to stay.
  const onPopState = useEffectEvent(() => {
    const destination = readRoute()
    if (destination.game === game && destination.level === level) return
    if (pressBusy) showRoute(route)
    else go(destination)
  })
  useEffect(() => {
    const listener = () => onPopState()
    window.addEventListener('popstate', listener)
    return () => window.removeEventListener('popstate', listener)
  }, [])

  const openLevel = useEffectEvent(async () => {
    if (!simulation || !level || (challenge && activePreset === level)) return
    if (await setup.openSetup(level) !== false) return
    // It failed to load, so show the address of what is still open.
    const open = simulation.snapshot()
    const previous: Route = { game: 'Campaign', level: open.challenge && scenePresets.find(({ id }) => id === open.preset) }
    replaceRoute(previous)
    setRoute(previous)
    refresh()
  })
  useEffect(() => void openLevel(), [simulation, level])

  const history = useCallback((direction: 'undo' | 'redo') => {
    if (!simulation?.canSpawn || !(direction === 'undo' ? readings?.canUndo : readings?.canRedo)) return
    simulation.travelHistory(direction)
    loaded()
  }, [simulation, readings?.canUndo, readings?.canRedo, loaded])

  function restoreSelected() {
    if (!simulation?.canSpawn || !selected) return
    const fresh = simulation.restoreDamaged(selected.id)
    if (!fresh) {
      setBlockedAtGap(readings?.gap)
      return
    }
    interaction.current?.select(fresh.id)
    refresh()
  }

  function retryChallenge() {
    simulation?.retryChallenge()
    loaded()
  }

  function replayChallenge() {
    if (!simulation) return
    simulation.startReplay(replayPreferences.rate, replayPreferences.follow)
    const decisive = simulation.snapshot().timeline?.decisive
    // Without motion, open on the frame that settled the challenge. The player can step or play from there.
    if (reducedMotion() && decisive !== undefined) simulation.seekReplay(decisive)
    refresh()
  }

  function clearScene() {
    interaction.current?.clearScene()
    refresh()
  }

  useEffect(() => {
    if (!playing) return
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open], [popover=auto]:popover-open')) return
      const sandbox = interaction.current
      if (document.activeElement?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return
      const key = event.key.toLowerCase()
      if (!event.ctrlKey && !event.metaKey && !event.altKey && sandbox?.placementKey(event, mode)) return
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
        event.preventDefault()
        if (!event.repeat) history(key === 'y' || event.shiftKey ? 'redo' : 'undo')
        return
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && key === 'd') {
        event.preventDefault()
        if (!event.repeat) sandbox?.duplicate()
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
      if (key === '?' && !sandbox?.busy) {
        event.preventDefault()
        shortcuts.current?.showModal()
      } else if ((key === '[' || key === ']') && simulation?.canSpawn) {
        sandbox?.cycleSelection(key === ']' ? 1 : -1)
      } else if (key === '0') {
        sandbox?.resetCamera()
      } else if (key === 'escape') {
        if (!sandbox?.cancel()) sandbox?.select()
      } else if (selectedId !== undefined && !sandbox?.busy) {
        if (key === 'delete' || key === 'backspace') {
          event.preventDefault()
          remove()
        } else if ((key === 'g' || (key === 'r' && selectedIds.length === 1)) && simulation?.canSpawn) {
          setMode(key === 'g' ? 'translate' : 'rotate')
        } else if (key === 'e' && simulation?.canSpawn && canResize) {
          setMode('scale')
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [playing, canResize, history, mode, remove, selectedId, selectedIds, simulation])

  const settings = <>
    <ShortcutGuide dialog={shortcuts} />
    <Settings quality={quality} showShortcuts={() => shortcuts.current?.showModal()} setQuality={level => {
      setQuality(level)
      saveQuality(level)
    }} />
  </>

  return <>
    {!game && <MainMenu enter={game => go({ game })} settings={settings} />}
    {game === 'Campaign' && !challenge && (
      <CampaignPicker leave={() => go({})} settings={settings} images={images} problem={error ? 'The physics engine could not start.' : setup.notice}
        disabled={!readings?.canSpawn || setup.opening} play={preset => go({ game: 'Campaign', level: preset })} />
    )}
    {opened && <main className="lab" hidden={!playing} onPointerDownCapture={event => {
      // Keep native touch focus and magnification off buttons. Pointer holds and clicks still fire.
      if (event.pointerType === 'touch' && event.target instanceof Element && event.target.closest('button')) {
        event.preventDefault()
      }
    }}>
      {playing && <TopBar leave={() => go({})} disabled={pressBusy}
        trail={<h1 className="crumb">{challenge ? <a href={pathOf({ game: 'Campaign' })} onClick={event => {
          // Leave a click that opens another tab to the browser.
          if (event.metaKey || event.ctrlKey || event.shiftKey) return
          event.preventDefault()
          go({ game: 'Campaign' })
        }}>Campaign</a> : 'Sandbox'}</h1>}>
        {challenge ? <>
          {setup.notice && <span role="status" className="scene-notice">{setup.notice}</span>}
          {readings.replaying && <button className="bar-tool" onClick={retryChallenge}><RetryIcon />Retry</button>}
        </> : <SceneControls capturePreview={capturePreview} setup={setup} simulation={simulation} readings={readings} history={history} loaded={loaded}
          clean={() => interaction.current?.clean()} clearScene={clearScene} />}
        {settings}
      </TopBar>}

      <div className="workbench">
        {playing && <div className="workbench-sidebar" inert={readings?.replaying}>
          {challenge && activePreset ? (
            <ChallengePanel key={activePreset.id} preset={activePreset} challenge={challenge} command={readings.command} canReplay={readings.canReplay}
              predict={index => {
                simulation?.predictFracture(index)
                refresh()
              }}
              announce={goals => setUnlocked(waiting => [...waiting, ...goals])}
              opening={setup.opening} leave={() => go({ game: 'Campaign' })} retry={retryChallenge} replay={replayChallenge}
              open={preset => go({ game: 'Campaign', level: preset })} />
          ) : <>
            <ObjectCatalogue images={images} enabled={Boolean(readings?.canSpawn || readings?.placing)} availability={availability} start={(id, event) => {
              interaction.current?.startCatalogue(id, event && { id: event.pointerId, element: event.currentTarget })
            }} />
            <PressSetup simulation={simulation} readings={readings} refresh={refresh} />
          </>}
        </div>}

        <section className="stage" aria-label="Compression test" onContextMenu={(event) => event.preventDefault()}>
          <div className="viewport" aria-label="Interactive 3D hydraulic press">
            {simulation
              ? <Workshop capturePreview={capturePreview} simulation={simulation} interaction={interaction} selectedIds={selectedIds} select={select}
                  refresh={refresh} mode={mode} snapping={snapping} quality={quality} paused={!playing} />
              : error
                ? <div className="viewport-message" role="alert">The physics engine could not start.</div>
                : <LoadingMessage />}
          </div>
          {playing && (simulation && readings?.timeline ? (
            <ReplayControls simulation={simulation} timeline={readings.timeline} speed={readings.simulationSpeed} failed={!!challenge?.failure} refresh={refresh} />
          ) : <>
            {!challenge && <>
              {activePreset && (
                <div className="preset-badge" role="group" aria-label="Preset controls">
                  <span aria-live="polite">{activePreset.name}</span>
                  <button disabled={!readings?.canSpawn || setup.opening} aria-label="Restart preset"
                    {...tooltip(`Restart ${activePreset.name}`)} onClick={() => void setup.openSetup(activePreset)}>
                    <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor"
                      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 8a7 7 0 1 1 1.2 6M3 3v5h5" />
                    </svg>
                  </button>
                </div>
              )}
              <SelectionPanel selected={selected} count={selectedIds.length} active={activeSelection} thumbnail={selected && images?.get(selected.definition.id)}
                canEdit={Boolean(readings?.canSpawn)} canResize={canResize} mode={mode} setMode={setMode}
                duplicate={() => interaction.current?.duplicate()} remove={remove} deselect={deselect} />
              <div className={`placement-tools${showRotation ? ' rotating' : ''}`}>
                <button type="button" aria-pressed={snapping} disabled={readings?.placing}
                  {...tooltip('Snap to centres and edges, centre stacks and rotate in 15° steps')}
                  onClick={() => setSnapping(value => !value)}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M4 3v10a8 8 0 0 0 16 0V3h-5v10a3 3 0 0 1-6 0V3ZM4 8h5m6 0h5" />
                  </svg>
                  Snap{snapping && mode === 'rotate' ? ' 15°' : ''}
                </button>
                {showRotation && selected && (
                  <RotationInput key={selected.id} disabled={!readings?.canSpawn} rotate={(axis, angle) => {
                    const applied = simulation?.rotateBy(selected.id, axis, angle)
                    if (applied) refresh()
                    return Boolean(applied)
                  }} />
                )}
              </div>
              {!readings?.placing && damagedSelection && (
                <div className="placement-tools restore-tools">
                  <button type="button" disabled={!readings?.canSpawn} onClick={restoreSelected}
                    {...tooltip('Replace this damaged object at its last placed position, rotation and size')}>
                    Restore object
                  </button>
                  {blockedAtGap !== undefined && blockedAtGap === readings?.gap && (
                    <span role="alert">No room for a fresh copy. Raise the press or move nearby objects.</span>
                  )}
                </div>
              )}
            </>}
            <PressControls simulation={simulation} readings={readings} refresh={refresh} />
          </>)}
        </section>
      </div>
      {playing && <>
        <LeaveDialog dialog={leaveDialog} leave={() => go(leavingFor.current)} />
        <Tooltip />
      </>}
    </main>}
    <AchievementToast goal={unlocked[0]} images={images} done={() => setUnlocked(([, ...waiting]) => waiting)} />
  </>
}
