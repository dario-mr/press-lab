import type { BufferGeometry } from 'three'
import { outlineCopies, outlineLayer, outlines } from '../rendering/workpieceVisual'

/** A line around everything the object covers on screen. Never on the object itself. */
export function SelectionOutline({ geometry }: { geometry: BufferGeometry }) {
  // Every mask comes before the first line, so objects selected together share one outline.
  const shared = { layers: outlineLayer, raycast: () => null, frustumCulled: false, userData: { outline: true } }
  return <>
    <mesh {...shared} geometry={geometry} renderOrder={1}><primitive attach="material" object={outlines.mask} /></mesh>
    <instancedMesh {...shared} args={[geometry, outlines.line, outlineCopies]} renderOrder={2} />
  </>
}
