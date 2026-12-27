// The artwork pressed into the bar of soap, as a depth map for scripts/preview/soap.py: white is deep.
// Uses the Copperplate and SignPainter fonts of macOS. Run from the repository root:
// node scripts/preview/soap_stamp.mjs
import { chromium } from '@playwright/test'
import { mkdir } from 'node:fs/promises'

const [width, height, margin, notch] = [1600, 1000, 96, 70]
const [left, top, right, bottom] = [margin, margin, width - margin, height - margin]
const arc = `A${notch} ${notch} 0 0 0`
const frame = `M${left + notch} ${top}H${right - notch}${arc} ${right} ${top + notch}V${bottom - notch}${arc} ${right - notch} ${bottom}`
  + `H${left + notch}${arc} ${left} ${bottom - notch}V${top + notch}${arc} ${left + notch} ${top}Z`
const capitals = 'font-family="Copperplate" font-size="100" letter-spacing="17" stroke="#fff" stroke-width="2.5"'
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <g fill="none" stroke="#fff" stroke-width="12">
    <path d="${frame}" stroke-width="13"/>
    <circle cx="1290" cy="395" r="62"/><circle cx="1386" cy="300" r="37"/><circle cx="1398" cy="428" r="25"/>
  </g>
  <g fill="#fff" text-anchor="middle">
    <text x="808" y="268" ${capitals}>PRESS LAB</text>
    <text x="808" y="826" ${capitals}>TRIPLE MILLED</text>
    <text x="770" y="652" font-family="SignPainter" font-size="470" letter-spacing="4" stroke="#fff" stroke-width="5" transform="rotate(-5 770 560)">Suds</text>
  </g>
</svg>`

const folder = '.previews/soap-bar/'
await mkdir(folder, { recursive: true })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width, height } })
  // The blur gives the walls of the letters a slope.
  await page.setContent(`<style>body { margin: 0; background: #000 } svg { display: block; filter: blur(2.6px) }</style>${svg}`)
  await page.screenshot({ path: `${folder}stamp.png` })
} finally {
  await browser.close()
}
