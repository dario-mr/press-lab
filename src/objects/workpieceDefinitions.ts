import type { Rotation, Vector } from '@dimforge/rapier3d-compat'
import { canHeight, canSurface } from './canSurface.mjs'
import { bottleDiameter, bottleHeight, bottleSurface, springDiameter, springHeight } from './catalogueGeometry'
import { createCoredBrickFracture } from './brickCores'
import { createCuboidFracture, type FragmentGeometry } from './cuboidFracture'
import {
  aluminium, bottlePlastic, firedClay, foam, glazedCeramic, rigidTestMaterial, rubber, springSteel,
  type MaterialBehaviour, type RigidMaterial, type ShellMaterial, type VolumetricMaterial,
} from './materials'

export interface WorkpiecePose {
  readonly position: Readonly<Vector>
  readonly orientation: Readonly<Rotation>
}

export interface WorkpieceAppearance {
  readonly color: string
  readonly metalness: number
  readonly roughness: number
  readonly doubleSided?: boolean
  readonly fractureColor?: string
}

interface DefinitionMetadata {
  readonly id: WorkpieceId
  readonly size?: { readonly definition: WorkpieceDefinition; readonly factor: number }
  readonly name: string
  readonly catalogueName?: string
  readonly description: string
  readonly category: 'elastomers' | 'metals' | 'masonry' | 'plastics' | 'diagnostics'
  readonly dimensions: { readonly width: number; readonly height: number; readonly depth: number }
  readonly mass: number
  readonly behaviours: readonly MaterialBehaviour[]
  readonly defaultPose: WorkpiecePose
  readonly appearance?: WorkpieceAppearance
  readonly press?: {
    readonly cycle?: { readonly label: string }
    readonly minGap?: number
    readonly measureContactLoad?: boolean
  }
}

export type WorkpieceDefinition = DefinitionMetadata & (
  | {
    readonly representation: 'volumetric'
    readonly geometry: { readonly latticeSpacing: number } & (
      | { readonly shape: 'sphere'; readonly radius: number; readonly detail: number }
      | { readonly shape: 'rounded-box' }
      | { readonly shape: 'spring-cage' }
    )
    readonly material: VolumetricMaterial
  }
  | {
    readonly representation: 'thin-shell'
    readonly geometry: () => { vertices: number[]; faces: number[] }
    readonly material: ShellMaterial
    readonly selfContacts: boolean
    readonly crossingRecovery?: boolean
  }
  | {
    readonly representation: 'rigid'
    readonly geometry: 'cuboid' | 'cored-brick'
    readonly material: RigidMaterial
    readonly fracturePattern?: readonly FragmentGeometry[]
    readonly makePattern?: (size: DefinitionMetadata['dimensions'], variant: number) => readonly FragmentGeometry[]
  }
)

const orientation = Object.freeze({ x: 0, y: 0, z: 0, w: 1 })

function upright(y: number): WorkpiecePose {
  return Object.freeze({ position: Object.freeze({ x: 0, y, z: 0 }), orientation })
}

const ballDiameter = 0.9
const blockSize = Object.freeze({ width: 0.78, height: 0.72, depth: 0.78 })
const brickSize = Object.freeze({ width: 1.08, height: 0.48, depth: 0.63 })
const spongeSize = Object.freeze({ width: 0.91, height: 0.2275, depth: 0.6083 })
const tileSize = Object.freeze({ width: 0.96, height: 0.14, depth: 0.91 })

const brickPattern = (size: DefinitionMetadata['dimensions'], variant = 0) =>
  createCoredBrickFracture(size, 100822 + variant * 7919)
const tilePattern = (size: DefinitionMetadata['dimensions'], variant = 0) =>
  createCuboidFracture(size, 62483 + variant * 7919, 24)

