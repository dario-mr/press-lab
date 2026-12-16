export type MaterialBehaviour = 'rigid' | 'elastic' | 'plastic' | 'brittle' | 'mechanical'

export interface VolumetricMaterial {
  readonly edgeFrequency: number
  readonly edgeDampingRatio: number
  readonly youngModulus: number
  readonly poissonRatio: number
  readonly elasticDampingRatio: number
  readonly particleRadius: number
}

export interface ShellMaterial {
  readonly edgeFrequency: number
  readonly edgeDampingRatio: number
  readonly bendFrequency: number
  readonly bendDampingRatio: number
  readonly plasticity?: {
    readonly yield: number
    readonly creep: number
    readonly limit: number
  }
  readonly particleRadius: number
  readonly friction: number
  readonly restitution?: number
  readonly linearDamping: number
}

export interface RigidMaterial {
  readonly friction: number
  readonly restitution?: number
  readonly fracture?: {
    readonly forceThreshold: number
    readonly sustainedSeconds: number
    readonly fragmentFriction: number
  }
}

export const rubber = Object.freeze({
  edgeFrequency: 22,
  edgeDampingRatio: 1,
  youngModulus: 24_000,
  poissonRatio: 0.43,
  elasticDampingRatio: 1,
  particleRadius: 0.012,
} satisfies VolumetricMaterial)

export const aluminium = Object.freeze({
  edgeFrequency: 100,
  edgeDampingRatio: 1,
  bendFrequency: 35,
  bendDampingRatio: 1,
  plasticity: Object.freeze({ yield: 0.025, creep: 24, limit: 0.55 }),
  particleRadius: 0.018,
  friction: 0.63,
  linearDamping: 0.45,
} satisfies ShellMaterial)

export const rigidTestMaterial = Object.freeze({ friction: 0.7 } satisfies RigidMaterial)

export const firedClay = Object.freeze({
  friction: 0.35,
  restitution: 0.02,
  fracture: Object.freeze({ forceThreshold: 1250, sustainedSeconds: 0.15, fragmentFriction: 0.16 }),
} satisfies RigidMaterial)
