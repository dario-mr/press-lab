import { ColliderDesc, SoftBodyDesc, SoftBodyMaterial } from '@dimforge/rapier3d-compat'
import { createRig } from '../simulation/rig.mjs'

const canHeight = 1.06
export const canMinGap = 0.36
const segments = 20
const wallStart = 2
const wallEnd = 9

// The first and last rings meet shallow caps. All rings are part of the same thin shell.
const profile = [
  [0, 0.289], [0.036, 0.335], [0.1, 0.356], [0.23, 0.356], [0.36, 0.356],
  [0.49, 0.356], [0.62, 0.356], [0.75, 0.356], [0.88, 0.356], [0.97, 0.326],
  [1.035, 0.294], [canHeight, 0.301], [1.043, 0.267],
]

export const canWallStart = wallStart * segments * 6
export const canWallEnd = wallEnd * segments * 6

export function createCanRig() {
  const rig = createRig(canMinGap)
  const recovery = rig.world.integrationParameters.softBodiesRecovery
  recovery.crossingRepulsion = true
  recovery.crossingRepulsionSelfGuide = true
  rig.world.integrationParameters.softBodiesRecovery = recovery
  return rig
}

/**
 * @param {{x?: number, z?: number, angle?: number, selfContacts?: boolean}} [options]
 */
export function aluminiumCan({ x = 0, z = 0, angle = 0, selfContacts = true } = {}) {
  const skin = 0.018
  const vertices = []
  const faces = []
  /** @type {number[]} */
  const structural = []
  /** @type {number[]} */
  const bendingEdges = []
  /** @type {Map<number, number>} */
  const adjacent = new Map()
  const vertexCount = profile.length * segments + 2

  /**
   * @param {number} a
   * @param {number} b
   * @param {number} opposite
   */
  function addEdge(a, b, opposite) {
    const key = Math.min(a, b) * vertexCount + Math.max(a, b)
    const previous = adjacent.get(key)
    if (previous === undefined) {
      structural.push(a, b)
      adjacent.set(key, opposite)
    } else {
      // The vertices opposite a shared edge form a bending spring across the hinge.
      bendingEdges.push(previous, opposite)
    }
  }

  for (const [ring, [y, radius]] of profile.entries()) {
    for (let segment = 0; segment < segments; segment++) {
      const t = segment / segments * Math.PI * 2
      const imperfection = ring >= wallStart && ring <= wallEnd
        ? 0.006 * Math.sin(3 * t + 0.67 * ring) + 0.004 * Math.cos(7 * t - ring)
        : 0
      const radialDistance = radius + imperfection
      vertices.push(radialDistance * Math.cos(t + angle), y, radialDistance * Math.sin(t + angle))

      if (ring < profile.length - 1) {
        const a = ring * segments + segment
        const b = ring * segments + (segment + 1) % segments
        const c = a + segments
        const d = b + segments
        if ((ring + segment) % 2 === 0) faces.push(a, c, b, b, c, d)
        else faces.push(a, c, d, a, d, b)
      }
    }
  }

  const bottom = vertices.length / 3
  const top = bottom + 1
  const lid = (profile.length - 1) * segments
  vertices.push(0, 0.026, 0, 0, 1.043, 0)
  for (let i = 0; i < segments; i++) {
    const next = (i + 1) % segments
    faces.push(bottom, i, next, top, lid + next, lid + i)
  }

  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i]
    const b = faces[i + 1]
    const c = faces[i + 2]
    addEdge(a, b, c)
    addEdge(b, c, a)
    addEdge(c, a, b)
  }

  const material = SoftBodyMaterial.uniform(100, 1)
  material.bendSoftness = { naturalFrequency: 35, dampingRatio: 1 }
  material.edgePlasticYield = 0.025
  material.edgePlasticCreep = 24
  material.edgePlasticMax = 0.55

  return new SoftBodyDesc(vertices)
    .setSurface(faces)
    .setEdges(structural)
    .setBendEdges(bendingEdges)
    .setOriented(false)
    .setMass(1.6)
    .setMaterial(material)
    .setParticleRadius(skin)
    .setSurfaceCollider(ColliderDesc.ball(skin).setFriction(0.63))
    .setLinearDamping(0.45)
    .setTranslation({ x, y: skin + 0.008, z })
    .setSelfContacts(selfContacts)
}