const definitions = Object.freeze({
  can: Object.freeze({
    id: 'can',
    name: 'Aluminium can',
    catalogueName: 'Can',
    description: 'A thin aluminium shell that buckles and retains its folds.',
    category: 'metals',
    dimensions: Object.freeze({ width: 0.712, height: canHeight, depth: 0.712 }),
    mass: 1.6,
    behaviours: Object.freeze(['elastic', 'plastic'] as const),
    defaultPose: upright(aluminium.particleRadius + 0.008),
    appearance: Object.freeze({
      color: '#d20724', metalness: 0.12, roughness: 0.34, doubleSided: true,
    }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run can test' }), minGap: 0.36 }),
    representation: 'thin-shell',
    geometry: canSurface,
    material: aluminium,
    selfContacts: true,
    crossingRecovery: true,
  }),
  ball: Object.freeze({
    id: 'ball',
    name: 'Rubber sphere',
    catalogueName: 'Ball',
    description: 'A solid rubber sphere that recovers its shape after compression.',
    category: 'elastomers',
    dimensions: Object.freeze({ width: ballDiameter, height: ballDiameter, depth: ballDiameter }),
    mass: 2.5,
    behaviours: Object.freeze(['elastic'] as const),
    defaultPose: upright(0.49),
    appearance: Object.freeze({ color: '#bb4237', metalness: 0.025, roughness: 0.48 }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run ball test' }) }),
    representation: 'volumetric',
    // A 162-vertex contact skin lets stacks settle to sleep without coarsening the lattice.
    geometry: Object.freeze({ shape: 'sphere', radius: ballDiameter / 2, detail: 3, latticeSpacing: 0.30 }),
    material: rubber,
  }),
  brick: Object.freeze({
    id: 'brick',
    name: 'Clay brick',
    catalogueName: 'Brick',
    description: 'A fired clay brick that cracks into rigid fragments under sustained pressure.',
    category: 'masonry',
    dimensions: brickSize,
    mass: 5.2,
    behaviours: Object.freeze(['rigid', 'brittle'] as const),
    defaultPose: upright(brickSize.height / 2),
    appearance: Object.freeze({ color: '#954d43', fractureColor: '#bc7865', metalness: 0, roughness: 0.91 }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run brick test' }), minGap: 0.025 }),
    representation: 'rigid',
    geometry: 'cored-brick',
    material: firedClay,
    makePattern: brickPattern,
    fracturePattern: brickPattern(brickSize),
  }),
  sponge: Object.freeze({
    id: 'sponge',
    name: 'Sponge',
    description: 'Soft foam that compresses easily and slowly regains its shape.',
    category: 'elastomers',
    dimensions: spongeSize,
    mass: 0.27,
    behaviours: Object.freeze(['elastic'] as const),
    defaultPose: upright(spongeSize.height / 2 + foam.particleRadius + 0.008),
    appearance: Object.freeze({ color: '#e5ad35', metalness: 0, roughness: 0.94 }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run sponge test' }), minGap: 0.105 }),
    representation: 'volumetric',
    geometry: Object.freeze({ shape: 'rounded-box', latticeSpacing: 0.115 }),
    material: foam,
  }),
  spring: Object.freeze({
    id: 'spring',
    name: 'Spring',
    description: 'A steel coil that stores energy under load and rebounds on release.',
    category: 'metals',
    dimensions: Object.freeze({ width: springDiameter, height: springHeight, depth: springDiameter }),
    mass: 1.85,
    behaviours: Object.freeze(['mechanical', 'elastic'] as const),
    defaultPose: upright(springHeight / 2 + springSteel.particleRadius + 0.008),
    appearance: Object.freeze({ color: '#aeb9ca', metalness: 0.56, roughness: 0.28 }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run spring test' }), minGap: 0.53 }),
    representation: 'volumetric',
    geometry: Object.freeze({ shape: 'spring-cage', latticeSpacing: 0.24 }),
    material: springSteel,
  }),
  bottle: Object.freeze({
    id: 'bottle',
    name: 'Bottle',
    description: 'An empty bottle that buckles and retains some creases.',
    category: 'plastics',
    dimensions: Object.freeze({ width: bottleDiameter, height: bottleHeight, depth: bottleDiameter }),
    mass: 0.61,
    behaviours: Object.freeze(['elastic', 'plastic'] as const),
    defaultPose: upright(bottlePlastic.particleRadius + 0.008),
    appearance: Object.freeze({ color: '#528cce', metalness: 0.04, roughness: 0.29, doubleSided: true }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run bottle test' }), minGap: 0.44 }),
    representation: 'thin-shell',
    geometry: bottleSurface,
    material: bottlePlastic,
    selfContacts: true,
    crossingRecovery: true,
  }),
  tile: Object.freeze({
    id: 'tile',
    name: 'Ceramic tile',
    catalogueName: 'Tile',
    description: 'A thin glazed tile that snaps into sharp shards under load.',
    category: 'masonry',
    dimensions: tileSize,
    mass: 2.45,
    behaviours: Object.freeze(['rigid', 'brittle'] as const),
    defaultPose: upright(tileSize.height / 2),
    appearance: Object.freeze({ color: '#69a49d', fractureColor: '#e0cfac', metalness: 0.03, roughness: 0.29 }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run tile test' }), minGap: 0.025 }),
    representation: 'rigid',
    geometry: 'cuboid',
    material: glazedCeramic,
    makePattern: tilePattern,
    fracturePattern: tilePattern(tileSize),
  }),
  block: Object.freeze({
    id: 'block',
    name: 'Rigid test block',
    description: 'A rigid workpiece for checking press force and travel limits.',
    category: 'diagnostics',
    dimensions: blockSize,
    mass: 40,
    behaviours: Object.freeze(['rigid'] as const),
    defaultPose: upright(blockSize.height / 2),
    press: Object.freeze({ measureContactLoad: true }),
    representation: 'rigid',
    geometry: 'cuboid',
    material: rigidTestMaterial,
  }),
} as const)

export type WorkpieceId = keyof typeof definitions
export const workpieceDefinitions = definitions satisfies {
  [Id in WorkpieceId]: WorkpieceDefinition & { id: Id }
}
export const defaultWorkpiece = workpieceDefinitions.ball
export const workpieceCatalogue: readonly WorkpieceDefinition[] = Object.freeze(
  Object.values(workpieceDefinitions).filter((definition) => definition.category !== 'diagnostics'),
)

export function findWorkpiece(id: WorkpieceId | 'empty'): WorkpieceDefinition | undefined {
  return id === 'empty' ? undefined : workpieceDefinitions[id]
}

export const workpieceScaleLimits = { min: 0.5, max: 2 }

export function scaledWorkpiece(definition: WorkpieceDefinition, factor: number): WorkpieceDefinition {
  const base = definition.size?.definition ?? definition
  if (factor === 1) return base

  const { width, height, depth } = base.dimensions
  const { position, orientation } = base.defaultPose
  const volumeScale = factor ** 3
  const metadata = {
    size: { definition: base, factor },
    dimensions: { width: width * factor, height: height * factor, depth: depth * factor },
    mass: base.mass * volumeScale,
    defaultPose: {
      position: { x: position.x * factor, y: position.y * factor, z: position.z * factor },
      orientation,
    },
    press: base.press?.minGap === undefined ? base.press : { ...base.press, minGap: base.press.minGap * factor },
  }

  if (base.representation === 'rigid') {
    const fracture = base.material.fracture
    return {
      ...base, ...metadata,
      material: fracture ? { ...base.material, fracture: { ...fracture, forceThreshold: fracture.forceThreshold * factor ** 2 } } : base.material,
      fracturePattern: base.fracturePattern?.map(({ center, volume, vertices, ...fragment }) => ({
        ...fragment,
        center: { x: center.x * factor, y: center.y * factor, z: center.z * factor },
        volume: volume * volumeScale,
        vertices: vertices.map((coordinate) => coordinate * factor),
      })),
    }
  }

  const particleRadius = base.material.particleRadius * factor
  if (base.representation === 'volumetric') {
    return {
      ...base, ...metadata, material: { ...base.material, particleRadius },
      geometry: {
        ...base.geometry,
        ...(base.geometry.shape === 'sphere' ? { radius: base.geometry.radius * factor } : {}),
        latticeSpacing: base.geometry.latticeSpacing * factor,
      },
    }
  }

  return {
    ...base, ...metadata, material: { ...base.material, particleRadius },
    geometry: () => {
      const surface = base.geometry()
      return { ...surface, vertices: surface.vertices.map((coordinate) => coordinate * factor) }
    },
  }
}
