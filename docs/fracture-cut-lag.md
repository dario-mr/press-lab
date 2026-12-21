# Laptop and ceramic tile fracture costs

The first fracture compiles shaders unless the renderer warms them up at load.
Every subsequent contact still generates a new pattern. A cached model saves
preparation time, but the display must cut the surfaces for that particular hit.

## Measurements

Median time in `fracturePieces` for six fresh flat-head patterns in headless
Chromium on the same machine, after loading and preparing the real GLBs.

| Model | Before (9c5cde0) | After |
|---|---:|---:|
| Laptop | 105.4 ms | 19.8 ms |
| Ceramic tile | 51.8 ms | 14.6 ms |

These numbers cover the CPU work to produce display pieces, including children
for secondary breaks. Physics, batch construction and GPU upload take additional
time. A laptop cut alone can still exceed a 60 Hz frame budget.

## How the cut works

- Cache a bounding box for every 32 consecutive triangles. For each material
  range, reject blocks outside the cell, copy blocks entirely inside and clip
  individual triangles in the remaining blocks. This preserves source order
  without sorting or deduplicating candidates.
- Test the planes directly against each block. The laptop skin extends beyond
  the collision shape, so its exterior faces must never truncate the display.
  Unbroken panels need only a copy of the deck or screen material ranges.
- Split triangles using two reusable polygon buffers. Only planes crossing the
  original triangle can cut the remaining polygon. Each plane can add at most
  one vertex to a convex polygon.
- Rebuild rest positions after adding caps. Carrying them through clipping
  would interpolate the same positions twice.

## Reproducing the comparison

Run `pnpm dev` and temporarily export `fracturePieces` from
`src/rendering/fractureDisplay.ts`. On a fresh page, run this in the browser
console. Each call to `contactFracture` creates a fresh definition to avoid
hitting the template cache. The first three cuts exercise other heads before
the six timed flat-head cuts.

```js
const { workpieceDefinitions } = await import('/src/objects/workpieceDefinitions.ts')
const { contactFracture } = await import('/src/objects/contactFracture.ts')
const { loadWorkpieceAsset } = await import('/src/rendering/workpieceAssets.ts')
const { prepareFractureModel, fracturePieces } = await import('/src/rendering/fractureDisplay.ts')
for (const id of ['laptop', 'tile']) {
  await loadWorkpieceAsset(id)
  const model = workpieceDefinitions[id]
  prepareFractureModel(model)
  const times = []
  for (const head of ['wedge', 'point', 'cylinder', ...Array(6).fill('flat')]) {
    const hit = contactFracture(model, { head, point: [0, 0, 0], rotation: [0, 0, 0, 1] })
    const start = performance.now()
    fracturePieces(hit, 100) // Sentinel material index for caps in this CPU-only test.
    if (head === 'flat') times.push(performance.now() - start)
  }
  console.log(id, times)
}
```
