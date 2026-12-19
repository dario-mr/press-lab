import { Box3, BufferGeometry, CanvasTexture, Float32BufferAttribute, SRGBColorSpace, Vector3 } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { bindSurfaceDetail } from './workpieceModels'

const bevelSteps = 3

// Corrugated board cannot fold to a knife edge: round every box edge over a
// few board thicknesses, and keep the flat panels fine enough to follow folds.
function cartonShell(bounds: Box3) {
  const size = bounds.getSize(new Vector3())
  const center = bounds.getCenter(new Vector3())
  const half = size.clone().multiplyScalar(0.5).toArray()
  const radius = 0.017 * Math.max(...half) * 2
  const cell = Math.max(...half) / 18
  const inner = half.map(extent => extent - radius)
  // Bevel stations sit at equal angles once each point is pushed onto the arc.
  const stations = half.map((extent, axis) => {
    const count = Math.max(1, Math.round(2 * inner[axis] / cell))
    const flat = Array.from({ length: count + 1 }, (_, i) => (2 * i / count - 1) * inner[axis])
    const bevel = Array.from({ length: bevelSteps }, (_, i) => inner[axis] + radius * Math.tan((i + 1) / bevelSteps * Math.PI / 4))
    return [...bevel.map(value => -value).reverse(), ...flat, ...bevel]
  })
  const position: number[] = []
  const point = new Vector3()
  const core = new Vector3()
  for (let normal = 0; normal < 3; normal++) {
    const u = (normal + 1) % 3
    const v = (normal + 2) % 3
    for (const sign of [-1, 1]) {
      const vertex = (i: number, j: number) => {
        point.setComponent(normal, sign * half[normal]).setComponent(u, stations[u][i]).setComponent(v, stations[v][j])
        core.set(...point.toArray().map((value, axis) => Math.max(-inner[axis], Math.min(inner[axis], value))) as [number, number, number])
        point.sub(core).setLength(radius).add(core).add(center)
        return point.toArray()
      }
      for (let i = 0; i + 1 < stations[u].length; i++) {
        for (let j = 0; j + 1 < stations[v].length; j++) {
          const a = vertex(i, j), b = vertex(i + 1, j), c = vertex(i + 1, j + 1), d = vertex(i, j + 1)
          position.push(...(sign > 0 ? [...a, ...b, ...c, ...a, ...c, ...d] : [...a, ...c, ...b, ...a, ...d, ...c]))
        }
      }
    }
  }
  const soup = new BufferGeometry()
  soup.setAttribute('position', new Float32BufferAttribute(position, 3))
  const shell = mergeVertices(soup, 1e-6)
  soup.dispose()
  shell.computeVertexNormals()
  shell.setAttribute('restPosition', shell.attributes.position.clone())
  return shell
}

/** A rounded, finely divided carton carried by the coarse simulated shell. */
export function cartonModel(rest: Float32Array, triangles: Uint32Array, damage?: Float32Array) {
  return bindSurfaceDetail(cartonShell(new Box3().setFromArray(rest)), rest, triangles, { damage })
}

let print: CanvasTexture | undefined

// One sheet holds every printed mark: the parcel label on the left half and
// the flexographic ink stamps, white on black, on the right half.
export function cartonPrint() {
  if (print) return print
  const canvas = document.createElement('canvas')
  canvas.width = 1536
  canvas.height = 512
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, 1536, 512)
  drawLabel(ctx)
  ctx.save()
  ctx.translate(768, 0)
  drawMarks(ctx)
  ctx.restore()
  print = new CanvasTexture(canvas)
  print.colorSpace = SRGBColorSpace
  print.anisotropy = 4
  return print
}

function drawLabel(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = '#f9f7ed'
  ctx.fillRect(0, 0, 768, 512)
  ctx.fillStyle = '#20201c'
  ctx.fillRect(30, 28, 708, 94)
  ctx.font = 'bold 53px sans-serif'
  ctx.fillStyle = '#f9f7ed'
  ctx.fillText('PRESS LAB', 52, 94)
  ctx.font = 'bold 38px sans-serif'
  ctx.fillText('GROUND', 535, 90)
  ctx.fillStyle = '#20201c'
  ctx.font = 'bold 70px sans-serif'
  ctx.fillText('PL  2048', 42, 211)
  ctx.font = 'bold 27px monospace'
  ctx.fillText('SORT  B7', 547, 175)
  ctx.fillText('1 OF 1', 547, 212)
  ctx.fillRect(32, 235, 704, 5)
  // Code 39, including the start and stop characters.
  const patterns = [0x094, 0x052, 0x043, 0x085, 0x061, 0x034, 0x031, 0x124, 0x094]
  let x = 44
  for (const pattern of patterns) {
    for (let i = 0; i < 9; i++) {
      const width = (pattern & (256 >> i)) ? 12 : 5
      if (i % 2 === 0) ctx.fillRect(x, 270, width, 134)
      x += width
    }
    x += 5
  }
  ctx.textAlign = 'center'
  ctx.font = 'bold 36px monospace'
  ctx.fillText('P L - 2 0 4 8', 384, 460)
  ctx.textAlign = 'left'
}

// Handling arrows, a recycling loop and the board grade stamp.
function drawMarks(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = ctx.strokeStyle = '#fff'
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const x of [70, 190]) {
    ctx.fillRect(x - 14, 120, 28, 120)
    ctx.beginPath()
    ctx.moveTo(x - 50, 130)
    ctx.lineTo(x, 50)
    ctx.lineTo(x + 50, 130)
    ctx.fill()
  }
  ctx.fillRect(10, 268, 240, 14)
  ctx.font = 'bold 34px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('THIS SIDE UP', 130, 330)

  ctx.lineWidth = 16
  for (let i = 0; i < 3; i++) {
    const start = i * 2 * Math.PI / 3 - Math.PI / 2 + 0.35
    ctx.beginPath()
    ctx.arc(390, 165, 70, start, start + 1.35)
    ctx.stroke()
    const end = start + 1.35
    const tip = [390 + 70 * Math.cos(end), 165 + 70 * Math.sin(end)]
    const along = [-Math.sin(end), Math.cos(end)]
    const out = [Math.cos(end), Math.sin(end)]
    ctx.beginPath()
    ctx.moveTo(tip[0] + along[0] * 30, tip[1] + along[1] * 30)
    ctx.lineTo(tip[0] + out[0] * 24, tip[1] + out[1] * 24)
    ctx.lineTo(tip[0] - out[0] * 24, tip[1] - out[1] * 24)
    ctx.fill()
  }
  ctx.font = 'bold 30px sans-serif'
  ctx.fillText('RECYCLABLE', 390, 300)

  ctx.lineWidth = 7
  ctx.beginPath()
  ctx.arc(640, 190, 112, 0, 2 * Math.PI)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(640, 190, 92, 0, 2 * Math.PI)
  ctx.stroke()
  ctx.font = 'bold 24px sans-serif'
  ctx.fillText('BOX MAKER', 640, 135)
  ctx.font = 'bold 21px sans-serif'
  ctx.fillText('SINGLE WALL', 640, 175)
  ctx.fillText('32 ECT', 640, 207)
  ctx.font = 'bold 17px sans-serif'
  ctx.fillText('GROSS WT LT 65 LB', 640, 240)
  ctx.font = 'bold 44px monospace'
  ctx.fillText('4C.0C01.004', 384, 440)
  ctx.textAlign = 'left'
}
