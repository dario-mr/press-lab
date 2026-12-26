import { expect, it } from 'vitest'
import { workpieceCatalogue } from '../src/objects/workpieceDefinitions'

it('ships one small thumbnail for each catalogue object', () => {
  const files = import.meta.glob<string>('../src/assets/thumbnails/*', { eager: true, query: '?inline', import: 'default' })
  expect(Object.keys(files).sort()).toEqual(workpieceCatalogue.map(({ id }) => `../src/assets/thumbnails/${id}.webp`).sort())
  // They all download at the start. A bake that skips the downsampling is fifty times larger.
  for (const [file, data] of Object.entries(files)) expect(atob(data.split(',')[1]).length, file).toBeLessThan(32_000)
})
