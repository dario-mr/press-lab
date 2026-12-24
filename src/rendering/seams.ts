import { Vector3, type BufferGeometry } from 'three'

/** Groups the smooth vertices that a texture seam splits. */
export function findSeams({ attributes: { position, normal } }: BufferGeometry) {
  const twins = new Map<string, number[]>()
  const round = (value: number) => Math.round(value * 1e4)
  for (let i = 0; normal && i < position.count; i++) {
    const key = `${round(position.getX(i))},${round(position.getY(i))},${round(position.getZ(i))},`
      + `${round(normal.getX(i))},${round(normal.getY(i))},${round(normal.getZ(i))}`
    const group = twins.get(key)
    if (group) group.push(i)
    else twins.set(key, [i])
  }
  return [...twins.values()].filter(group => group.length > 1)
}

/** Averages the normals of each group, or the seam shows as a crease. */
export function joinSeams({ attributes: { normal } }: BufferGeometry, seams: readonly number[][]) {
  const sum = new Vector3()
  for (const group of seams) {
    sum.set(0, 0, 0)
    for (const i of group) {
      sum.x += normal.getX(i)
      sum.y += normal.getY(i)
      sum.z += normal.getZ(i)
    }
    sum.normalize()
    for (const i of group) normal.setXYZ(i, sum.x, sum.y, sum.z)
  }
}
