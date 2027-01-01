import { expect, type Page } from '@playwright/test'
import { PerspectiveCamera, Vector3 } from 'three'
import { framePress, homePosition, homeTarget } from '../src/scene/pressView'
import { test } from './browserTest'

type Point = [number, number, number]

async function sandbox(page: Page, url = '/') {
  await page.goto(url)
  const canvas = page.locator('.viewport canvas')
  const catalogue = page.getByRole('complementary', { name: 'Catalogue' })
  const selection = page.getByRole('region', { name: 'Selected object' })
  const clear = page.getByRole('button', { name: 'Remove all' })
  const reset = page.getByRole('button', { name: 'Reset press' })
  // Wait for the renderer to size the canvas before projecting scene coordinates.
  await expect.poll(async () => (await canvas.boundingBox())?.width ?? 0).toBeGreaterThan(500)
  const box = (await canvas.boundingBox())!
  const camera = new PerspectiveCamera()
  framePress(camera, box.width, box.height)
  camera.position.fromArray(homePosition)
  camera.lookAt(...homeTarget)
  camera.updateMatrixWorld()
  await expect(catalogue.getByRole('button', { name: 'Can', exact: true })).toBeEnabled()

  function project([x, y, z]: Point): [number, number] {
    const point = new Vector3(x, y, z).project(camera)
    return [box.x + (point.x + 1) * box.width / 2, box.y + (1 - point.y) * box.height / 2]
  }

  async function aim(point: Point) {
    await page.mouse.move(...project(point), { steps: 6 })
  }

  async function drag(name: string, point: Point) {
    const tile = catalogue.getByRole('button', { name, exact: true })
    // Each tile waits for its own model and textures.
    await expect(tile).toBeEnabled()
    await tile.scrollIntoViewIfNeeded()
    const item = (await tile.boundingBox())!
    await page.mouse.move(item.x + item.width / 2, item.y + item.height / 2)
    await page.mouse.down()
    await aim(point)
  }

  async function drop(name: string, point: Point) {
    await drag(name, point)
    await expect(canvas).toHaveAttribute('data-placement', 'valid')
    await page.mouse.up()
    await expect(canvas).not.toHaveAttribute('data-placement')
  }

  return { canvas, box, camera, selection, clear, reset, project, aim, drag, drop }
}

