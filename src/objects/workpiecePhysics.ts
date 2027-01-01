import {
  ActiveEvents, ColliderDesc, RigidBodyDesc, SoftBodyCellModel, SoftBodyDesc, SoftBodyMaterial,
  type Collider, type RigidBody, type SoftBody, type SpringCoefficients, type World,
} from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { volumeSurface } from './catalogueGeometry'
import type { WorkpieceDefinition, WorkpiecePose } from './workpieceDefinitions'

export type WorkpiecePhysics =
  | { readonly kind: 'rigid'; readonly body: RigidBody; readonly collider: Collider }
  | { readonly kind: 'deformable'; readonly body: SoftBody; readonly mesh: number }

function orientVertices(vertices: number[] | Float32Array, { x, y, z, w }: WorkpiecePose['orientation']) {
  if (x === 0 && y === 0 && z === 0 && w === 1) return
  const rotation = new Quaternion(x, y, z, w).normalize()
  const vertex = new Vector3()
  for (let i = 0; i < vertices.length; i += 3) {
    vertex.fromArray(vertices, i).applyQuaternion(rotation).toArray(vertices, i)
  }
}

function tetrahedralLattice(
  definition: Extract<WorkpieceDefinition, { representation: 'volumetric' }>,
  orientation: WorkpiecePose['orientation'],
) {
  const surface = volumeSurface(definition)
  let indexed: ReturnType<typeof mergeVertices> | undefined
  try {
    surface.deleteAttribute('normal')
    surface.deleteAttribute('uv')
    indexed = mergeVertices(surface)
    const index = indexed.getIndex()
    if (!index) throw new Error('The volumetric surface requires triangle indices')
    const vertices = Float32Array.from(indexed.attributes.position.array)
    orientVertices(vertices, orientation)
    return SoftBodyDesc.volumetric(vertices, Uint32Array.from(index.array), definition.geometry.latticeSpacing, true)
  } finally {
    indexed?.dispose()
    surface.dispose()
  }
}

function volumetricBody(
  definition: Extract<WorkpieceDefinition, { representation: 'volumetric' }>,
  pose: WorkpiecePose,
) {
  const descriptor = tetrahedralLattice(definition, pose.orientation)
  if (!descriptor) throw new Error('Rapier could not generate the tetrahedral lattice')

  const config = definition.material
  const material = SoftBodyMaterial.uniform(config.edgeFrequency, config.edgeDampingRatio)
  material.youngModulus = config.youngModulus
  material.poissonRatio = config.poissonRatio
  material.elasticDampingRatio = config.elasticDampingRatio
  if (config.plasticity) {
    material.plasticYield = config.plasticity.yield
    material.plasticCreep = config.plasticity.creep
    material.plasticMax = config.plasticity.limit
  }
  if (config.friction !== undefined) {
    descriptor.setSurfaceCollider(ColliderDesc.ball(config.particleRadius).setFriction(config.friction))
  }
  if (config.solverPasses) descriptor.additionalPgsIterations = config.solverPasses
  return descriptor.setSkinCollision(true)
    .setCellModel(SoftBodyCellModel.NeoHookean)
    .setCanSleep(true)
    .setMass(definition.mass)
    .setTranslation(pose.position)
    .setMaterial(material)
    .setParticleRadius(config.particleRadius)
    .setLinearDamping(config.linearDamping ?? descriptor.linearDamping)
}

function shellEdges(faces: number[], vertexCount: number) {
  const structural: number[] = []
  const bending: number[] = []
  const adjacent = new Map<number, number>()

  function addEdge(a: number, b: number, opposite: number) {
    const key = Math.min(a, b) * vertexCount + Math.max(a, b)
    const previous = adjacent.get(key)
    if (previous === undefined) {
      structural.push(a, b)
      adjacent.set(key, opposite)
    } else {
      // The vertices opposite a shared edge form a bending spring across the hinge.
      bending.push(previous, opposite)
    }
  }

  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i]
    const b = faces[i + 1]
    const c = faces[i + 2]
    addEdge(a, b, c)
    addEdge(b, c, a)
    addEdge(c, a, b)
  }
  return { structural, bending }
}

