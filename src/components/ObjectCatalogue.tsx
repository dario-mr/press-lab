import { useEffect, useState, type PointerEvent } from 'react'
import { workpieceCatalogue, type WorkpieceId } from '../objects/workpieceDefinitions'
import { makeThumbnails } from './workpieceVisual'
import { hasWorkpieceAsset, loadWorkpieceAssets } from './workpieceAssets'

export function useCatalogueThumbnails() {
  const [images, setImages] = useState<ReadonlyMap<string, string>>()
  const [availableAssets, setAvailableAssets] = useState<ReadonlySet<string>>()
  useEffect(() => {
    let active = true
    loadWorkpieceAssets().then((available) => {
      if (!active) return
      setAvailableAssets(available)
      setImages(makeThumbnails(workpieceCatalogue.filter(({ id }) => !hasWorkpieceAsset(id) || available.has(id))))
    }).catch((error: unknown) => {
      console.warn('Workpiece previews require WebGL.', error)
    })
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
  availableAssets?: ReadonlySet<string>
  start: (id: WorkpieceId, event?: PointerEvent<HTMLButtonElement>) => void
}) {
  return (
    <aside className="catalogue" aria-labelledby="catalogue-title" onContextMenu={(event) => event.preventDefault()}>
      <h2 id="catalogue-title">Catalogue</h2>
      <p>Drag into the scene</p>
      <div className="catalogue-grid">
        {workpieceCatalogue.map(({ id, name, catalogueName }) => (
          <button key={id} type="button" className="catalogue-item"
            disabled={!enabled || (hasWorkpieceAsset(id) && !availableAssets?.has(id))}
            onDragStart={(event) => event.preventDefault()}
            onPointerDown={(event) => {
              if (event.button === 0 && event.isPrimary) start(id, event)
            }}
            onClick={(event) => { if (event.detail === 0) start(id) }}>
            <WorkpieceThumbnail src={images?.get(id)} />
            <span>{hasWorkpieceAsset(id) && availableAssets && !availableAssets.has(id) ? `${catalogueName ?? name} unavailable` : catalogueName ?? name}</span>
          </button>
        ))}
      </div>
    </aside>
  )
}
