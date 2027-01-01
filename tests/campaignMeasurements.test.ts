import { expect, it } from 'vitest'
import { fruitCoverage, greenArea } from '../src/simulation/campaignMeasurements'
import { paintCell } from '../src/simulation/bedPaint'
import type { Mark } from '../src/simulation/trial'

it('counts overlapping fruit prints once and clips the wet footprint to the bed', () => {
  const print: Mark = { kind: 'pulp', x: 0, y: 0, z: 0, turn: 0, size: 0.4, color: 0 }
  const sample = fruitCoverage()
  expect(sample([{ ...print, head: 'flat' }, { ...print, kind: 'powder' }, { ...print, x: 2 }])).toBe(0)
  const area = sample([print])
  expect(area).toBeGreaterThan(0)
  expect(sample([print, { ...print }])).toBe(area)
  const edge = fruitCoverage()([{ ...print, x: 0.985 }])
  expect(edge).toBeGreaterThan(0)
  expect(edge).toBeLessThan(area)
  expect(sample([])).toBe(area)
})

it('counts only visible blue and yellow mixed in the same square with little red', () => {
  const amounts = new Float32Array([
    0.01, 0, 0,  0, 0.01, 0,  // Separate patches.
    0.001, 0.001, 0,           // Below the visible film.
    0.01, 0.01, 0.01,          // Muddy.
    0.01, 0.001, 0,            // Too little yellow.
  ])
  const paint = { amounts, flowing: false, revision: 1 }
  expect(greenArea(paint)).toBe(0)
  amounts[1] = amounts[3] = 0.01
  expect(greenArea(paint)).toBe(Math.floor(2 * (paintCell * 100) ** 2))
})