test('creates from the catalogue, stacks on the bed, selects by click, and operates the press manually', async ({ page }) => {
  const { canvas, box, selection, clear, reset, drop, project } = await sandbox(page)
  const pressControl = page.getByRole('region', { name: 'Press control' })
  const catalogue = page.getByRole('complementary', { name: 'Catalogue' })
  const catalogueBox = (await catalogue.boundingBox())!
  await expect(selection).toHaveCount(0)
  const pressBox = (await pressControl.boundingBox())!
  expect(catalogueBox.x + catalogueBox.width).toBeLessThan(box.x)
  expect(pressBox.x + pressBox.width / 2).toBeCloseTo(box.x + box.width / 2, 1)
  expect(box.y + box.height - pressBox.y - pressBox.height).toBeCloseTo(7)
  expect(pressBox.width).toBeLessThan(box.width / 2)
  const originalPressY = (await pressControl.boundingBox())!.y

  await drop('Brick', [0, 0, 0.44])
  await expect(selection.getByText('Clay brick')).toBeVisible()
  const actions = selection.getByRole('group', { name: 'Object actions' })
  await expect(actions.getByRole('button')).toHaveCount(5)
  const toolbarBox = (await actions.boundingBox())!
  expect(toolbarBox.x).toBeGreaterThan(box.x)
  expect(toolbarBox.y).toBeGreaterThan(box.y)
  const [first, ...others] = await actions.getByRole('button').evaluateAll((buttons) =>
    buttons.map(button => button.getBoundingClientRect().toJSON()))
  const spacing = others[0].x - first.right
  expect(first.x).toBeCloseTo(toolbarBox.x)
  expect(others.at(-1)!.right).toBeCloseTo(toolbarBox.x + toolbarBox.width)
  for (const [index, button] of others.entries()) {
    const previous = index === 0 ? first : others[index - 1]
    expect(button.x - previous.right).toBeCloseTo(spacing, 1)
    expect(button.y).toBe(first.y)
  }
  const move = actions.getByRole('button', { name: 'Move', exact: true })
  await expect(move).toHaveAttribute('aria-pressed', 'true')
  await move.hover()
  const moveTooltip = page.getByRole('tooltip')
  await expect(moveTooltip).toHaveText('Move (G)')
  await expect(moveTooltip).toHaveCSS('font-size', '13px')
  // An open tooltip must not block the shortcuts.
  await page.keyboard.press('r')
  await expect(actions.getByRole('button', { name: 'Rotate' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('g')
  await expect(move).toHaveAttribute('aria-pressed', 'true')
  await expect(selection.getByRole('button', { name: 'Resize' })).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(async () => (await pressControl.boundingBox())!.y).toBe(originalPressY)

  await drop('Can', [0, 0.36, 0.44])
  await expect(selection.getByText('Aluminium can')).toBeVisible()
  await selection.getByRole('button', { name: 'Deselect object' }).click()
  await expect(selection).toHaveCount(0)
  await expect(selection.getByRole('button', { name: 'Deselect object' })).toHaveCount(0)
  await page.mouse.click(...project([0, 0.90, 0.44]))
  await expect(selection.getByText('Aluminium can')).toBeVisible()
  await expect(selection.getByRole('button', { name: 'Resize' })).toBeEnabled()
  await page.mouse.click(...project([0, 0.22, 0.61]))
  await expect(selection.getByText('Clay brick')).toBeVisible()
  await page.mouse.click(box.x + 30, box.y + box.height / 2)
  await expect(selection).toHaveCount(0)

  await expect(page.getByRole('button', { name: 'Run experiment' })).toHaveCount(0)
  const playback = pressControl.getByRole('slider', { name: 'Playback speed' })
  await expect(playback).toHaveAttribute('aria-valuetext', 'Normal 1×')
  await playback.press('PageDown')
  await expect(playback).toHaveAttribute('aria-valuetext', 'Slow ½×')
  await playback.press('PageDown')
  await expect(playback).toHaveAttribute('aria-valuetext', 'Extra slow ¼×')
  await playback.press('End')
  await expect(playback).toHaveAttribute('aria-valuetext', 'Normal 1×')
  await playback.blur()
  await page.keyboard.down('ArrowDown')
  await expect(reset).toBeEnabled()
  await page.keyboard.up('ArrowDown')
  await expect(page.getByRole('button', { name: /Pause|Resume/ })).toHaveCount(0)
  await reset.click()
  await expect(reset).toBeDisabled()
  await expect(clear).toBeEnabled()
  await clear.click()
  await expect(clear).toBeDisabled()
  await expect(selection).toHaveCount(0)
  const lower = page.getByRole('button', { name: 'Lower', exact: true })
  await lower.hover()
  await lower.focus()
  await page.keyboard.down('Enter')
  await expect(lower).toHaveAttribute('data-active', 'true')
  await expect(lower).toHaveCSS('background-color', 'rgb(73, 55, 28)')
  await expect(lower).toHaveCSS('color', 'rgb(255, 242, 198)')
  await expect(lower.getByText('↓')).toHaveCSS('color', 'rgb(255, 242, 198)')
  await expect(page.getByRole('button', { name: 'Raise', exact: true })).toBeEnabled()
  await page.keyboard.up('Enter')
  await expect(lower).toHaveAttribute('data-active', 'false')

  // Holding the arrow keys anywhere drives the press like the buttons.
  const raise = page.getByRole('button', { name: 'Raise', exact: true })
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.down('ArrowDown')
  await expect(lower).toHaveAttribute('data-active', 'true')
  await page.keyboard.up('ArrowDown')
  await expect(lower).toHaveAttribute('data-active', 'false')
  await page.keyboard.down('ArrowUp')
  await expect(raise).toHaveAttribute('data-active', 'true')
  await page.keyboard.up('ArrowUp')
  await expect(raise).toHaveAttribute('data-active', 'false')
  // W and S do the same, even if Caps Lock changes while one is held.
  for (const [down, up, button] of [['s', 's', lower], ['w', 'w', raise], ['S', 'S', lower], ['W', 'w', raise]] as const) {
    await page.keyboard.down(down)
    await expect(button).toHaveAttribute('data-active', 'true')
    await page.keyboard.up(up)
    await expect(button).toHaveAttribute('data-active', 'false')
  }
  // A focused slider owns its arrow keys.
  const travelSpeed = page.getByRole('slider', { name: 'Ram speed', exact: true })
  await travelSpeed.focus()
  await page.keyboard.down('ArrowDown')
  await expect(travelSpeed).toHaveValue('0.55')
  await expect(lower).toHaveAttribute('data-active', 'false')
  await page.keyboard.up('ArrowDown')
  await page.keyboard.press('ArrowLeft')
  await expect(travelSpeed).toHaveValue('0.5')
  // A slider used with the pointer lets go of the arrow keys.
  await travelSpeed.click()
  await expect(travelSpeed).not.toBeFocused()
  await page.keyboard.down('ArrowDown')
  await expect(lower).toHaveAttribute('data-active', 'true')
  await page.keyboard.up('ArrowDown')

  await page.setViewportSize({ width: 1180, height: 720 })
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBeLessThan(box.width)
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(720)
})

test('compiles every shader before it is needed', async ({ page }) => {
  await page.addInitScript(() => {
    const state = Object.assign(window, { linked: 0, linkedAt: 0 })
    const link = WebGL2RenderingContext.prototype.linkProgram
    WebGL2RenderingContext.prototype.linkProgram = function (program) {
      state.linked++
      state.linkedAt = performance.now()
      link.call(this, program)
    }
  })
  const linked = () => page.evaluate(() => (window as unknown as { linked: number }).linked)
  const failures: string[] = []
  page.on('console', message => { if (message.text().includes('GL_INVALID')) failures.push(message.text()) })
  const { drop, clear } = await sandbox(page)
  await page.waitForFunction(() => {
    const { linked, linkedAt } = window as unknown as { linked: number; linkedAt: number }
    return linked > 100 && performance.now() - linkedAt > 2000
  }, undefined, { timeout: 30_000 })
  const ready = await linked()
  // The bottle refracts the others, which draws them with a second set of programs.
  await drop('Bottle', [-0.7, 0, 0.3])
  await drop('Brick', [0.5, 0, 0.4])
  await drop('Geode', [0.5, 0, -0.5])
  // Its peel has a colour map, which shadows of the whole apple use beside loose pieces.
  await drop('Apple', [-0.4, 0, -0.5])
  await page.keyboard.down('ArrowDown')
  await page.waitForTimeout(4000)
  await page.keyboard.up('ArrowDown')
  await clear.click()
  await expect(clear).toBeDisabled()
  await page.waitForTimeout(500)
  expect(await linked()).toBe(ready)
  expect(failures).toEqual([])
})

test('lifts a catalogue preview when only its edges overlap other objects', async ({ page }) => {
  const { drop, selection, project } = await sandbox(page)
  await drop('Brick', [-0.5, 0, 0.4])
  await drop('Brick', [0.5, 0, 0.4])
  // The pointer reaches the bed between the bricks, but the can extends over both. On one it would topple.
  await drop('Can', [0, 0, 0.4])
  await page.keyboard.press('Escape')
  await page.mouse.click(...project([0, 0.9, 0.4]))
  await expect(selection.getByText('Aluminium can')).toBeVisible()
})

test('selects an object behind the hidden flat plate of another press head', async ({ page }) => {
  const { box, drop, selection, project } = await sandbox(page)
  await drop('Brick', [0.75, 0.22, -0.6])
  await page.mouse.click(box.x + 30, box.y + box.height / 2)
  await expect(selection).toHaveCount(0)
  await page.getByRole('button', { name: /^Wedge/ }).click()
  // Lower until the hidden plate sits between the camera and the brick.
  await page.keyboard.down('ArrowDown')
  await page.waitForTimeout(2300)
  await page.keyboard.up('ArrowDown')
  await page.mouse.click(...project([0.75, 0.3, -0.45]))
  await expect(selection.getByText('Clay brick')).toBeVisible()
})

test('rejects invalid drops and cleans up interrupted, outside, and cleared placement', async ({ page }) => {
  const { canvas, selection, clear, drag, drop } = await sandbox(page)
  await drag('Can', [1.19, 0.86, 0.2])
  await expect(canvas).toHaveAttribute('data-placement', 'invalid')
  const marker = page.locator('.blocked-marker')
  await expect(marker).toHaveText(/press|frame/i)
  await expect(marker).toBeVisible()
  await page.mouse.up()
  await expect(marker).toBeHidden()
  await expect(clear).toBeDisabled()

  await drag('Can', [0, 0, 0.5])
  await expect(canvas).toHaveAttribute('data-placement', 'valid')
  await page.keyboard.press('Escape')
  await expect(canvas).not.toHaveAttribute('data-placement')
  await page.mouse.up()
  await expect(clear).toBeDisabled()

  await drag('Can', [0, 0, 0.5])
  await page.mouse.move(110, 150)
  await expect(canvas).not.toHaveAttribute('data-placement')
  await page.mouse.up()
  await expect(clear).toBeDisabled()

  // Clearing the bench also dismisses a keyboard preview.
  const can = page.getByRole('button', { name: 'Can', exact: true })
  await can.press('Enter')
  await clear.click()
  await expect(selection).toHaveCount(0)
  await drop('Can', [0, 0, 0.5])
  await expect(clear).toBeEnabled()
})

test('places a catalogue object with the keyboard and keeps blocked previews out of the scene', async ({ page }) => {
  const { canvas, selection, clear, reset } = await sandbox(page)
  const can = page.getByRole('button', { name: 'Can', exact: true })
  const marker = page.locator('.blocked-marker')
  await can.press('Enter')
  await expect(canvas).toHaveAttribute('data-placement', 'valid')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Shift+ArrowLeft')
  await expect(marker).toContainText('X -0.01')
  await expect(marker).toContainText('Z 0.10')
  await page.keyboard.press('ArrowUp')
  for (let i = 0; i < 11; i++) await page.keyboard.press('ArrowRight')
  await expect(canvas).toHaveAttribute('data-placement', 'invalid')
  await expect(marker).toContainText('frame')
  await page.keyboard.press('Enter')
  await expect(selection).toHaveCount(0)
  await expect(canvas).toHaveAttribute('data-placement', 'invalid')
  await page.keyboard.press('Escape')
  await expect(clear).toBeDisabled()
  await expect(can).toBeFocused()
  await can.press('Space')
  await page.keyboard.press('Tab')
  await expect(canvas).not.toHaveAttribute('data-placement')
  await can.press('Enter')
  await page.keyboard.press('Enter')
  await expect(selection.getByText('Aluminium can')).toBeVisible()
  await expect(reset).toBeDisabled()
  await expect(marker).toBeHidden()
  await page.keyboard.press('Control+z')
  await expect(clear).toBeDisabled()
})

test('cycles, moves and resizes existing objects without a pointer', async ({ page }) => {
  const { selection, canvas, reset } = await sandbox(page)
  const marker = page.locator('.blocked-marker')
  await page.getByRole('button', { name: 'Can', exact: true }).press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await page.keyboard.press(']')
  await expect(selection.getByText('Aluminium can')).toBeVisible()
  await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(marker).toContainText('X -0.11')
  await page.keyboard.press('Enter')
  await expect(canvas).not.toHaveAttribute('data-placement')
  await page.keyboard.press('e')
  await page.keyboard.press('Shift+ArrowUp')
  await expect(marker).toContainText('Size 80%')
  await page.keyboard.press('Enter')
  await expect(marker).toBeHidden()
  await page.keyboard.press('e')
  await page.keyboard.press('Shift+ArrowUp')
  await expect(marker).toContainText('Size 85%')
  await page.keyboard.press('Escape')
  await expect(reset).toBeDisabled()
  await page.getByRole('button', { name: 'Brick', exact: true }).press('Enter')
  await page.keyboard.press('Enter')
  await expect(selection.getByText('Clay brick')).toBeVisible()
  await page.keyboard.press('[')
  await expect(selection.getByText('Aluminium can')).toBeVisible()
})

test('shows shortcut help, protects dialog input and drives the press with Space', async ({ page }) => {
  const { reset } = await sandbox(page)
  const lower = page.getByRole('button', { name: 'Lower', exact: true })
  const guide = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await lower.focus()
  await page.keyboard.press('?')
  await expect(guide).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  await expect(guide).toBeHidden()
  await expect(lower).toBeFocused()
  await expect(reset).toBeDisabled()
  const settings = page.getByRole('button', { name: 'Settings' })
  await settings.click()
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click()
  await expect(guide).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(guide).toBeHidden()
  await expect(settings).toBeFocused()
  await lower.focus()
  await page.keyboard.down('Space')
  await expect(reset).toBeEnabled()
  await page.keyboard.up('Space')
  await expect(lower).toHaveAttribute('data-active', 'false')
  await reset.click()
  await page.getByRole('button', { name: 'Scenes', exact: true }).click()
  const scenes = page.getByRole('dialog', { name: 'Scenes' })
  await scenes.getByRole('tab', { name: 'My scenes' }).click()
  const name = scenes.getByRole('textbox', { name: 'Scene name' })
  await name.press('?')
  await expect(name).toHaveValue('?')
  await expect(guide).toBeHidden()
  await expect(name).toBeFocused()
  await expect(scenes.getByRole('button', { name: 'Save', exact: true })).toBeEnabled()
  await page.mouse.click(5, 5)
  await expect(scenes).toBeHidden()
  await page.keyboard.press('?')
  await expect(guide).toBeVisible()
  await guide.getByRole('heading', { name: 'Keyboard shortcuts' }).click()
  await expect(guide).toBeVisible()
  await page.mouse.click(5, 5)
  await expect(guide).toBeHidden()
})

test('renders, places and removes all catalogue workpieces', async ({ page }) => {
  // All catalogue objects under software WebGL outlast the default local timeout.
  test.setTimeout(120_000)
  const graphicsErrors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && /shader error|GL_INVALID_OPERATION/i.test(message.text())) {
      graphicsErrors.push(message.text())
    }
  })
  const { drop, selection, clear } = await sandbox(page)
  const catalogue = page.getByRole('complementary', { name: 'Catalogue' })
  for (const [label, name] of [
    ['Can', 'Aluminium can'], ['Ball', 'Rubber sphere'], ['Brick', 'Clay brick'],
    ['Spring', 'Spring'], ['Bottle', 'Bottle'], ['Tile', 'Ceramic tile'],
    ['Glass', 'Glass bottle'], ['Crate', 'Wooden crate'], ['Box', 'Cardboard box'],
    ['Melon', 'Watermelon'], ['Egg', 'Egg'], ['Bulb', 'Light bulb'], ['Mug', 'Ceramic mug'],
    ['Apple', 'Apple'], ['Laptop', 'Laptop'], ['Keyboard', 'Mechanical keyboard'], ['Toy car', 'Toy car'], ['Alarm clock', 'Alarm clock'], ['Block', 'Concrete block'], ['Shiba', 'Rubber Shiba'], ['Piggy bank', 'Piggy bank'], ['Geode', 'Geode'],
    ['Nesting dolls', 'Nested Russian dolls'], ['Magnets', 'Magnetic cube'], ['Disco ball', 'Disco ball'], ['Ice cube', 'Ice cube'], ['Clay', 'Rainbow clay'], ['Soap', 'Bar of soap'], ['Toothpaste', 'Toothpaste tube'], ['Crayons', 'Crayon bundle'],
  ]) {
    const tile = catalogue.getByRole('button', { name: label, exact: true })
    await expect.poll(() => tile.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(256)
    await drop(label, [0, 0, 0.45])
    await expect(selection.getByText(name, { exact: true })).toBeVisible()
    await expect(selection.getByRole('button', { name: 'Move' })).toBeEnabled()
    await expect(selection.getByRole('button', { name: 'Rotate' })).toBeEnabled()
    await selection.getByRole('button', { name: 'Delete' }).click()
    await expect(clear).toBeDisabled()
  }
  expect(graphicsErrors).toEqual([])
})

// Both points are on the lower left, clear of the move gizmo. The clock's is inside the brass rim.
for (const [name, point] of [['Alarm clock', [-0.085, 0.26, 0.54]], ['Disco ball', [-0.1, 0.2, 0.6]]] as [string, Point][]) {
  test(`selecting the ${name.toLowerCase()} leaves its surface visible`, async ({ page }) => {
    const { drop, selection, project } = await sandbox(page)
    await drop(name, [0, 0, 0.4])
    await expect(selection.getByRole('button', { name: 'Move' })).toBeEnabled()
    const [x, y] = project(point)
    const patch = await page.screenshot({ clip: { x: x - 5, y: y - 5, width: 10, height: 10 } })
    const yellow = await page.evaluate(async data => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + data
      await image.decode()
      const ctx = document.createElement('canvas').getContext('2d')!
      ctx.drawImage(image, 0, 0)
      const pixels = ctx.getImageData(0, 0, 10, 10).data
      let count = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] > 220 && pixels[i + 1] > 160 && pixels[i + 2] < 135) count++
      }
      return count
    }, patch.toString('base64'))
    expect(yellow).toBeLessThan(10)
  })
}

