// Lets the wax of the lava lamp warm up and stores a few moments, so a new lamp is already moving.
// Run after changing src/objects/lavaWax.ts or the shape of the bottle: node scripts/bake/lava-wax.mjs
import { existsSync, writeFileSync } from 'node:fs'

const file = new URL('../../src/assets/models/lava-wax.json', import.meta.url)
if (!existsSync(file)) writeFileSync(file, '[]')
const { cavityRadius, count, floor, LavaWax, margin, stride } = await import('../../src/objects/lavaWax.ts')

const cold = []
for (let layer = 0; cold.length < count; layer++) {
  const y = floor + margin + 0.95 * layer
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
    const [x, z] = [1.12 * (i + (j + layer) % 2 / 2), 0.98 * j + 0.4 * (layer % 2)]
    if (Math.hypot(x, z) < cavityRadius(y) - margin && cold.length < count) cold.push([x, y, z, 0, 0, 0, 0.5 + 0.2 * Math.sin(3 * x + 5 * z), -1])
  }
}
const particles = Float32Array.from(cold.flat())
if (particles.length !== count * stride) throw new Error('Cold wax does not match the solver layout')
const wax = new LavaWax({ particles, pending: 0 })
const moments = process.argv.slice(2).map(Number)
let time = 0
const states = (moments.length ? moments : [97, 121, 139, 163]).map(moment => {
  wax.flow(moment - time, { x: 0, y: 1, z: 0 })
  time = moment
  return Array.from(wax.particles, value => Math.round(value * 1000) / 1000)
})
writeFileSync(file, JSON.stringify(states) + '\n')
