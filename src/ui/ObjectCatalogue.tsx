import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react'
import { workpieceCatalogue, type WorkpieceId } from '../objects/workpieceDefinitions'
import { getAvailability, loadCatalogue, prioritize, subscribe, type Availability } from '../rendering/catalogueLoader'

const thumbnails = import.meta.glob<string>('../assets/thumbnails/*.webp', { eager: true, query: '?url', import: 'default' })
const images = new Map<string, string>(workpieceCatalogue.map(({ id }) => [id, thumbnails[`../assets/thumbnails/${id}.webp`]]))

export function useCatalogueThumbnails() {
  useEffect(() => { void loadCatalogue() }, [])
  return { images, availability: useSyncExternalStore(subscribe, getAvailability) }
}

export function WorkpieceThumbnail({ src }: { src?: string }) {
  return <span className="workpiece-thumbnail" aria-hidden="true">
    {src && <img src={src} alt="" draggable={false} />}
  </span>
}

// A touch must rest on a tile this long, without moving, before it picks the object up. Moving first scrolls.
const holdMs = 200
const holdSlop = 10

export function ObjectCatalogue({ images, enabled, availability, start }: {
  images?: ReadonlyMap<string, string>
  enabled: boolean
  availability: ReadonlyMap<string, Availability>
  start: (id: WorkpieceId, event?: PointerEvent<HTMLButtonElement>) => void
}) {
  const [query, setQuery] = useState('')
  const search = query.trim().toLowerCase()
  const items = workpieceCatalogue.filter(({ name, catalogueName }) =>
    name.toLowerCase().includes(search) || catalogueName?.toLowerCase().includes(search))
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
      <input type="search" aria-label="Search catalogue" placeholder="Search objects" value={query}
        onChange={event => setQuery(event.target.value)} />
      <div className="catalogue-grid" key={search}>
        {!items.length && <p role="status">No matching objects.</p>}
        {items.map(({ id, name, catalogueName }) => (
          <button key={id} type="button" className="catalogue-item"
            aria-description="Press Enter, move with the arrow keys, then press Enter to place or Escape to cancel."
            title={!enabled ? 'Stop the press and finish replay first' : availability.get(id) === 'failed' ? 'Model failed to load'
              : availability.get(id) !== 'ready' ? 'Loading model…' : 'Drag into the scene or press Enter to place with the arrow keys'}
            disabled={!enabled || availability.get(id) !== 'ready'}
            onPointerEnter={() => prioritize([id])}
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
            <WorkpieceThumbnail src={availability.get(id) === 'failed' ? undefined : images?.get(id)} />
            <span>{availability.get(id) === 'failed' ? `${catalogueName ?? name} unavailable` : catalogueName ?? name}</span>
          </button>
        ))}
      </div>
    </aside>
  )
}