test('a slow tile does not delay placing other models', async ({ page }) => {
  let release!: () => void
  const delayed = new Promise<void>((resolve) => { release = resolve })
  await page.route(/\/tile(?:-[^/]+)?\.glb$/, async (route) => {
    await delayed
    await route.continue()
  })
  try {
    const { drop, selection } = await sandbox(page)
    await expect(page.getByRole('button', { name: 'Tile', exact: true })).toBeDisabled()
    await drop('Can', [0, 0, 0.4])
    await expect(selection.getByText('Aluminium can')).toBeVisible()
  } finally {
    release()
  }
  await expect(page.getByRole('button', { name: 'Tile', exact: true })).toBeEnabled()
})

test('pointing at a waiting object loads it ahead of the rest of the catalogue', async ({ page }) => {
  const held: (() => void)[] = []
  await page.route(/\.glb$/, async route => {
    if (!/(press|hall|broom|geode)[^/]*$/.test(route.request().url())) await new Promise<void>(resolve => held.push(resolve))
    await route.continue()
  })
  await page.goto('/')
  const geode = page.getByRole('complementary', { name: 'Catalogue' }).getByRole('button', { name: 'Geode', exact: true })
  // The top of the catalogue takes every download slot.
  await expect.poll(() => held.length).toBeGreaterThanOrEqual(4)
  await expect(geode).toBeDisabled()
  await geode.scrollIntoViewIfNeeded()
  const box = (await geode.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect(geode).toBeEnabled()
  for (const release of held) release()
  await expect(page.getByRole('button', { name: 'Can', exact: true })).toBeEnabled()
})

test('marks only the Shiba unavailable if its GLB fails to load', async ({ page }) => {
  await page.route(/\/shiba(?:-[^/]+)?\.glb$/, (route) => route.abort())
  const { drop, selection } = await sandbox(page)
  const catalogue = page.getByRole('complementary', { name: 'Catalogue' })
  const shiba = catalogue.getByRole('button', { name: 'Shiba unavailable', exact: true })
  await expect(shiba).toBeDisabled()
  await expect(shiba.locator('img')).toHaveCount(0)
  await drop('Brick', [0, 0, 0.4])
  await expect(selection.getByText('Clay brick', { exact: true })).toBeVisible()
})

test('moves a body directly, restores its last valid pose, duplicates and deletes by shortcut', async ({ page }) => {
  const { canvas, selection, clear, drop, aim, project } = await sandbox(page)
  await drop('Can', [-0.36, 0, 0.58])
  await page.keyboard.press('Escape')
  await page.mouse.move(...project([-0.39, 0.45, 0.79]))
  await page.mouse.down()
  await aim([0.38, 0.45, 0.79])
  await expect(canvas).toHaveAttribute('data-placement', 'valid')
  await page.mouse.move(...project([0.86, 0.45, 0.3]))
  await expect(canvas).toHaveAttribute('data-placement', 'invalid')
  const marker = page.locator('.blocked-marker')
  await expect(marker).toBeVisible()
  await page.mouse.up()
  await expect(marker).toBeHidden()
  await expect(canvas).not.toHaveAttribute('data-placement')
  await page.keyboard.press('Escape')
  await page.mouse.click(...project([0.38, 0.45, 0.79]))
  await expect(selection.getByText('Aluminium can')).toBeVisible()
  const speed = page.getByRole('slider', { name: 'Ram speed', exact: true })
  await speed.focus()
  await page.keyboard.press('r')
  await expect(selection.getByRole('button', { name: 'Rotate' })).toHaveAttribute('aria-pressed', 'false')
  await speed.blur()
  await page.keyboard.press('r')
  await expect(selection.getByRole('button', { name: 'Rotate' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('g')
  await expect(selection.getByRole('button', { name: 'Resize' })).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Control+d')
  await expect(selection.getByText('Aluminium can')).toBeVisible()
  await page.keyboard.press('Delete')
  await expect(clear).toBeEnabled()
  await page.mouse.click(...project([0.38, 0.45, 0.79]))
  await expect(selection.getByText('Aluminium can')).toBeVisible()
  await page.keyboard.press('Backspace')
  await expect(clear).toBeDisabled()
})

test('snaps an existing workpiece onto another when dragging it from the floor', async ({ page }) => {
  const { canvas, selection, drop, aim, project } = await sandbox(page)
  await drop('Brick', [0, 0, 0.4])
  await drop('Can', [2.15, -0.65, 1.3])
  await page.keyboard.press('Escape')

  await page.mouse.move(...project([2.15, -0.22, 1.50]))
  await page.mouse.down()
  await aim([0, 0.36, 0.49])
  await expect(canvas).toHaveAttribute('data-placement', 'valid')
  await page.mouse.up()
  await expect(canvas).not.toHaveAttribute('data-placement')
  await page.keyboard.press('Escape')

  // Only the raised can can be picked this far above the lower plate.
  await page.mouse.click(...project([0, 0.95, 0.47]))
  await expect(selection.getByText('Aluminium can')).toBeVisible()
})

test('transforms with the gizmo and restores orbit after cancelling it', async ({ page }) => {
  const { canvas, camera, box, selection, drop, project } = await sandbox(page)
  const center = new Vector3(0, 0.18, 0.4)
  const radius = camera.position.distanceTo(center) * 1.9 * Math.tan(Math.PI / 10) * 0.78 / 7
  await drop('Brick', [0, 0, 0.4])

  // Drag the translation gizmo's vertical handle.
  await page.mouse.move(...project([0, center.y + radius * 0.85, center.z]))
  await page.mouse.down()
  await page.mouse.move(...project([0, center.y + radius * 0.85 + 0.25, center.z]), { steps: 4 })
  await expect(canvas).toHaveAttribute('data-placement', 'valid')
  await page.mouse.up()
  await expect(canvas).not.toHaveAttribute('data-placement')

  // Let the brick settle back onto its support before gripping the outer rotation ring.
  await expect.poll(async () => page.getByRole('button', { name: 'Rotate' }).isEnabled()).toBe(true)
  await page.waitForTimeout(600)
  await page.keyboard.press('r')
  await expect(selection.getByRole('button', { name: 'Rotate' })).toHaveAttribute('aria-pressed', 'true')
  const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1)
  const ring = center.clone().addScaledVector(up, radius * 1.25)
  const [x, y] = project([ring.x, ring.y, ring.z])
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 33, y + 13, { steps: 4 })
  await expect(canvas).toHaveAttribute('data-placement', 'valid')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(canvas).not.toHaveAttribute('data-placement')
  await expect(selection.getByText('Clay brick')).toBeVisible()

  const before = await canvas.screenshot()
  await page.mouse.move(box.x + 40, box.y + 45)
  await page.mouse.down()
  await page.mouse.move(box.x + 135, box.y + 92, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(false)
})

test('resizes a selected workpiece with a viewport handle', async ({ page }) => {
  const { canvas, camera, selection, drop, project } = await sandbox(page)
  await drop('Brick', [0, 0, 0.4])
  const resize = selection.getByRole('button', { name: 'Resize' })
  await resize.click()
  await expect(resize).toHaveAttribute('aria-pressed', 'true')
  const move = selection.getByRole('button', { name: 'Move', exact: true })
  await expect(move).toHaveAttribute('aria-pressed', 'false')
  await move.click()
  await expect(move).toHaveAttribute('aria-pressed', 'true')
  await resize.click()
  await expect(resize).toHaveAttribute('aria-pressed', 'true')

  const center = new Vector3(0, 0.18, 0.4)
  const radius = camera.position.distanceTo(center) * 1.9 * Math.tan(Math.PI / 10) * 0.78 / 7
  const handleY = center.y + radius * 1.1
  await page.mouse.move(...project([0, handleY, center.z]))
  await page.mouse.down()
  await page.mouse.move(...project([0, center.y - 0.12, center.z]), { steps: 6 })
  await expect(canvas).toHaveAttribute('data-placement', 'valid')
  await page.mouse.move(...project([0, handleY + 0.31, center.z]), { steps: 6 })
  await expect(canvas).toHaveAttribute('data-placement', 'valid')
  await page.mouse.up()
  await expect(canvas).not.toHaveAttribute('data-placement')
  await page.keyboard.press('Escape')

  // Pick above the original height to confirm the resize was committed to the scene.
  await page.mouse.click(...project([0, 0.44, 0.56]))
  await expect(selection.getByText('Clay brick')).toBeVisible()
})

test('resizes a can while it rests on a brick', async ({ page }) => {
  const { canvas, camera, selection, drop, project } = await sandbox(page)
  await drop('Brick', [0, 0, 0.4])
  await drop('Can', [0.06, 0.36, 0.46])
  const resize = selection.getByRole('button', { name: 'Resize' })
  await resize.click()

  const center = new Vector3(0.06, 0.76, 0.46)
  const radius = camera.position.distanceTo(center) * 1.9 * Math.tan(Math.PI / 10) * 0.78 / 7
  const handleY = center.y + radius * 1.1
  await page.mouse.move(...project([center.x, handleY, center.z]))
  await page.mouse.down()
  await page.mouse.move(...project([center.x, handleY + 0.17, center.z]), { steps: 5 })
  await expect(canvas).toHaveAttribute('data-placement', 'valid')
  await page.mouse.up()
  await expect(canvas).not.toHaveAttribute('data-placement')

  await page.keyboard.press('Escape')
  // This point is above the can's original top on the brick.
  await page.mouse.click(...project([0.06, 1.22, 0.52]))
  await expect(selection.getByText('Aluminium can')).toBeVisible()
})

test.describe('mobile layout', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('keeps floating controls inside the sticky scene while scrolling the catalogue', async ({ page }) => {
    await page.goto('/')
    const stage = page.getByRole('region', { name: 'Compression test' })
    const canvas = page.locator('.viewport canvas')
    const catalogue = page.getByRole('complementary', { name: 'Catalogue' })
    const selection = page.getByRole('region', { name: 'Selected object' })
    const press = page.getByRole('region', { name: 'Press control' })

    for (const viewport of [{ width: 390, height: 667 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport)
      await expect.poll(async () => (await canvas.boundingBox())?.width).toBe(viewport.width - 22)
      await expect(stage).toHaveCSS('border-radius', '12px')
      const scene = (await stage.boundingBox())!
      const tiles = await catalogue.getByRole('button').evaluateAll(buttons =>
        buttons.map(button => {
          const { x, y, width } = button.getBoundingClientRect()
          return { x, y, width }
        }))
      expect(tiles).toHaveLength(33)
      expect(tiles[0].x).toBeLessThan(tiles[1].x)
      expect(tiles[1].x).toBeLessThan(tiles[2].x)
      for (const [index, tile] of tiles.entries()) {
        expect(tile.y).toBeCloseTo(tiles[index - index % 3].y)
        expect(tile.x).toBeCloseTo(tiles[index % 3].x)
        expect(tile.width).toBeCloseTo(tiles[0].width, 1)
      }
      const catalogueBox = (await catalogue.boundingBox())!
      await expect(selection).toHaveCount(0)
      const pressBox = (await press.boundingBox())!
      expect(pressBox.x).toBeGreaterThan(scene.x)
      expect(pressBox.x + pressBox.width / 2).toBeCloseTo(scene.x + scene.width / 2)
      expect(pressBox.y + pressBox.height).toBeLessThan(scene.y + scene.height)
      expect(catalogueBox.y).toBeGreaterThan(pressBox.y + pressBox.height)
      const lower = press.getByRole('button', { name: 'Lower' })
      await lower.scrollIntoViewIfNeeded()
      await expect(lower).toBeInViewport({ ratio: 1 })
      await expect(stage).toBeInViewport({ ratio: 0.99 })
      const touch = await page.context().newCDPSession(page)
      const box = (await lower.boundingBox())!
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
      })
      await expect(lower).toHaveAttribute('data-active', 'true')
      await page.waitForTimeout(600)
      expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1)
      await expect(lower).toHaveAttribute('data-active', 'true')
      await expect(press.getByRole('button', { name: 'Raise' })).toBeEnabled()
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await touch.detach()
      await expect(lower).toHaveAttribute('data-active', 'false')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)

      const force = page.getByRole('slider', { name: 'Force' })
      await force.evaluate(element => element.scrollIntoView({ block: 'end' }))
      await expect(force).toBeInViewport()
      await catalogue.evaluate(element => element.scrollIntoView({ block: 'end' }))
      await expect(stage).toBeInViewport({ ratio: 0.99 })
      expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0)
      await page.evaluate(() => scrollTo(0, 0))
    }
  })

  test('scrolls on a swipe and only picks up an object after a touch hold', async ({ page }) => {
    await page.goto('/')
    const tile = page.getByRole('complementary', { name: 'Catalogue' }).getByRole('button', { name: 'Melon', exact: true })
    await expect(tile).toBeEnabled()
    const touch = await page.context().newCDPSession(page)
    const gesture = async (holdMs: number) => {
      await page.evaluate(() => scrollTo(0, 0))
      await tile.evaluate(element => element.scrollIntoView({ block: 'end' }))
      await page.waitForTimeout(200)
      const box = (await tile.boundingBox())!
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      const before = await page.evaluate(() => scrollY)
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      await page.waitForTimeout(holdMs)
      for (let step = 1; step <= 8; step++) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - step * 20 }] })
        await page.waitForTimeout(16)
      }
      const placing = await page.getByRole('region', { name: 'Press control' }).getByRole('button', { name: 'Lower' }).isDisabled()
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await page.waitForTimeout(500)
      return { placing, scrolled: (await page.evaluate(() => scrollY)) - before }
    }
    const swipe = await gesture(0)
    expect(swipe.placing).toBe(false)
    expect(swipe.scrolled).toBeGreaterThan(0)
    const hold = await gesture(450)
    expect(hold.placing).toBe(true)
    expect(hold.scrolled).toBe(0)
    await touch.detach()
  })
})

