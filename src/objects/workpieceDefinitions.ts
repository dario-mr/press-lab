import type { Rotation, Vector } from '@dimforge/rapier3d-compat'
import { createBrickFracture, type FragmentGeometry } from './brickFracture'
import { canHeight, canSurface, canWallEnd, canWallStart } from './canSurface.mjs'
import {
  aluminium, firedClay, rigidTestMaterial, rubber,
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
  readonly coating?: {
    readonly baseColor: string
    readonly color: string
    readonly indexStart: number
    readonly indexEnd: number
  }
}

interface DefinitionMetadata {
  readonly id: string
  readonly size?: { readonly definition: WorkpieceDefinition; readonly factor: number }
  readonly name: string
  readonly catalogueName?: string
  readonly description: string
  readonly category: 'elastomers' | 'metals' | 'masonry' | 'diagnostics'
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
    readonly geometry: { readonly radius: number; readonly detail: number; readonly latticeSpacing: number }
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
    readonly geometry: 'cuboid'
    readonly material: RigidMaterial
    readonly fracturePattern?: readonly FragmentGeometry[]
  }
)

const orientation = Object.freeze({ x: 0, y: 0, z: 0, w: 1 })

function upright(y: number): WorkpiecePose {
  return Object.freeze({ position: Object.freeze({ x: 0, y, z: 0 }), orientation })
}

const ballDiameter = 0.9
const blockSize = Object.freeze({ width: 0.78, height: 0.72, depth: 0.78 })
const brickSize = Object.freeze({ width: 1.08, height: 0.48, depth: 0.63 })
const brickSeed = 78661

export const workpieceDefinitions = Object.freeze({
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
      color: '#ffffff', metalness: 0.32, roughness: 0.37, doubleSided: true,
      coating: Object.freeze({
        baseColor: '#b1bbc0', color: '#38aeb4', indexStart: canWallStart, indexEnd: canWallEnd,
      }),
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
    catalogueName: 'Rubber ball',
    description: 'A solid rubber sphere that recovers its shape after compression.',
    category: 'elastomers',
    dimensions: Object.freeze({ width: ballDiameter, height: ballDiameter, depth: ballDiameter }),
    mass: 2.5,
    behaviours: Object.freeze(['elastic'] as const),
    defaultPose: upright(0.49),
    appearance: Object.freeze({ color: '#bb4237', metalness: 0.025, roughness: 0.48 }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run ball test' }) }),
    representation: 'volumetric',
    geometry: Object.freeze({ radius: ballDiameter / 2, detail: 4, latticeSpacing: 0.30 }),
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
    appearance: Object.freeze({ color: '#a54e38', fractureColor: '#dc8d68', metalness: 0, roughness: 0.91 }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run brick test' }), minGap: 0.025 }),
    representation: 'rigid',
    geometry: 'cuboid',
    material: firedClay,
    fracturePattern: createBrickFracture(brickSize, brickSeed, 32),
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
} as const satisfies Record<string, WorkpieceDefinition>)

export type WorkpieceId = keyof typeof workpieceDefinitions
export const defaultWorkpiece = workpieceDefinitions.ball
export const workpieceCatalogue: readonly (WorkpieceDefinition & { id: WorkpieceId })[] = Object.freeze(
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
        radius: base.geometry.radius * factor,
        latticeSpacing: base.geometry.latticeSpacing * factor,
      },
    }
  }

  return {
    ...base, ...metadata, material: { ...base.material, particleRadius },
    geometry: () => {
      const { vertices, faces } = base.geometry()
      return { vertices: vertices.map((coordinate) => coordinate * factor), faces }
    },
  }
}
