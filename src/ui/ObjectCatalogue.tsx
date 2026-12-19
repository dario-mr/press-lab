import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { workpieceCatalogue, type WorkpieceId } from '../objects/workpieceDefinitions'
import { hasWorkpieceAsset, loadWorkpieceAsset } from '../rendering/workpieceAssets'

const thumbnails = import.meta.glob<string>('../assets/thumbnails/*.png', { eager: true, query: '?url', import: 'default' })
const images = new Map<string, string>(workpieceCatalogue.map(({ id }) => [id, thumbnails[`../assets/thumbnails/${id}.png`]]))

export function useCatalogueThumbnails() {
  const [availableAssets, setAvailableAssets] = useState(new Map<string, boolean>())
  useEffect(() => {
    let active = true
    function mark(id: string, ready: boolean) {
      if (active) setAvailableAssets((previous) => new Map(previous).set(id, ready))
    }
    for (const { id } of workpieceCatalogue) {
      if (!hasWorkpieceAsset(id)) continue
      loadWorkpieceAsset(id).then(() => mark(id, true), (error) => {
        console.warn(`The ${id} model could not load.`, error)
        mark(id, false)
      })
    }
    return () => { active = false }
  }, [])
  return { images, availableAssets }
}

export function WorkpieceThumbnail({ src }: { src?: string }) {
  return <span className="workpiece-thumbnail" aria-hidden="true">
    {src && <img src={src} alt="" draggable={false} />}
  </span>
}

// A touch must rest on a tile this long, without moving, before it picks the object up. Moving first scrolls.
const holdMs = 200
const holdSlop = 10

export function ObjectCatalogue({ images, enabled, availableAssets, start }: {
  images?: ReadonlyMap<string, string>
  enabled: boolean
  availableAssets: ReadonlyMap<string, boolean>
  start: (id: WorkpieceId, event?: PointerEvent<HTMLButtonElement>) => void
}) {
  const hold = useRef<{ timer: number; x: number; y: number; id: number }>(undefined)
  const dragging = useRef(false)
  const clearHold = () => {
    if (hold.current) window.clearTimeout(hold.current.timer)
    hold.current = undefined
  }
  useEffect(() => {
    const end = () => { dragging.current = false }
    // Once an object is picked up, stop the browser from turning the same touch into a scroll.
    const block = (event: TouchEvent) => { if (dragging.current && event.cancelable) event.preventDefault() }
    document.addEventListener('touchmove', block, { passive: false })
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => {
      document.removeEventListener('touchmove', block)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      clearHold()
    }
  }, [])

  return (
    <aside className="catalogue" aria-labelledby="catalogue-title" onContextMenu={(event) => event.preventDefault()}>
      <h2 id="catalogue-title">Catalogue</h2>
      <p>
        <span className="hint-pointer">Drag into the scene</span>
        <span className="hint-touch">Hold and drag into the scene</span>
      </p>
      <div className="catalogue-grid">
        {workpieceCatalogue.map(({ id, name, catalogueName }) => (
          <button key={id} type="button" className="catalogue-item"
            disabled={!enabled || (hasWorkpieceAsset(id) && !availableAssets.get(id))}
            onDragStart={(event) => event.preventDefault()}
            onPointerDown={(event) => {
              if (event.button !== 0 || !event.isPrimary) return
              if (event.pointerType !== 'touch') return start(id, event)
              clearHold()
              const button = event.currentTarget
              const { clientX: x, clientY: y, pointerId } = event
              hold.current = {
                x, y, id: pointerId,
                timer: window.setTimeout(() => {
                  hold.current = undefined
                  dragging.current = true
                  navigator.vibrate?.(8)
                  start(id, { pointerId, currentTarget: button } as PointerEvent<HTMLButtonElement>)
                }, holdMs),
              }
            }}
            onPointerMove={(event) => {
              const pending = hold.current
              if (pending && event.pointerId === pending.id
                && Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > holdSlop) clearHold()
            }}
            onPointerUp={clearHold}
            onPointerCancel={clearHold}
            onClick={(event) => { if (event.detail === 0) start(id) }}>
            <WorkpieceThumbnail src={availableAssets.get(id) === false ? undefined : images?.get(id)} />
            <span>{availableAssets.get(id) === false ? `${catalogueName ?? name} unavailable` : catalogueName ?? name}</span>
          </button>
        ))}
      </div>
    </aside>
  )
}
