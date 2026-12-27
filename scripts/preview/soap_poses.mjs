// The bar of soap under each head, dented, pressed and released, for scripts/preview/soap.py.
// Run from the repository root: node scripts/preview/soap_poses.mjs
import { init } from '@dimforge/rapier3d-compat'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'

const folder = '.previews/soap-bar/'
await mkdir(folder, { recursive: true })
const server = await createServer({
  configFile: false, logLevel: 'error', appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
})
try {
  const { PressSimulation } = await server.ssrLoadModule('/src/simulation/PressSimulation.ts')
  const { soapPattern } = await server.ssrLoadModule('/src/objects/soap.ts')
  const { unsquash } = await server.ssrLoadModule('/src/rendering/soapPiece.ts')
  await init()
  const scale = 0.75
  // Saved in the unscaled model frame.
  const placed = body => {
    const { x, y, z } = body.translation(), r = body.rotation()
    return { position: [x, y, z].map(v => v / scale), rotation: [r.w, r.x, r.y, r.z] }
  }
  // Where a point of a flattened piece was in the bar, as a matrix by columns.
  function squashOf(steps) {
    if (!steps.length) return null
    const rest = steps.map(step => ({ ...step, base: step.base / scale }))
    const shift = unsquash(rest, [0, 0, 0])
    const linear = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].flatMap(axis => unsquash(rest, axis).map((v, i) => v - shift[i]))
    return { linear, shift }
  }
  const piece = ({ body, compression, geometry: { center, vertices, indices, exteriorIndexCount, volume, soap } }) => ({
    center: [center.x, center.y, center.z].map(v => v / scale), vertices: Array.from(vertices, v => v / scale), indices: Array.from(indices),
    skin: exteriorIndexCount, squash: squashOf(soap.squash), share: soap.squash.reduce((share, step) => share * step.share, 1),
    // The current squeeze is local to the piece. Only its translation changes units.
    compression: compression?.elements.map((v, i) => i >= 12 && i < 15 ? v / scale : v),
    volume: volume / scale ** 3, ...placed(body),
  })
  for (const head of ['flat', 'cylinder', 'wedge', 'point']) {
    const simulation = new PressSimulation('empty')
    simulation.loadSharedScene({
      head, fixture: 'none', speed: 0.6, force: 2500,
      pieces: [{ id: 'soap', scale, pose: { position: { x: 0, y: 0.17 * scale + 0.002, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }],
    })
    const step = () => simulation.advance(1 / 120)
    for (let i = 0; i < 160; i++) step()
    const [bar] = simulation.workpieces.values()
    simulation.move('lower')
    let dented
    for (let i = 0; i < 900 && !bar.fragments; i++) {
      dented = { gap: simulation.press.gap / scale, dents: bar.dents, ...placed(bar.physics.body) }
      step()
    }
    const { dents } = bar
    const cracks = soapPattern(dents).map(({ center: { x, y, z }, vertices, indices }) => ({ center: [x, y, z], vertices, indices }))
    for (let i = 0; i < 700 && simulation.press.command === 'lower'; i++) step()
    const pressed = { gap: simulation.press.gap / scale, pieces: bar.fragments.map(piece) }
    simulation.move('raise')
    for (let i = 0; i < 900 && (simulation.running || !simulation.press.atTop); i++) step()
    const released = { gap: simulation.press.gap / scale, pieces: bar.fragments.map(piece) }
    await writeFile(`${folder}${head}.json`, JSON.stringify({ head, scale, dented, dents, cracks, pressed, released }))
    console.log(head, 'splits at gap', dented.gap.toFixed(3), 'into', cracks.length, 'then', released.pieces.length, 'pieces')
    simulation.dispose()
  }
} finally {
  await server.close()
}
