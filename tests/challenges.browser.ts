import { expect } from '@playwright/test'
import { deflateRawSync } from 'node:zlib'
import { test } from './browserTest'
import type { Page } from '@playwright/test'

async function complete(page: Page, ...ids: string[]) {
  await page.addInitScript(levels => {
    for (const id of levels) localStorage.setItem('press-lab-stars-' + id, '1')
  }, ids)
}

test('wins with the keyboard, moves on to the next challenge and returns to the sandbox', async ({ page }) => {
  test.setTimeout(90000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  await button('Scenes').click()
  await button('Open preset Jawbreaker').click()
  await button('Scenes').click()
  await button('Challenges').click()
  await expect(page.getByRole('button', { name: /^Play challenge / })).toHaveCount(6)
  await button('Play challenge Save the Egg').click()
  const panel = page.getByRole('region', { name: 'Challenge' })
  await expect(panel).toContainText('Save the Egg')
  await expect(button('Undo')).toBeHidden()
  await expect(button('Reset press')).toBeHidden()
  await page.keyboard.press('Control+z')
  await page.keyboard.press(']')
  await page.keyboard.press('Delete')
  await page.keyboard.down('ArrowDown')
  await expect(panel).toContainText('Targets · 1 / 1', { timeout: 35000 })
  await page.keyboard.up('ArrowDown')
  await expect(panel).toContainText('Challenge complete', { timeout: 20000 })
  await expect(button('Lower')).toBeDisabled()
  await expect(panel.getByRole('img')).toHaveAccessibleName(/[23] of 3 stars/)
  const best = await panel.getByText(/^Best /).innerText()
  expect(best).toMatch(/^Best [23] \/ 3$/)
  await button('Watch replay').click()
  await button('Exit replay').click()
  await expect(panel).toContainText('Challenge complete')
  await button('Next: Safe Parking').click()
  await expect(panel).toContainText('Targets · 0 / 1')
  await expect(panel).toContainText('Protect · The car')
  await expect(panel).toContainText('Best 0 / 3')
  await expect(button('Lower')).toBeEnabled()
  await button('Exit challenge').click()
  await expect(page.getByRole('group', { name: 'Preset controls' })).toHaveText('Jawbreaker')
  await button('Undo').click()
  await expect(button('Restart preset')).toBeHidden()
  await page.reload()
  await button('Scenes').click()
  await page.getByRole('tab', { name: 'Campaign' }).click()
  await expect(button('Continue · Safe Parking')).toBeEnabled()
  await expect(button('Play challenge Safe Parking')).toHaveAttribute('aria-current', 'step')
  await expect(button('Play challenge Save the Egg').getByRole('img')).toHaveAccessibleName(`${best.split(' ')[1]} of 3 stars`)
  await button('Play challenge Save the Egg').click()
  await expect(panel).toContainText(best)
})

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`explains a loss, replays it and retries in one action with motion ${reducedMotion}`, async ({ page }) => {
    test.setTimeout(60000)
    await page.emulateMedia({ reducedMotion })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await page.goto('/')
    await button('Scenes').click()
    await button('Play challenge Save the Egg').click()
    const panel = page.getByRole('region', { name: 'Challenge' })
    await expect(panel).toContainText('Protect · The egg')
    await expect(button('Watch replay')).toBeDisabled()
    await page.keyboard.down('s')
    await expect(panel).toContainText('The egg broke.', { timeout: 20000 })
    await expect(button('Watch replay')).toBeEnabled({ timeout: 10000 })
    await page.keyboard.up('s')
    await expect(page.getByRole('button', { name: /^Next/ })).toBeHidden()
    await button('Watch replay').click()
    const track = page.getByRole('slider', { name: 'Replay timeline' })
    const position = async () => Number(await track.inputValue())
    if (reducedMotion === 'reduce') {
      // It opens paused on the failure.
      await expect.poll(position).toBeGreaterThan(300)
      const opened = await position()
      await page.keyboard.press('f')
      await page.waitForTimeout(300)
      expect(await position()).toBe(opened)
    } else await expect(button('Pause')).toBeVisible()
    await page.locator('.intro').getByRole('button', { name: 'Retry' }).click()
    await expect(track).toBeHidden()
    await expect(panel).toContainText('Targets · 0 / 1')
    await expect(button('Lower')).toBeEnabled()
  })
}

