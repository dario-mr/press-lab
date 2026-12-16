import { useEffect, useState, type PointerEvent } from 'react'
import { workpieceCatalogue, type WorkpieceId } from '../objects/workpieceDefinitions'
import { makeThumbnails } from './workpieceVisual'

export function useCatalogueThumbnails() {
  const [images, setImages] = useState<ReadonlyMap<string, string>>()
  useEffect(() => {
    try {
      setImages(makeThumbnails(workpieceCatalogue))
    } catch (error) {
      console.warn('Workpiece previews require WebGL.', error)
    }
  }, [])
  return images
}

export function WorkpieceThumbnail({ src }: { src?: string }) {
  return <span className="workpiece-thumbnail" aria-hidden="true">
    {src && <img src={src} alt="" draggable={false} />}
  </span>
}

export function ObjectCatalogue({ images, enabled, start }: {
  images?: ReadonlyMap<string, string>
  enabled: boolean
  start: (id: WorkpieceId, event?: PointerEvent<HTMLButtonElement>) => void
}) {
  return (
    <aside className="catalogue" aria-labelledby="catalogue-title" onContextMenu={(event) => event.preventDefault()}>
      <h2 id="catalogue-title">Catalogue</h2>
      <p>Drag into the scene</p>
      <div className="catalogue-grid">
        {workpieceCatalogue.map(({ id, name, catalogueName }) => (
          <button key={id} type="button" className="catalogue-item" title={name} disabled={!enabled}
            onDragStart={(event) => event.preventDefault()}
            onPointerDown={(event) => {
              if (event.button === 0 && event.isPrimary) start(id, event)
            }}
            onClick={(event) => { if (event.detail === 0) start(id) }}>
            <WorkpieceThumbnail src={images?.get(id)} />
            <span>{catalogueName ?? name}</span>
          </button>
        ))}
      </div>
    </aside>
  )
}