test('double-click focuses an object and 0 restores the original view', async ({ page }) => {
  const { drop, project, selection, box } = await sandbox(page)
  await drop('Brick', [-0.48, 0, 0.45])
  await page.keyboard.press('Escape')
  const original = project([-0.48, 0.18, 0.45])
  await page.mouse.dblclick(...original)
  await page.waitForTimeout(450)
  await page.keyboard.press('Escape')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(selection.getByText('Clay brick')).toBeVisible()
  await page.keyboard.press('0')
  await page.waitForTimeout(450)
  await page.keyboard.press('Escape')
  await page.mouse.click(...original)
  await expect(selection.getByText('Clay brick')).toBeVisible()
})

test('selects, duplicates, deletes and restores a group across reloads', async ({ page }) => {
  const { drop, project, selection, clear } = await sandbox(page)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await drop('Brick', [-0.5, 0, 0.46])
  await drop('Brick', [0.5, 0, 0.46])
  await page.keyboard.down('Shift')
  await page.mouse.click(...project([-0.5, 0.18, 0.46]))
  await page.keyboard.up('Shift')
  await expect(selection.getByText('2 objects')).toBeVisible()
  await selection.getByRole('button', { name: 'Duplicate' }).click()
  await page.keyboard.press('Delete')
  await expect(clear).toBeEnabled()
  await page.keyboard.press('Control+z')
  await expect(page.getByRole('button', { name: 'Redo' })).toBeEnabled()
  await page.keyboard.press('Control+Shift+z')
  await page.getByRole('button', { name: 'Scenes' }).click()
  await page.getByRole('tab', { name: 'My scenes' }).click()
  await page.getByLabel('Scene name').fill('Pair')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.reload()
  await page.getByRole('button', { name: 'Scenes' }).click()
  await page.getByRole('tab', { name: 'My scenes' }).click()
  const preview = page.getByRole('button', { name: 'Load Pair' }).locator('img')
  await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await preview.click()
  await expect(clear).toBeEnabled()
  await page.mouse.click(...project([-0.5, 0.18, 0.46]))
  await expect(selection.getByText('Clay brick')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(clear).toBeDisabled()
  expect(errors).toEqual([])
})

test('opens only the latest shared link, and never over newer work', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const copyLink = async () => {
    await page.getByRole('button', { name: 'Scenes' }).click()
    const share = page.getByRole('button', { name: 'Share setup' })
    await share.hover()
    await expect(page.getByRole('tooltip')).toContainText('before crushing')
    await share.click()
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
    await page.getByRole('button', { name: 'Close scenes' }).click()
    return page.evaluate(() => navigator.clipboard.readText())
  }
  const first = await sandbox(page)
  await first.drop('Brick', [-0.4, 0, 0.4])
  const brickLink = await copyLink()
  await first.drop('Tile', [0.5, 0, 0.4])
  const tileLink = await copyLink()

  let release = () => {}
  await page.route(/\/tile(?:-[^/]+)?\.glb$/, async route => {
    await new Promise<void>(resolve => { release = resolve })
    await route.continue()
  })
  const undo = page.getByRole('button', { name: 'Undo' })
  const tile = page.getByRole('button', { name: 'Tile', exact: true })
  const notice = page.getByText('The scene changed while the link was loading.')

  // The first link waits for its tile while a second one opens.
  await page.goto('about:blank')
  const { clear } = await sandbox(page, tileLink)
  await expect(clear).toBeDisabled()
  await page.evaluate(hash => { location.hash = hash }, new URL(brickLink).hash)
  await expect(clear).toBeEnabled()
  release()
  await expect(tile).toBeEnabled()
  await expect(notice).toBeHidden()
  await undo.click()
  await expect(clear).toBeDisabled()
  await expect(undo).toBeDisabled()

  await page.goto('about:blank')
  const { drop } = await sandbox(page, tileLink)
  await drop('Brick', [0, 0, 0.4])
  release()
  await expect(notice).toBeVisible()
  await undo.click()
  await expect(clear).toBeDisabled()
  await expect(undo).toBeDisabled()

  for (const [name, value] of [['Ram speed', '0.1'], ['Force', '100']]) {
    await page.goto('about:blank')
    await sandbox(page, tileLink)
    const slider = page.getByRole('slider', { name, exact: true })
    await slider.press('Home')
    await expect(slider).toHaveValue(value)
    release()
    await expect(notice).toBeVisible()
    await expect(slider).toHaveValue(value)
    await expect(clear).toBeDisabled()
  }
})

