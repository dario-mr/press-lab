// Original wrap for the studio study. Run from the repository root.
import { chromium } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'

const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 4096
    canvas.height = 2048
    const c = canvas.getContext('2d')
    const cream = '#fff5db', gold = '#ffb840'
    c.fillStyle = '#bd091b'
    c.fillRect(0, 0, canvas.width, canvas.height)
    c.translate(2048, 1024)
    for (const [y, color] of [[420, '#e11523'], [540, '#8e0016'], [596, gold], [612, cream], [645, '#ca071a']]) {
      c.beginPath()
      for (let x = -2048; x <= 2048; x += 2) {
        c.lineTo(x, y - 245 * Math.sin(x * Math.PI / 1024))
      }
      c.lineTo(2048, 1024)
      c.lineTo(-2048, 1024)
      c.fillStyle = color
      c.fill()
    }
    const label = (text, x, y, size, color, face = 'Arial Black') => {
      c.fillStyle = color
      c.font = 'bold ' + size + 'px "' + face + '", sans-serif'
      c.textAlign = 'center'
      c.fillText(text, x, y)
    }
    c.save()
    c.transform(1, -0.176, -0.1, 1, 0, -70)
    for (const [shift, color] of [[20, '#77051b'], [0, cream]]) {
      label('PRESS', shift, shift, 510, color, 'Impact')
      label('C O L A', shift, 322 + shift, 248, color)
    }
    label('★   O R I G I N A L   ★', 10, -486, 57, gold)
    c.restore()
    label('330 mL', 0, 861, 62, cream)
    label('SPARKLING  •  CLASSIC COLA', 0, 913, 28, cream)
    for (let i = 0; i < 80; i++) {
      c.fillStyle = cream
      c.fillRect(1320 + i * 6, 90, i % 3 + 1, 272)
    }
    label('PRESS LAB', 1560, -100, 91, cream)
    label('ALUMINIUM    /    RECYCLE', 1560, -10, 28, cream)
    return canvas.toDataURL()
  })
  await mkdir('.previews/can', { recursive: true })
  await writeFile('.previews/can/wrap.png', Buffer.from(url.split(',')[1], 'base64'))
} finally {
  await browser.close()
}
