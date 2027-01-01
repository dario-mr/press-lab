import { expect } from '@playwright/test'
import { test } from './browserTest'

for (const [width, height] of [[1440, 840], [360, 740]]) {
  test(`starts on the mode menu at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Choose a mode' })).toBeVisible()
    await expect(page.locator('.viewport')).toHaveCount(0)
    const cards = page.locator('.mode-grid').getByRole('button')
    await expect(cards).toHaveCount(4)
    for (const name of ['Sandbox', 'Campaign', 'Build Mode', 'Night Shift']) {
      const card = page.getByRole('button', { name, exact: true })
      await expect(card).toBeInViewport({ ratio: 1 })
      await expect(card).toBeEnabled({ enabled: name === 'Sandbox' || name === 'Campaign' })
      await expect(card).not.toContainText(/Resume|Continue|Open sandbox|See assignments/)
    }
    const rows = await cards.evaluateAll(items => items.map(item => item.getBoundingClientRect().top))
    expect(new Set(rows).size).toBe(width === 360 ? 4 : 2)
  })
}

test('leaving a loading assignment keeps Sandbox available and ignores the late result', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('press-lab-stars-defuse-the-bomb', '1'))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  let release!: () => void
  const paused = new Promise<void>(resolve => { release = resolve })
  const snapshot = /dont-wake-the-dog\.bin$/
  await page.route(snapshot, async route => {
    await paused
    await route.continue()
  })
  await page.goto('/')
  await button('Campaign').click()
  const pending = page.waitForRequest(snapshot)
  await button("Play challenge Don't Wake the Dog").click()
  await pending
  await button('Main menu').click()
  await button('Sandbox').click()
  const scenes = button('Scenes')
  await expect(scenes).toBeEnabled()
  const response = page.waitForResponse(snapshot)
  release()
  await (await response).finished()
  await scenes.click()
  await expect(page.getByRole('tab', { name: 'Presets' })).toBeVisible()
  await expect(button('Campaign')).toHaveCount(0)
})

test('leaving while shaders compile keeps the same view for the next mode', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    const read = WebGL2RenderingContext.prototype.getProgramParameter
    WebGL2RenderingContext.prototype.getProgramParameter = function (program, name) {
      const compiling = name === 0x91b1 && !('compiled' in window) // COMPLETION_STATUS_KHR
      if (compiling) Object.assign(window, { waiting: true })
      return compiling ? false : read.call(this, program, name)
    }
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  await button('Campaign').click()
  await button('Play challenge Save the Egg').click()
  await page.waitForFunction(() => 'waiting' in window)
  const view = (await page.locator('.viewport canvas').elementHandle())!
  await button('Back to campaign').click()
  await button('Main menu').click()
  await page.evaluate(() => Object.assign(window, { compiled: true }))
  await button('Sandbox').click()
  await expect(page.getByText('Building up pressure…')).toBeHidden({ timeout: 20000 })
  // A second renderer would leak the first.
  expect(await page.locator('.viewport canvas').evaluate((canvas, before) => canvas === before, view)).toBe(true)
  expect(errors).toEqual([])
})

for (const [width, height] of [[1200, 800], [800, 800], [360, 740], [320, 640]]) {
  test(`keeps the bar in place and in one piece on every screen at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const trail = page.getByRole('navigation', { name: 'Breadcrumb' })
    const mark = async () => Math.round((await trail.locator('.press-mark').boundingBox())!.x)
    const fits = async () => {
      const tops = await page.locator('.intro .bar-tool:visible').evaluateAll(items =>
        items.map(item => Math.round(item.getBoundingClientRect().top)))
      expect(new Set(tops).size).toBe(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }
    await page.goto('/')
    await button('Campaign').click()
    await expect(trail.getByRole('heading')).toHaveText('Campaign')
    const left = await mark()
    await fits()
    await button('Play challenge Save the Egg').click()
    await expect(button('Back to campaign')).toBeVisible()
    await expect(trail.getByRole('heading')).toHaveText('Campaign')
    expect(await mark()).toBe(left)
    await fits()
    await button('Back to campaign').click()
    await button('Main menu').click()
    await button('Sandbox').click()
    await button('Scenes').click()
    await button("Open preset The World's Worst Jenga").click()
    const preset = page.getByRole('group', { name: 'Preset controls' })
    await expect(preset).toHaveText("The World's Worst Jenga")
    await expect(preset.getByRole('button')).toBeInViewport({ ratio: 1 })
    expect(await mark()).toBe(left)
    await fits()
    if (width <= 768) return
    const edge = async (selector: string) => (await page.locator(selector).boundingBox())!.x
    expect(await edge('.history-tools')).toBeCloseTo(await edge('.stage'), 0)
  })
}