test('keeps desktop panels inside the sidebar at laptop and desktop heights', async ({ page }) => {
  const { drop } = await sandbox(page)
  await drop('Glass', [0, 0, 0.45])
  for (const [width, height] of [[1512, 880], [1280, 720], [1024, 600], [1440, 800], [1920, 1080]]) {
    await page.setViewportSize({ width, height })
    const sidebar = page.locator('.workbench-sidebar')
    await expect.poll(() => sidebar.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0)
    const grid = sidebar.locator('.catalogue-grid')
    const first = grid.locator('img').first()
    expect((await first.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    const last = grid.getByRole('button').last()
    await grid.evaluate(el => { el.scrollTop = 0 })
    if (height === 600) await expect(last).not.toBeInViewport()
    await grid.evaluate(el => { el.scrollTop = el.scrollHeight })
    await expect(last).toBeInViewport({ ratio: 1 })
    await expect(sidebar.getByRole('slider', { name: 'Force' })).toBeInViewport({ ratio: 1 })
  }
})

test('keeps a laptop on the bed when it is dragged by its display', async ({ page }) => {
  const { canvas, selection, drop, project } = await sandbox(page)
  await drop('Laptop', [0, 0, 0.25])
  await page.waitForTimeout(800)
  // The bed ends below this point, so the pointer looks past it at the floor.
  const [x, y] = project([0, 0.6, -0.15])
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, y, { steps: 6 })
  await expect(canvas).toHaveAttribute('data-placement', 'valid')
  await page.mouse.up()
  await expect(canvas).not.toHaveAttribute('data-placement')
  await page.waitForTimeout(800)
  // It is still there to be picked up, one step to the right.
  await page.keyboard.press('Escape')
  await expect(selection).toBeHidden()
  await page.mouse.click(x + 40, y)
  await expect(selection).toBeVisible()
})

test('turns a resting laptop using the horizontal rotation ring', async ({ page }) => {
  const { canvas, camera, selection, clear, drop, project } = await sandbox(page)
  await expect(page.getByRole('button', { name: 'Laptop', exact: true })).toBeEnabled()
  await drop('Laptop', [0, 0, 0.25])
  await page.keyboard.press('r')
  await expect(selection.getByRole('button', { name: 'Rotate' })).toHaveAttribute('aria-pressed', 'true')
  await page.waitForTimeout(800)
  const center = new Vector3(0, 0.34, 0.25)
  const radius = camera.position.distanceTo(center) * 1.9 * Math.tan(Math.PI / 10) * 0.78 / 7
  const [x, y] = project([0.6 * radius, center.y, center.z + 0.8 * radius])
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 42, y - 3, { steps: 6 })
  await expect(canvas).toHaveAttribute('data-placement', 'valid')
  await page.mouse.up()
  await expect(canvas).not.toHaveAttribute('data-placement')
  // Undo must revert the turn, leaving the original placement on the bed.
  await page.keyboard.press('Control+z')
  await expect(page.getByRole('button', { name: 'Redo' })).toBeEnabled()
  await expect(clear).toBeEnabled()
})

