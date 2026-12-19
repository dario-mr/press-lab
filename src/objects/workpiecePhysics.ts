import {
  Ball, ColliderDesc, Compound, ConvexPolyhedron, Cylinder, Cuboid, RigidBodyDesc, SoftBodyCellModel, SoftBodyDesc, SoftBodyMaterial,
  type Collider, type RigidBody, type SoftBody, type World,
} from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { volumeSurface } from './catalogueGeometry'
import { handlePieces } from './curvedFracture'
import { crateBoards, laptopPanels, profiles } from './catalogueSolids'
import { brickSections, concreteCores } from './brickCores'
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
  const { vertices, faces } = definition.geometry()
  const { structural, bending } = shellEdges(faces, vertices.length / 3)
  const config = definition.material
  const neckEdges: number[] = []
  if (config.neckReinforcement) {
    const neckStart = config.neckReinforcement.start * definition.dimensions.height
    for (let i = 0; i < structural.length; i += 2) {
      const a = structural[i]
      const b = structural[i + 1]
      if (vertices[a * 3 + 1] >= neckStart && vertices[b * 3 + 1] >= neckStart) neckEdges.push(a, b)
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
    .setEdges(structural)
    .setBendEdges(bending)
    .setOriented(false)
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
    descriptor.setEdgeSoftness(neckEdges, Array.from({ length: neckEdges.length / 2 }, () => softness))
  }
  return descriptor
}

function surfaceMeshIndex(body: SoftBody) {
  for (let i = 0; i < body.numMeshes(); i++) {
    if (body.isMeshSkinned(i)) return i
  }
  return 0
}

export function rigidShape(definition: Extract<WorkpieceDefinition, { representation: 'rigid' }>) {
  const { width, height, depth } = definition.dimensions
  if (definition.geometry === 'sphere') return new Ball(width / 2)
  if (definition.geometry === 'laptop') {
    const panels = laptopPanels(definition.dimensions)
    return new Compound(panels.map(p => new Cuboid(p.width / 2, p.height / 2, p.depth / 2)),
      panels.map(p => p.center), panels.map(p => p.rotation))
  }
  if (definition.geometry === 'mug') {
    // A floor and a ring of wall segments leave the cup open for a narrow tool.
    const [, , [floor, , inner]] = profiles.mug
    const offset = (depth - width) / 2
    const walls = Array.from({ length: 16 }, (_, i) => new ConvexPolyhedron(Float32Array.from(
      [i, i + 1].flatMap(edge => [inner, 1].flatMap(r => [floor, 0.5].flatMap(y => [
        offset + Math.cos(edge * Math.PI / 8) * r * depth / 2, y * height, Math.sin(edge * Math.PI / 8) * r * depth / 2,
      ]))))))
    const handle = handlePieces(definition.dimensions)
    const solids = [...walls, ...handle.map(piece => new ConvexPolyhedron(Float32Array.from(piece.vertices)))]
    const centers = [
      { x: offset, y: (floor - 0.5) / 2 * height, z: 0 },
      ...walls.map(() => ({ x: 0, y: 0, z: 0 })),
      ...handle.map(piece => piece.center),
    ]
    return new Compound([new Cylinder((floor + 0.5) / 2 * height, depth / 2), ...solids],
      centers, centers.map(() => ({ x: 0, y: 0, z: 0, w: 1 })))
  }
  if (definition.geometry === 'egg' || definition.geometry === 'bulb' || definition.geometry === 'apple') {
    const vertices: number[] = []
    for (const [y, r] of profiles[definition.geometry]) {
      for (let i = 0; i < 24; i++) {
        const angle = i * Math.PI / 12
        vertices.push(Math.cos(angle) * r * width / 2, y * height, Math.sin(angle) * r * depth / 2)
      }
    }
    return new ConvexPolyhedron(Float32Array.from(vertices))
  }
  if (definition.geometry === 'glass') {
    // Two coaxial sections keep the narrow neck clear when stacking.
    const shoulder: number[] = []
    for (let i = 0; i < 24; i++) {
      const t = i * Math.PI / 12
      for (const [y, radius] of [[0.09, 0.5], [0.27, 0.21]]) {
        shoulder.push(Math.cos(t) * radius * width, y * height, Math.sin(t) * radius * width)
      }
    }
    const identity = { x: 0, y: 0, z: 0, w: 1 }
    return new Compound([
      new Cylinder(height * 0.295, width / 2), new ConvexPolyhedron(new Float32Array(shoulder)),
      new Cylinder(height * 0.115, width * 0.22),
    ], [-0.205, 0, 0.385].map(y => ({ x: 0, y: y * height, z: 0 })), [identity, identity, identity])
  }
  if (definition.geometry === 'cored-brick' || definition.geometry === 'crate') {
    const sections = definition.geometry === 'crate' ? crateBoards(definition.dimensions)
      : brickSections(definition.dimensions, definition.id === 'concrete' ? concreteCores : undefined)
    return new Compound(
      sections.map(({ width, height, depth }) => new Cuboid(width / 2, height / 2, depth / 2)),
      sections.map(({ center }) => center),
      sections.map(() => ({ x: 0, y: 0, z: 0, w: 1 })),
    )
  }
  return new Cuboid(width / 2, height / 2, depth / 2)
}

export function createWorkpiecePhysics(world: World, definition: WorkpieceDefinition, pose: WorkpiecePose): WorkpiecePhysics {
  if (definition.representation === 'rigid') {
    const { x, y, z } = pose.position
    const body = world.createRigidBody(RigidBodyDesc.dynamic()
      .setTranslation(x, y, z).setRotation(pose.orientation))
    try {
      const collider = world.createCollider(new ColliderDesc(rigidShape(definition))
        .setMass(definition.mass)
        .setFriction(definition.material.friction).setRestitution(definition.material.restitution ?? 0), body)
      return { kind: 'rigid', body, collider }
    } catch (error) {
      world.removeRigidBody(body)
      throw error
    }
  }

  const descriptor = definition.representation === 'volumetric'
    ? volumetricBody(definition, pose)
    : shellBody(definition, pose)
  const body = world.createSoftBody(descriptor)
  try {
    return { kind: 'deformable', body, mesh: surfaceMeshIndex(body) }
  } catch (error) {
    world.removeSoftBody(body)
    throw error
  }
}
