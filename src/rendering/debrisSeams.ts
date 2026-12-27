import { Quaternion, Vector3 } from 'three'
import type { FragmentGeometry } from '../objects/cuboidFracture'
import type { RigidFragment } from '../objects/fracturePhysics'
import { keyboardSize } from '../objects/keyboard'
import { showsCracks, type WorkpieceDefinition } from '../objects/workpieceDefinitions'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { crackEdges, edgeStride, openingSeams } from './crackEdges'
import { surfaceJoints } from './workpieceAssets'
import { plankRim } from './crate'

interface Site {
  shard: RigidFragment
  position: Vector3
  outward: Vector3
}

/** A point on a crack of an unbroken piece. Cracks run outward from the tool, so most points lie near it. */
export function crackSite({ crackContact, pose, fractureDefinition }: WorkpieceInstance) {
  if (!crackContact || !pose) return
  const lines = crackEdges(fractureDefinition)
  const hit = new Vector3().fromArray(crackContact.point)
  const end = new Vector3()
  let site: Vector3 | undefined
  for (let i = 0; i < 6 && lines.length; i++) {
    const j = Math.floor(Math.random() * lines.length / edgeStride) * edgeStride
    const p = new Vector3().fromArray(lines, j).lerp(end.fromArray(lines, j + 3), Math.random())
    if (!site || p.distanceToSquared(hit) < site.distanceToSquared(hit)) site = p
  }
  if (!site) return
  const rotation = new Quaternion().copy(pose.orientation)
  const outward = site.clone().normalize().applyQuaternion(rotation)
  return { position: site.multiplyScalar(fractureDefinition.size?.factor ?? 1).applyQuaternion(rotation).add(pose.position), outward }
}

// Sample in model space, then follow the owning shard to its current pose.
// Several solver steps (including a second split) can precede one render.
export function debrisSites(definition: WorkpieceDefinition, sources: RigidFragment[], previous?: readonly RigidFragment[]) {
  if (definition.representation !== 'rigid' || !definition.fracturePattern) return
  const { id, fracturePattern } = definition
  const authored = id === 'geode' || id === 'dolls' || id === 'laptop'
  if (!showsCracks(definition) && id !== 'egg' && id !== 'crate' && id !== 'keyboard' && !authored) return
  const scale = definition.size?.factor ?? 1
  const rotation = new Quaternion()
  function world(shard: RigidFragment, p: Vector3): Site {
    const { body, geometry } = shard
    rotation.copy(body.rotation())
    p.multiplyScalar(scale).sub(geometry.center).applyQuaternion(rotation)
    const outward = p.clone().normalize()
    return { shard, position: p.add(body.translation()), outward }
  }
  // Across the crease, where the case and the board have snapped.
  if (id === 'keyboard') return () => {
    const shard = sources[Math.floor(Math.random() * sources.length)]
    return world(shard, new Vector3(0, 0, (Math.random() - 0.5) * keyboardSize.depth).add(shard.geometry.keyboard!.crease!))
  }
  // At most seven particles per material are shed on secondary breaks.
  // Limit tracing when a whole pile of fragments splits in one step.
  if (previous && !authored && sources.length > 10) {
    const stride = sources.length / 10
    const start = Math.random() * stride
    sources = Array.from({ length: 10 }, (_, i) => sources[Math.floor(start + i * stride)])
  }
  const sites: { shard: RigidFragment; p: Vector3 }[] = []
  function pick() {
    if (!sites.length) return
    const { shard, p } = sites[Math.floor(Math.random() * sites.length)]
    return world(shard, p.clone())
  }
  if (authored) {
    // A geode half can hold many meshes. Ignore their shared edges until
    // the two neighbours have actually separated into different bodies.
    const base = definition.size?.definition ?? definition
    if (base.representation !== 'rigid' || !base.fracturePattern) return
    const bodies = new Map(sources.map(shard => [shard.geometry, shard]))
    const owners = new Map<FragmentGeometry, RigidFragment>()
    function visit(cell: FragmentGeometry, original: FragmentGeometry, group?: RigidFragment) {
      const body = group ?? bodies.get(cell)
      if (body && cell.dollScale === undefined) owners.set(original, body)
      if (cell.dollScale !== undefined && body) return
      cell.children?.forEach((child, i) => visit(child, original.children![i], id === 'geode' ? body : undefined))
    }
    fracturePattern.forEach((cell, i) => visit(cell, base.fracturePattern![i]))
    for (const [cell, shard] of owners) {
      for (const { neighbour, point } of surfaceJoints(cell) ?? []) {
        const other = neighbour && owners.get(neighbour)
        if (!neighbour || (other && other !== shard)) sites.push({ shard, p: point })
      }
    }
    return sites.length ? pick : undefined
  }
  if (id === 'crate') {
    const parents = new Map<FragmentGeometry, FragmentGeometry>()
    for (const shard of previous ?? []) {
      for (const child of shard.geometry.children ?? []) parents.set(child, shard.geometry)
    }
    for (const shard of sources) {
      const cell = shard.geometry
      for (const p of plankRim(cell.plank!, parents.get(cell)?.plank)) sites.push({ shard, p })
    }
    return pick
  }

  const cells = previous ? sources.map(s => s.geometry) : fracturePattern
  const { lines, owners } = openingSeams(definition, previous ? cells : undefined)
  const bodies = new Map(sources.map(shard => [shard.geometry, shard]))
  const shards = cells.map(cell => bodies.get(cell))
  // Tessellation density varies considerably between the lip and wall of
  // a bottle. Weight by length so tiny triangles don't monopolize a burst.
  const cumulative = new Float32Array(owners.length)
  let length = 0
  for (let i = 0, j = 0; i < owners.length; i++, j += edgeStride) {
    if (shards[owners[i]]) length += Math.hypot(lines[j + 3] - lines[j], lines[j + 4] - lines[j + 1], lines[j + 5] - lines[j + 2])
    cumulative[i] = length
  }
  const end = new Vector3()
  return () => {
    if (!length) return
    const target = Math.random() * cumulative[cumulative.length - 1]
    let low = 0, high = cumulative.length - 1
    while (low < high) {
      const mid = (low + high) >>> 1
      if (cumulative[mid] > target) high = mid
      else low = mid + 1
    }
    const j = low * edgeStride
    const p = new Vector3().fromArray(lines, j).lerp(end.fromArray(lines, j + 3), Math.random())
    return world(shards[owners[low]]!, p)
  }
}