test('enables centred stacking and applies an exact turn', async ({ page }) => {
  const { drop, selection, project } = await sandbox(page)
  const snap = page.getByRole('button', { name: 'Snap', exact: true })
  await expect(snap).toHaveAttribute('aria-pressed', 'false')
  await snap.click()
  await drop('Brick', [0.04, 0, 0.4])
  await drop('Can', [0.31, 0.36, 0.4])
  await page.keyboard.press('Escape')
  // An off-centre can would miss this ray through the centre of the brick.
  await page.mouse.click(...project([0, 0.94, 0.4]))
  await expect(selection.getByText('Aluminium can')).toBeVisible()
  await selection.getByRole('button', { name: 'Rotate' }).click()
  await expect(page.getByRole('button', { name: 'Snap 15°' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('spinbutton', { name: 'Rotate by degrees' }).fill('-22.5')
  await page.getByRole('button', { name: 'Turn', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: 'Redo' })).toBeEnabled()
  await page.mouse.click(...project([0, 0.94, 0.4]))
  await expect(selection.getByText('Aluminium can')).toBeVisible()
})

test('restores a damaged object and selects the fresh copy', async ({ page }) => {
  const { drop, selection, reset } = await sandbox(page)
  const restore = page.getByRole('button', { name: 'Restore object' })
  await drop('Brick', [0, 0, 0.4])
  await expect(restore).toBeHidden()
  await page.keyboard.down('ArrowDown')
  await expect(restore).toBeVisible({ timeout: 15000 })
  await page.keyboard.up('ArrowDown')
  await reset.click()
  await restore.click()
  await expect(selection.getByText('Clay brick')).toBeVisible()
  await expect(selection.getByRole('button', { name: 'Move', exact: true })).toBeEnabled()
  await expect(restore).toBeHidden()
})

for (const [set, count] of [['Chips', 11], ['Paint tubes', 3]] as const) test(`places the ${set} as a single selection`, async ({ page }) => {
  const { drop, selection, clear } = await sandbox(page)
  await expect(page.getByRole('button', { name: set, exact: true })).toBeEnabled()
  await drop(set, [0, 0, 0])
  await expect(selection.getByText(`${count} objects`)).toBeVisible()
  await selection.getByRole('button', { name: 'Delete' }).click()
  await expect(clear).toBeDisabled()
})

test.describe('on a sharp display', () => {
  test.use({ deviceScaleFactor: 2 })

  test('draws at the chosen quality and remembers it', async ({ page }) => {
    const { canvas } = await sandbox(page)
    const settings = page.getByRole('button', { name: 'Settings' })
    const level = (name: string) => page.getByRole('group', { name: 'Quality' }).getByRole('button', { name })
    const pixelRatio = () => canvas.evaluate((element: HTMLCanvasElement) => element.width / element.clientWidth)
    await expect(level('High')).toBeHidden()
    await settings.click()
    await expect(level('High')).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(pixelRatio).toBeCloseTo(1.5, 1)
    await level('Low').click()
    await expect.poll(pixelRatio).toBeCloseTo(1, 1)
    await page.keyboard.press('Escape')
    await expect(level('Low')).toBeHidden()
    await page.reload()
    await settings.click()
    await expect(level('Low')).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(pixelRatio).toBeCloseTo(1, 1)
    await level('High').click()
    await expect.poll(pixelRatio).toBeCloseTo(1.5, 1)
  })
})

test('turns the sound down, mutes it and remembers both', async ({ page }) => {
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...args: unknown[]) => AudioNode
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      if (args[0] instanceof AudioDestinationNode) Object.assign(window, { master: this })
      return connect.apply(this, args)
    } as typeof AudioNode.prototype.connect
  })
  await sandbox(page)
  const settings = page.getByRole('button', { name: 'Settings' })
  const volume = page.getByRole('slider', { name: 'Volume' })
  const mute = page.getByRole('button', { name: 'Mute' })
  const loudness = () => page.evaluate(() => (window as unknown as { master?: GainNode }).master?.gain.value)
  await settings.click()
  await expect(volume).toHaveValue('1')
  await expect.poll(loudness).toBeCloseTo(1, 2)
  await volume.focus()
  await page.keyboard.down('ArrowDown')
  await expect(volume).toHaveValue('0.95')
  await expect(page.locator('.lower-button')).toHaveAttribute('data-active', 'false')
  await page.keyboard.up('ArrowDown')
  await mute.focus()
  await page.keyboard.down('s')
  await expect(page.locator('.lower-button')).toHaveAttribute('data-active', 'false')
  await page.keyboard.up('s')
  await volume.press('Home')
  await expect.poll(loudness).toBeCloseTo(0, 2)
  await volume.fill('0.5')
  await expect.poll(loudness).toBeCloseTo(0.25, 2)
  await mute.click()
  await expect.poll(loudness).toBeCloseTo(0, 2)
  await page.reload()
  await settings.click()
  await expect(mute).toHaveAttribute('aria-pressed', 'true')
  await expect(volume).toHaveValue('0.5')
  expect(await loudness()).toBe(0)
  // Moving the slider is asking to hear something.
  await volume.press('End')
  await expect(mute).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(loudness).toBeCloseTo(1, 2)
})

test('shows a loading message until the press is drawn', async ({ page }) => {
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route(/press\.glb$/, async route => {
    await held
    await route.continue()
  })
  await page.goto('/')
  const message = page.getByText('Building up pressure…')
  await expect(page.locator('.viewport canvas')).toBeVisible()
  await expect(message).toBeVisible()
  const controls = [page.getByRole('region', { name: 'Press control' }), page.getByRole('button', { name: 'Snap' })]
  for (const control of controls) await expect(control).toBeHidden()
  release()
  // The first shaders compile before it closes, slowly with other tests on the GPU.
  await expect(message).toHaveCount(0, { timeout: 15_000 })
  for (const control of controls) await expect(control).toBeVisible()
})

test('compiles no shaders before the hall can light the press', async ({ page }) => {
  await page.addInitScript(() => {
    const state = Object.assign(window, { linked: 0 })
    const link = WebGL2RenderingContext.prototype.linkProgram
    WebGL2RenderingContext.prototype.linkProgram = function (program) {
      state.linked++
      link.call(this, program)
    }
  })
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route(/floor\.webp$/, async route => {
    await held
    await route.continue()
  })
  const press = page.waitForResponse(/press\.glb$/)
  await page.goto('/')
  await (await press).finished()
  await page.waitForTimeout(2000)
  expect(await page.evaluate(() => (window as unknown as { linked: number }).linked)).toBe(0)
  release()
  await expect(page.getByText('Building up pressure…')).toHaveCount(0, { timeout: 15_000 })
})

test('keeps the loading message through the shared warm-up, even if part of it fails', async ({ page }) => {
  let fail = () => {}
  const held = new Promise<void>(resolve => { fail = resolve })
  await page.route(/broom\.glb$/, async route => {
    await held
    await route.abort()
  })
  const hall = page.waitForResponse(/hall\.glb$/)
  await page.goto('/')
  await (await hall).finished()
  const message = page.getByText('Building up pressure…')
  await page.waitForTimeout(2000)
  await expect(message).toBeVisible()
  fail()
  await expect(message).toHaveCount(0, { timeout: 15_000 })
})

test('scrub a crush, track a fragment and hide the replay controls', async ({ page }) => {
  const { drop, canvas } = await sandbox(page)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  // The plate stops short on a brick's rubble, but reaches the bottom through a mug.
  await drop('Mug', [0, 0, 0])
  await page.keyboard.down('ArrowDown')
  await expect(button('Lower')).toHaveAttribute('data-active', 'true')
  await expect(button('Lower')).toHaveAttribute('data-active', 'false', { timeout: 15000 })
  await page.keyboard.up('ArrowDown')
  await button('Replay last crush').click()
  await button('Pause').click()
  const track = page.getByRole('slider', { name: 'Replay timeline' })
  const sidebar = page.locator('.workbench-sidebar')
  await expect(sidebar).toBeHidden()
  const transport = (await button('Play').boundingBox())!
  expect(transport.x + transport.width / 2).toBeCloseTo(720, 0)
  await expect(page.getByLabel('Playback speed')).toHaveValue('auto')
  await page.getByLabel('Playback speed').selectOption('0.5')
  await button('Fracture').click()
  await expect(track).toHaveAttribute('aria-busy', 'false')
  await page.setViewportSize({ width: 375, height: 720 })
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBeLessThan(375)
  const controls = page.getByRole('region', { name: 'Replay controls' })
  // The canvas and replay controls settle at different times on a layout change.
  await expect.poll(async () => {
    const view = (await canvas.boundingBox())!
    return (await controls.boundingBox())!.y - (view.y + view.height)
  }).toBeGreaterThan(-10)
  await page.setViewportSize({ width: 1440, height: 840 })
  const fracture = Number(await track.inputValue())
  expect(fracture).toBeGreaterThan(0)
  await page.getByLabel('Replay camera').selectOption('Follow fragment')
  await expect(page.getByLabel('Replay camera')).toHaveValue('Follow fragment')
  await button('Previous frame').click()
  await expect(track).toHaveValue(String(fracture - 1))
  await expect(track).toHaveAttribute('aria-busy', 'false')
  await button('Next frame').click()
  await expect(track).toHaveValue(String(fracture))
  await button('Contact').click()
  const contact = Number(await track.inputValue())
  expect(contact).toBeLessThanOrEqual(fracture)
  const rail = (await track.boundingBox())!
  const duration = Number(await track.getAttribute('max'))
  for (const [step, offset] of [[contact, -7], [fracture, 7]]) {
    await page.mouse.move(rail.x + 5, rail.y + rail.height / 2)
    await page.mouse.down()
    await page.mouse.move(rail.x + rail.width * step / duration + offset, rail.y + rail.height / 2)
    await page.mouse.up()
    await expect(track).toHaveValue(String(step))
  }
  await page.keyboard.press('ArrowLeft')
  await expect(track).toHaveValue(String(fracture - 1))
  await page.keyboard.press('c')
  await expect(track).toHaveValue(String(contact))
  await page.keyboard.press('f')
  await expect(track).toHaveValue(String(fracture))
  await track.press('Home')
  await expect(track).toHaveValue('0')
  const replayView = await canvas.boundingBox()
  await button('Hide controls').click()
  await expect(track).toBeHidden()
  await expect(canvas).toHaveCSS('width', '1440px')
  await expect(canvas).toHaveCSS('height', '840px')
  await page.keyboard.press('Escape')
  await expect.poll(() => canvas.boundingBox()).toEqual(replayView)
  await page.keyboard.press('h')
  await expect(track).toBeHidden()
  await canvas.click()
  await expect(track).toBeHidden()
  await page.mouse.move(500, 300)
  await page.mouse.down()
  await page.mouse.move(575, 310, { steps: 4 })
  await page.mouse.up()
  await expect(track).toBeHidden()
  await canvas.dblclick()
  await expect(track).toBeVisible()
  await track.press('End')
  await expect(track).toHaveAttribute('aria-busy', 'false')
  await button('Previous frame').click()
  await expect(track).toHaveAttribute('aria-busy', 'false')
  await page.keyboard.press('Space')
  await expect(track).toHaveValue(String(duration))
  await expect(button('Play')).toBeVisible()
  await button('Play').click()
  await expect(button('Pause')).toBeVisible()
  expect(Number(await track.inputValue())).toBeLessThan(duration)
  await button('Exit replay').click()
  await expect(sidebar).toBeVisible()
  await button('Replay last crush').click()
  await expect(page.getByLabel('Playback speed')).toHaveValue('0.5')
  await expect(page.getByLabel('Replay camera')).toHaveValue('Follow fragment')
  await page.keyboard.press('Escape')
  await expect(button('Replay last crush')).toBeEnabled()
  expect(errors).toEqual([])
})

