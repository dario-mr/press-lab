import { expect } from '@playwright/test'
import { test } from './browserTest'

test('ambient shading respects material groups and rejects unrelated depths', async ({ page }) => {
  const errors: string[] = []
  page.on('console', message => {
    if (message.type() === 'error' || message.text().includes('GL_INVALID')) errors.push(message.text())
  })
  // Load the fixture through Vite without starting the game or warming up unrelated shaders.
  await page.route('**/lighting.html', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.goto('/lighting.html')
  const { shaded, moved, neutral } = await page.evaluate(async path => {
    const fixture: typeof import('./ambientFixture') = await import(path)
    return fixture.sampleAmbient()
  }, '/tests/ambientFixture.ts')
  expect(errors).toEqual([])
  expect(neutral[0]).toBeGreaterThan(100)
  expect(shaded[0]).toBeLessThan(neutral[0] - 4)
  expect(Math.abs(shaded[1] - neutral[1])).toBeLessThanOrEqual(2)
  expect(moved).toEqual(neutral)
})