function shellBody(
  definition: Extract<WorkpieceDefinition, { representation: 'thin-shell' }>,
  pose: WorkpiecePose,
) {
  const { vertices, faces, braces = [] } = definition.geometry()
  const { structural, bending } = shellEdges(faces, vertices.length / 3)
  const config = definition.material
  // Positions in the edge list, which is what the engine expects.
  const neckEdges: number[] = []
  if (config.neckReinforcement) {
    const neckStart = config.neckReinforcement.start * definition.dimensions.height
    for (let i = 0; i < structural.length; i += 2) {
      const a = structural[i]
      const b = structural[i + 1]
      if (vertices[a * 3 + 1] >= neckStart && vertices[b * 3 + 1] >= neckStart) neckEdges.push(i / 2)
    }
  }
  orientVertices(vertices, pose.orientation)
  const material = SoftBodyMaterial.uniform(config.edgeFrequency, config.edgeDampingRatio)
  material.bendSoftness = { naturalFrequency: config.bendFrequency, dampingRatio: config.bendDampingRatio }
  if (config.plasticity) {
    material.edgePlasticYield = config.plasticity.yield
    material.edgePlasticCreep = config.plasticity.creep
    material.edgePlasticMax = config.plasticity.limit
  }
  const collider = ColliderDesc.ball(config.particleRadius).setFriction(config.friction)
    .setRestitution(config.restitution ?? 0)

  const descriptor = new SoftBodyDesc(vertices)
    .setSurface(faces)
    .setEdges([...structural, ...braces])
    .setBendEdges(bending)
    .setOriented(definition.oriented ?? false)
    .setMass(definition.mass)
    .setMaterial(material)
    .setParticleRadius(config.particleRadius)
    .setSurfaceCollider(collider)
    .setLinearDamping(config.linearDamping)
    .setCanSleep(true)
    .setTranslation(pose.position)
    .setSelfContacts(definition.selfContacts)
  if (config.neckReinforcement) {
    const softness = { naturalFrequency: config.neckReinforcement.frequency, dampingRatio: config.edgeDampingRatio }
    descriptor.setEdgeSoftness(neckEdges, neckEdges.map(() => softness))
  }
  return descriptor
}

function wireBody(definition: Extract<WorkpieceDefinition, { representation: 'wire' }>, pose: WorkpiecePose) {
  const vertices = definition.geometry()
  const count = vertices.length / 3
  const config = definition.material
  const edges: number[] = []
  const softness: SpringCoefficients[] = []
  for (const { reaches, frequency, dampingRatio } of config.ties) {
    for (const reach of reaches) {
      for (let i = 0; i + reach < count; i++) {
        edges.push(i, i + reach)
        softness.push({ naturalFrequency: frequency, dampingRatio })
      }
    }
  }
  orientVertices(vertices, pose.orientation)
  return new SoftBodyDesc(vertices)
    .setEdges(edges)
    .setEdgeSoftness(softness.map((_, i) => i), softness)
    .setWire(Array.from({ length: count - 1 }, (_, i) => [i, i + 1]).flat())
    .setSelfContacts(true)
    .setMass(definition.mass)
    .setParticleRadius(config.particleRadius)
    .setSurfaceCollider(ColliderDesc.ball(config.particleRadius).setFriction(config.friction))
    .setLinearDamping(config.linearDamping)
    .setAdditionalPgsIterations(config.solverPasses)
    .setCanSleep(true)
    .setTranslation(pose.position)
}

function surfaceMeshIndex(body: SoftBody) {
  for (let i = 0; i < body.numMeshes(); i++) {
    if (body.isMeshSkinned(i)) return i
  }
  return 0
}

export function rigidCollider(
  world: World, definition: Extract<WorkpieceDefinition, { representation: 'rigid' }>, body: RigidBody,
  shape = definition.collider(definition.dimensions),
) {
  const { friction, restitution = 0, hollow } = definition.material
  const collider = world.createCollider(new ColliderDesc(shape).setMass(definition.mass)
    .setFriction(friction).setRestitution(restitution), body)
  if (definition.material.fracture?.floorImpactSpeed) collider.setActiveEvents(ActiveEvents.CONTACT_FORCE_EVENTS)
  if (hollow) {
    body.recomputeMassPropertiesFromColliders()
    const { x, y, z } = body.localCom()
    const turning = new Vector3().copy(body.principalInertia()).multiplyScalar(hollow.turning)
    const lower = { x, y: y - hollow.drop * definition.dimensions.height, z }
    collider.setMassProperties(definition.mass, lower, turning, body.principalInertiaLocalFrame())
  }
  return collider
}

export function createWorkpiecePhysics(world: World, definition: WorkpieceDefinition, pose: WorkpiecePose): WorkpiecePhysics {
  if (definition.representation === 'rigid') {
    const { x, y, z } = pose.position
    const body = world.createRigidBody(RigidBodyDesc.dynamic()
      .setTranslation(x, y, z).setRotation(pose.orientation))
    try {
      const collider = rigidCollider(world, definition, body)
      if (definition.material.fracture?.largePieceDamping) {
        body.setAngularDamping(definition.material.fracture.largePieceDamping)
        body.setAdditionalSolverIterations(4)
      }
      const { damping } = definition.material
      if (damping) {
        body.setAdditionalSolverIterations(damping.solverPasses)
        body.setAngularDamping(damping.angular)
        body.setLinearDamping(damping.linear)
      }
      return { kind: 'rigid', body, collider }
    } catch (error) {
      world.removeRigidBody(body)
      throw error
    }
  }

  const descriptor = definition.representation === 'volumetric' ? volumetricBody(definition, pose)
    : definition.representation === 'wire' ? wireBody(definition, pose)
    : shellBody(definition, pose)
  const body = world.createSoftBody(descriptor)
  try {
    return { kind: 'deformable', body, mesh: surfaceMeshIndex(body) }
  } catch (error) {
    world.removeSoftBody(body)
    throw error
  }
}