test('the wax in a lava lamp keeps moving at rest and spills in a crush', async ({ page }) => {
  const errors: string[] = []
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  const { drop, project, selection } = await sandbox(page)
  await drop('Lava lamp', [0, 0, 0])
  await expect(selection.getByText('Lava lamp')).toBeVisible()
  await page.keyboard.press('Escape')
  const [x, y] = project([0, 0.55, 0])
  const look = () => page.screenshot({ clip: { x: x - 20, y: y - 30, width: 40, height: 60 } })
  // Long after the drop has settled.
  await page.waitForTimeout(3000)
  const settings = page.getByRole('button', { name: 'Settings' })
  for (const quality of ['High', 'Medium', 'Low']) {
    await settings.click()
    await page.getByRole('group', { name: 'Quality' }).getByRole('button', { name: quality }).click()
    await page.keyboard.press('Escape')
    const before = await look()
    await expect.poll(async () => before.equals(await look())).toBe(false)
  }

  const clean = page.getByRole('button', { name: 'Clean', exact: true })
  await expect(clean).toBeDisabled()
  await page.keyboard.down('ArrowDown')
  await expect(clean).toBeEnabled({ timeout: 15000 })
  await page.keyboard.up('ArrowDown')
  expect(errors).toEqual([])
})

test('cleaning a crush keeps the objects and can be undone', async ({ page }) => {
  const { drop, clear } = await sandbox(page)
  const clean = page.getByRole('button', { name: 'Clean', exact: true })
  await expect(clean).toBeDisabled()
  // The plate stops short on a brick's rubble, but reaches the bottom through a mug.
  await drop('Mug', [0, 0, 0])
  await page.keyboard.down('ArrowDown')
  await expect(clean).toBeEnabled({ timeout: 15000 })
  await page.keyboard.up('ArrowDown')
  await clean.click()
  await expect(clean).toBeDisabled()
  await expect(clear).toBeEnabled()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(clean).toBeEnabled()
})

test('opens Jawbreaker from Scenes and cancels a dismissed preset load', async ({ page }) => {
  let release!: () => void
  const paused = new Promise<void>(resolve => { release = resolve })
  await page.route(/\/geode(?:-[^/]+)?\.glb$/, async route => {
    await paused
    await route.continue()
  })
  const { clear } = await sandbox(page)
  const scenes = page.getByRole('button', { name: 'Scenes', exact: true })
  const preset = page.getByRole('button', { name: 'Open preset Jawbreaker' })
  await scenes.click()
  await preset.click()
  await expect(preset).toBeDisabled()
  await page.getByRole('button', { name: 'Close scenes' }).click()
  release()
  await expect(scenes).toBeEnabled()
  await expect(clear).toBeDisabled()

  await scenes.click()
  await preset.click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(clear).toBeEnabled()
  await expect(page.getByRole('button', { name: /^Wedge/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: /^V.block/ })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(clear).toBeDisabled()
})

test('shares one Accordion snapshot between the gallery, first load and restart', async ({ page }) => {
  let downloads = 0
  let release!: () => void
  const paused = new Promise<void>(resolve => { release = resolve })
  await page.route(/\/accordion(?:-[^/]+)?\.bin$/, async route => {
    downloads++
    await paused
    await route.continue()
  })
  const { clear } = await sandbox(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  expect(downloads).toBe(0)
  await button('Scenes').click()
  await expect.poll(() => downloads).toBe(1)
  await button('Open preset Accordion').click()
  await expect(button('Open preset Accordion')).toBeDisabled()
  release()
  await button('Restart preset').click()
  await button('Undo').click()
  await expect(clear).toBeEnabled()
  await button('Undo').click()
  await expect(clear).toBeDisabled()
  expect(downloads).toBe(1)
})

test('keeps the existing scene when a preset asset fails', async ({ page }) => {
  await page.route(/\/geode(?:-[^/]+)?\.glb$/, route => route.abort())
  const { drop, clear } = await sandbox(page)
  await drop('Brick', [0, 0, 0.4])
  await page.getByRole('button', { name: 'Scenes', exact: true }).click()
  await page.getByRole('button', { name: 'Open preset Jawbreaker' }).click()
  await expect(page.getByRole('alert')).toContainText('Could not load the preset.')
  await page.getByRole('button', { name: 'Close scenes' }).click()
  await expect(clear).toBeEnabled()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(clear).toBeDisabled()
})

test('updates the saved preview on overwrite and removes it on delete', async ({ page }) => {
  await sandbox(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const myScenes = async () => {
    await button('Scenes').click()
    await page.getByRole('tab', { name: 'My scenes' }).click()
  }
  const card = button('Load Before and after')
  const preview = card.locator('img')
  await myScenes()
  await page.getByLabel('Scene name').fill('Before and after')
  await button('Save').click()
  await myScenes()
  const original = await preview.getAttribute('src')
  await button('Close scenes').click()
  await button('Scenes').click()
  await button('Open preset Bottle Pyramid').click()
  await expect(button('Restart preset')).toBeVisible()
  await myScenes()
  await page.getByLabel('Scene name').fill('Before and after')
  await button('Overwrite').click()
  await myScenes()
  await expect(preview).toBeVisible()
  expect(await preview.getAttribute('src')).not.toBe(original)
  await expect(card).toHaveText('Before and after')
  const remove = button('Delete Before and after')
  await expect(remove).toHaveText('')
  await expect(remove.locator('svg')).toHaveCSS('color', 'rgb(239, 160, 155)')
  await remove.click()
  await expect(card).toBeDisabled()
  await button('Cancel').click()
  await expect(card).toBeEnabled()
  await remove.click()
  await button('Confirm delete').click()
  await expect(preview).toHaveCount(0)
  await button('Close scenes').click()
  await myScenes()
  await expect(page.getByRole('tab', { name: 'My scenes' })).toHaveAttribute('aria-disabled', 'false')
  await expect(button('Load Before and after')).toHaveCount(0)
})

test('searches objects and presets and keeps the gallery steady across filters and tabs', async ({ page }) => {
  await sandbox(page)
  const catalogue = page.getByRole('complementary', { name: 'Catalogue' })
  const objects = catalogue.getByRole('searchbox')
  await objects.fill(' ALUMINIUM ')
  await expect(catalogue.getByRole('button', { name: 'Can', exact: true })).toBeVisible()
  await objects.fill('missing object')
  await expect(catalogue.getByRole('status')).toBeVisible()
  await objects.fill('')
  await expect(catalogue.getByRole('button', { name: 'Brick', exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Scenes', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Scenes' })
  await dialog.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  const bounds = await dialog.boundingBox()
  const search = dialog.getByRole('searchbox')
  const shuffle = dialog.getByRole('button', { name: 'Surprise me' })
  await search.fill(' JawBREAKER ')
  await expect(dialog.getByRole('button', { name: /^Open preset/ })).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Chaos' }).click()
  await expect(shuffle).toBeDisabled()
  await expect(dialog.getByRole('status')).toBeVisible()
  expect(await dialog.boundingBox()).toEqual(bounds)
  await dialog.getByRole('tab', { name: 'My scenes' }).click()
  expect(await dialog.boundingBox()).toEqual(bounds)
  await dialog.getByRole('tab', { name: 'Presets' }).click()
  await dialog.getByRole('button', { name: 'Experiments' }).click()
  await shuffle.click()
  await expect(page.getByRole('group', { name: 'Preset controls' })).toHaveText('Jawbreaker')
})

test('explains only the greyed-out press choices', async ({ page }) => {
  const { drop } = await sandbox(page)
  await drop('Can', [0, 0, 0])
  const tip = page.getByRole('tooltip')
  const fixture = page.getByRole('button', { name: 'Spikes' })
  await expect(fixture).toBeDisabled()
  await fixture.hover({ force: true })
  await expect(tip).toHaveText('Clear the middle of the bed to fit this fixture')
  const head = page.getByRole('button', { name: 'Wedge' })
  await expect(head).toBeEnabled()
  await head.hover()
  await page.waitForTimeout(700)
  await expect(tip).toBeHidden()
})

test('navigates the scene gallery by keyboard and restores focus after loading', async ({ page }) => {
  await sandbox(page)
  const scenes = page.getByRole('button', { name: 'Scenes', exact: true })
  await scenes.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Scenes' })
  const presets = dialog.getByRole('tab', { name: 'Presets' })
  const saved = dialog.getByRole('tab', { name: 'My scenes' })
  await expect(presets).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(saved).toBeFocused()
  await expect(dialog.getByRole('textbox')).toBeVisible()
  const share = dialog.getByRole('button', { name: 'Share setup' })
  await expect(share).toBeDisabled()
  await expect(share).toHaveAccessibleDescription('Add an object to the scene to share your setup.')
  await page.keyboard.press('ArrowLeft')
  await expect(presets).toBeFocused()
  await expect(dialog.getByRole('textbox')).toBeHidden()
  await expect(share).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('searchbox')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: 'Surprise me' })).toBeFocused()
  await expect(page.getByRole('tooltip')).toHaveText('Surprise me')
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: 'All', exact: true })).toBeFocused()
  const experiments = dialog.getByRole('button', { name: 'Experiments' })
  await experiments.press('Space')
  await expect(experiments).toHaveAttribute('aria-pressed', 'true')
  const card = dialog.getByRole('button', { name: 'Open preset Jawbreaker' })
  await expect.poll(() => card.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await card.press('Enter')
  await expect(dialog).toBeHidden()
  await expect(scenes).toBeFocused()
})

