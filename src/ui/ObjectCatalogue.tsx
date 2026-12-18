import { useEffect, useState, type PointerEvent } from 'react'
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

export function ObjectCatalogue({ images, enabled, availableAssets, start }: {
  images?: ReadonlyMap<string, string>
  enabled: boolean
  availableAssets: ReadonlyMap<string, boolean>
  start: (id: WorkpieceId, event?: PointerEvent<HTMLButtonElement>) => void
}) {
  return (
    <aside className="catalogue" aria-labelledby="catalogue-title" onContextMenu={(event) => event.preventDefault()}>
      <h2 id="catalogue-title">Catalogue</h2>
      <p>Drag into the scene</p>
      <div className="catalogue-grid">
        {workpieceCatalogue.map(({ id, name, catalogueName }) => (
          <button key={id} type="button" className="catalogue-item"
            disabled={!enabled || (hasWorkpieceAsset(id) && !availableAssets.get(id))}
            onDragStart={(event) => event.preventDefault()}
            onPointerDown={(event) => {
              if (event.button === 0 && event.isPrimary) start(id, event)
            }}
            onClick={(event) => { if (event.detail === 0) start(id) }}>
            <WorkpieceThumbnail src={availableAssets.get(id) === false ? undefined : images?.get(id)} />
            <span>{availableAssets.get(id) === false ? `${catalogueName ?? name} unavailable` : catalogueName ?? name}</span>
          </button>
        ))}
      </div>
    </aside>
  )
}
