import { BufferAttribute, BufferGeometry, CanvasTexture, Float32BufferAttribute, SRGBColorSpace, Vector3 } from 'three'

// Weld the simulation at the corners, but share shading normals only
// within a cardboard panel. A crease never opens a hole in the paper.
export function cartonPanels(rest: Float32Array, triangles: Uint32Array) {
  const mesh = new BufferGeometry()
  const lookup = new Map<number, number>()
  const source: number[] = []
  const indices: number[] = []
  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()
  for (let i = 0; i < triangles.length; i += 3) {
    a.fromArray(rest, triangles[i] * 3)
    b.fromArray(rest, triangles[i + 1] * 3).sub(a)
    c.fromArray(rest, triangles[i + 2] * 3).sub(a)
    const normal = b.cross(c)
    const axis = Math.abs(normal.x) > Math.abs(normal.y) ? 0 : 1
    const panel = Math.abs(normal.z) > Math.abs(normal.getComponent(axis)) ? 2 : axis
    for (let j = 0; j < 3; j++) {
      const index = triangles[i + j]
      const key = index * 3 + panel
      if (!lookup.has(key)) lookup.set(key, source.push(index) - 1)
      indices.push(lookup.get(key)!)
    }
  }
  mesh.setIndex(indices)
  mesh.setAttribute('restPosition', new Float32BufferAttribute(source.flatMap(i => Array.from(rest.subarray(3 * i, 3 * i + 3))), 3))
  const position = new BufferAttribute(new Float32Array(source.length * 3), 3)
  mesh.setAttribute('position', position)
  function update(points: Float32Array) {
    for (let i = 0; i < source.length; i++) {
      const offset = source[i] * 3
      position.setXYZ(i, points[offset], points[offset + 1], points[offset + 2])
    }
    position.needsUpdate = true
    mesh.computeVertexNormals()
    mesh.boundingSphere = mesh.boundingBox = null
  }
  return { geometry: mesh, update }
}

let label: CanvasTexture | undefined

export function shippingLabel() {
  if (label) return label
  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 512
  const ctx = canvas.getContext('2d')!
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
  label = new CanvasTexture(canvas)
  label.colorSpace = SRGBColorSpace
  label.anisotropy = 4
  return label
}