test.describe('mobile scene gallery', () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true })
  test('fits a narrow screen and opens a preset by touch', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Scenes', exact: true }).tap()
    const dialog = page.getByRole('dialog', { name: 'Scenes' })
    await dialog.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    const bounds = await dialog.boundingBox()
    await dialog.getByRole('tab', { name: 'My scenes' }).tap()
    await expect(dialog.getByRole('textbox')).toBeVisible()
    expect(await dialog.boundingBox()).toEqual(bounds)
    await dialog.getByRole('tab', { name: 'Presets' }).tap()
    await dialog.getByRole('button', { name: 'Experiments' }).tap()
    expect(await dialog.boundingBox()).toEqual(bounds)
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true)
    await dialog.getByRole('button', { name: 'Open preset Jawbreaker' }).tap()
    await expect(dialog).toBeHidden()
    const badge = page.getByRole('group', { name: 'Preset controls' })
    await expect(badge).toHaveText('Jawbreaker')
    await badge.getByRole('button', { name: 'Restart preset' }).tap()
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Remove all' })).toBeEnabled()
  })

  test('crushes, replays, restarts, undoes and shares a preset by touch', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('Scenes').tap()
    await button('Experiments').tap()
    await button('Open preset Double Trouble').tap()
    const restart = button('Restart preset')
    await expect(restart).toBeEnabled()

    const lower = button('Lower')
    const box = (await lower.boundingBox())!
    const touch = await context.newCDPSession(page)
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    })
    await expect(lower).toHaveAttribute('data-active', 'true')
    await expect(lower).toHaveAttribute('data-active', 'false', { timeout: 20000 })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await touch.detach()

    await button('Replay last crush').tap()
    await expect(restart).toBeHidden()
    await expect(page.getByRole('slider', { name: 'Replay timeline' })).toBeVisible()
    await button('Exit replay').tap()
    await restart.tap()
    await expect(button('Reset press')).toBeDisabled()
    await button('Undo').tap()
    await expect(button('Reset press')).toBeEnabled()
    await expect(restart).toBeEnabled()

    await button('Scenes').tap()
    await button('Share setup').tap()
    await expect(button('Copied')).toBeVisible()
    const link = await page.evaluate(() => navigator.clipboard.readText())
    await page.goto('about:blank')
    await page.goto(link)
    await expect(button('Remove all')).toBeEnabled()
    await expect(button('Point')).toHaveAttribute('aria-pressed', 'true')
    await expect(button('Spikes')).toHaveAttribute('aria-pressed', 'true')
    await expect(button('Reset press')).toBeDisabled()
    await expect(button('Replay last crush')).toBeDisabled()
    await expect(restart).toBeHidden()
  })
})

test('shows every preset thumbnail and filters the gallery by category', async ({ page }) => {
  await sandbox(page)
  await page.getByRole('button', { name: 'Scenes', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Scenes' })
  const cards = dialog.getByRole('button', { name: /^Open preset / })
  await expect(cards).toHaveCount(22)
  await expect.poll(() => cards.locator('img').evaluateAll(images =>
    images.every(img => img instanceof HTMLImageElement && img.naturalWidth > 0))).toBe(true)
  for (const [category, count] of [['Satisfying', 7], ['Chaos', 7], ['Experiments', 4], ['Challenges', 4]] as const) {
    await dialog.getByRole('button', { name: category, exact: true }).click()
    await expect(cards).toHaveCount(count)
    await expect(cards.locator('small')).toHaveText(Array(count).fill(category))
  }
  await dialog.getByRole('button', { name: 'Open preset Safe Parking' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('button', { name: /^Point/ })).toHaveAttribute('aria-pressed', 'true')
})

test('restarts an edited preset as one undoable change and keeps its badge in step with history', async ({ page }) => {
  const { clear } = await sandbox(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const restart = button('Restart preset')
  const speed = page.getByRole('slider', { name: 'Ram speed', exact: true })
  await expect(restart).toBeHidden()
  await button('Scenes').click()
  await button('Open preset Jawbreaker').click()
  await expect(speed).toHaveValue('0.4')
  await speed.press('Home')
  await expect(speed).toHaveValue('0.1')
  await restart.click()
  await expect(speed).toHaveValue('0.4')
  await expect(restart).toBeEnabled()
  await page.keyboard.press('Control+z')
  await expect(speed).toHaveValue('0.1')
  await expect(restart).toBeEnabled()
  await page.keyboard.press('Control+z')
  await expect(restart).toBeHidden()
  await button('Redo').click()
  await expect(restart).toBeEnabled()
  await button('Redo').click()
  await expect(speed).toHaveValue('0.4')
  await expect(restart).toBeEnabled()
  const badge = page.getByRole('group', { name: 'Preset controls' })
  await button('Scenes').click()
  await button('Open preset Safe Parking').click()
  await expect(badge).toContainText('Safe Parking')
  await page.keyboard.press('Control+z')
  await expect(badge).toContainText('Jawbreaker')
  await button('Redo').click()
  await expect(badge).toContainText('Safe Parking')
  await clear.click()
  await expect(restart).toBeHidden()
  await button('Undo').click()
  await expect(badge).toContainText('Safe Parking')
})

test('keeps Surprise me in the gallery and skips the current preset', async ({ page }) => {
  await sandbox(page)
  const controls = page.getByRole('group', { name: 'Preset controls' })
  const dialog = page.getByRole('dialog', { name: 'Scenes' })
  const scenes = page.getByRole('button', { name: 'Scenes', exact: true })
  await scenes.click()
  await dialog.getByRole('button', { name: 'Open preset Jawbreaker' }).click()
  await expect(controls).toContainText('Jawbreaker')
  await scenes.click()
  await dialog.getByRole('button', { name: 'Experiments' }).click()
  await dialog.getByRole('button', { name: 'Surprise me' }).click()
  await expect(controls.locator('span')).toHaveText(/^(Double Trouble|Last One Standing|Walking on Eggshells)$/)
  const previous = await controls.locator('span').innerText()
  await expect(controls.getByRole('button')).toHaveCount(1)
  await scenes.click()
  await dialog.getByRole('button', { name: 'Surprise me' }).click()
  await expect(controls.locator('span')).not.toHaveText(previous)
})

test('keeps restart through a crush and save, then clears it on a saved scene or link', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const { reset } = await sandbox(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const restart = button('Restart preset')
  const speed = page.getByRole('slider', { name: 'Ram speed', exact: true })
  const scenes = button('Scenes')
  await scenes.click()
  await button('Open preset Jawbreaker').click()
  await speed.press('End')
  await expect(speed).toHaveValue('0.85')
  await button('Lower').focus()
  await page.keyboard.down('ArrowDown')
  await expect(button('Lower')).toHaveAttribute('data-active', 'true')
  await expect(button('Lower')).toHaveAttribute('data-active', 'false', { timeout: 15000 })
  await page.keyboard.up('ArrowDown')
  await expect(restart).toBeEnabled()
  await expect(page.getByRole('group', { name: 'Preset controls' }).getByRole('button')).toHaveCount(1)
  await button('Replay last crush').click()
  await expect(restart).toBeHidden()
  await expect(page.getByRole('slider', { name: 'Replay timeline' })).toBeVisible()
  await button('Exit replay').click()
  await expect(restart).toBeEnabled()
  await reset.click()
  await expect(reset).toBeDisabled()
  await expect(speed).toHaveValue('0.85')
  await scenes.click()
  await button('Share setup').click()
  await expect(button('Copied')).toBeVisible()
  const link = await page.evaluate(() => navigator.clipboard.readText())
  await page.getByRole('tab', { name: 'My scenes' }).click()
  await page.getByLabel('Scene name').fill('Fast geode')
  await button('Save').click()
  await restart.click()
  await expect(speed).toHaveValue('0.4')
  await button('Undo').click()
  await expect(speed).toHaveValue('0.85')
  await expect(restart).toBeEnabled()
  await scenes.click()
  await button('Open preset Jawbreaker').click()
  await expect(restart).toBeEnabled()
  await scenes.click()
  await page.getByRole('tab', { name: 'My scenes' }).click()
  await button('Load Fast geode').getByText('Fast geode').click()
  await expect(restart).toBeHidden()
  await expect(speed).toHaveValue('0.85')
  await scenes.click()
  await button('Open preset Jawbreaker').click()
  await expect(restart).toBeEnabled()
  await page.evaluate(hash => { location.hash = hash }, new URL(link).hash)
  await expect(restart).toBeHidden()
  await expect(speed).toHaveValue('0.85')
})