test('leaves the challenge to open a shared link, and undoes back to the sandbox', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const code = deflateRawSync(JSON.stringify(['point', 'none', 0.6, 20000, []])).toString('base64url')
  await complete(page, 'safe-parking')
  await page.goto('/')
  await button('Scenes').click()
  await button('Open preset Jawbreaker').click()
  await button('Scenes').click()
  await button('Play challenge Last Bulb').click()
  await expect(button('Exit challenge')).toBeVisible()
  await page.evaluate(hash => { location.hash = hash }, `#scene=${code}`)
  await expect(button('Exit challenge')).toBeHidden()
  await expect(button('Point')).toHaveAttribute('aria-pressed', 'true')
  await button('Undo').click()
  await expect(page.getByRole('group', { name: 'Preset controls' })).toHaveText('Jawbreaker')
})

test.describe('mobile challenge', () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true })
  test('wins a baked challenge by touch and returns to the sandbox', async ({ page, context }) => {
    test.setTimeout(90000)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await complete(page, 'save-the-egg', 'safe-parking', 'last-bulb', 'mission-impossible', 'defuse-the-bomb')
    await page.goto('/')
    await button('Scenes').tap()
    await page.getByRole('tab', { name: 'Campaign' }).tap()
    const picker = page.getByRole('tabpanel', { name: 'Campaign' })
    // The grid extends into the dialog padding to leave space for focus rings.
    for (const area of [page.getByRole('dialog', { name: 'Scenes' }), picker.locator('.campaign-grid')]) {
      await expect.poll(() => area.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    }
    await button("Continue · Don't Wake the Dog").tap()
    const panel = page.getByRole('region', { name: 'Challenge' })
    await expect(button('Lower')).toBeEnabled()
    await expect(button('Remove all')).toBeHidden()
    await expect(panel.getByRole('status')).toBeInViewport({ ratio: 1 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    const box = (await button('Lower').boundingBox())!
    const touch = await context.newCDPSession(page)
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    })
    // There is about half a second to let go. Check every frame instead of using the slower assertion polling.
    await page.waitForFunction(() => document.querySelector('.challenge-panel')?.textContent?.includes('Targets · 1 / 1'), undefined, { timeout: 35000 })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await touch.detach()
    await expect(panel).toContainText('Challenge complete', { timeout: 20000 })
    await button('Retry').tap()
    await expect(panel).toContainText('Targets · 0 / 1')
    await button('Exit challenge').tap()
    await button('Scenes').tap()
    await expect(picker).toContainText('All assignments complete')
    await expect(picker.getByRole('button', { name: /^Play challenge / })).toHaveCount(6)
    await expect(picker.locator('[aria-current=step]')).toHaveCount(0)
  })
})

test.describe('sideways phone', () => {
  test.use({ viewport: { width: 568, height: 320 }, hasTouch: true, isMobile: true })
  test('keeps the target count, buttons and press controls in view', async ({ page }) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await complete(page, 'safe-parking')
    await page.goto('/')
    await button('Scenes').tap()
    await button('Play challenge Last Bulb').tap()
    const panel = page.getByRole('region', { name: 'Challenge' })
    await expect(panel.getByRole('status')).toContainText('Targets · 0 / 4')
    for (const item of [panel.getByRole('status'), button('Retry'), button('Watch replay'), button('Lower')]) {
      await expect(item).toBeInViewport({ ratio: 1 })
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
})

test('shows the first objective and keeps locked assignments available as sandbox presets', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  await button('Scenes').click()
  await page.keyboard.press('End')
  await expect(page.getByRole('tab', { name: 'Campaign' })).toBeFocused()
  await expect(button('Start · Save the Egg')).toBeEnabled()
  await expect(button("Play challenge Don't Wake the Dog")).toBeInViewport({ ratio: 1 })
  await expect(button('Play challenge Save the Egg')).toHaveAccessibleDescription(/keep the egg intact/)
  await expect(button('Play challenge Safe Parking')).toBeDisabled()
  await page.getByRole('tab', { name: 'Presets' }).click()
  await expect(button('Play challenge Safe Parking')).toBeDisabled()
  await button('Open preset Safe Parking').click()
  await expect(button('Exit challenge')).toBeHidden()
  await expect(page.getByRole('slider', { name: 'Ram speed', exact: true })).toBeEnabled()
})

test('one star opens the next assignment from the picker', async ({ page }) => {
  await complete(page, 'save-the-egg')
  await page.goto('/')
  await page.getByRole('button', { name: 'Scenes', exact: true }).click()
  await page.getByRole('tab', { name: 'Campaign' }).click()
  await expect(page.getByRole('button', { name: 'Play challenge Last Bulb' })).toBeDisabled()
  await page.getByRole('button', { name: 'Continue · Safe Parking' }).click()
  await expect(page.getByRole('region', { name: 'Challenge' })).toContainText('Safe Parking')
})
