export type MaterialBehaviour = 'rigid' | 'elastic' | 'plastic' | 'brittle' | 'mechanical'

export interface VolumetricMaterial {
  readonly edgeFrequency: number
  readonly edgeDampingRatio: number
  readonly youngModulus: number
  readonly poissonRatio: number
  readonly elasticDampingRatio: number
  readonly particleRadius: number
  readonly linearDamping?: number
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
  readonly buckling?: {
    readonly strain: number
    readonly edgeFrequency: number
    readonly bendFrequency: number
    readonly yield: number
  }
  readonly particleRadius: number
  readonly friction: number
  readonly restitution?: number
  readonly linearDamping: number
  readonly neckReinforcement?: { readonly start: number; readonly frequency: number }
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
  edgeFrequency: 430,
  edgeDampingRatio: 2.5,
  bendFrequency: 200,
  bendDampingRatio: 2.7,
  plasticity: Object.freeze({ yield: 0.13, creep: 24, limit: 0.55 }),
  // The formed shell is stiff until enough plastic strain creates a buckle.
  // Retain bending resistance after yield so adjacent folds stay separated.
  buckling: Object.freeze({ strain: 0.12, edgeFrequency: 115, bendFrequency: 55, yield: 0.025 }),
  particleRadius: 0.012,
  friction: 0.63,
  linearDamping: 3,
} satisfies ShellMaterial)

export const rigidTestMaterial = Object.freeze({ friction: 0.7 } satisfies RigidMaterial)

export const firedClay = Object.freeze({
  friction: 0.35,
  restitution: 0.02,
  fracture: Object.freeze({ forceThreshold: 1050, sustainedSeconds: 0.22, fragmentFriction: 0.13 }),
} satisfies RigidMaterial)

export const foam = Object.freeze({
  edgeFrequency: 20,
  edgeDampingRatio: 1.6,
  youngModulus: 6200,
  poissonRatio: 0.12,
  elasticDampingRatio: 2,
  particleRadius: 0.012,
  linearDamping: 2.4,
} satisfies VolumetricMaterial)

export const springSteel = Object.freeze({
  // The coil's rate, not steel's: the cylinder stands in for the whole spring and must not bulge.
  edgeFrequency: 20,
  edgeDampingRatio: 1,
  youngModulus: 4000,
  poissonRatio: 0.25,
  elasticDampingRatio: 0.6,
  particleRadius: 0.007,
  linearDamping: 0.65,
} satisfies VolumetricMaterial)

export const bottlePlastic = Object.freeze({
  // Stiff, well-damped walls keep the bottle from sagging and swaying under its own weight.
  edgeFrequency: 250,
  edgeDampingRatio: 2.5,
  bendFrequency: 100,
  bendDampingRatio: 2.5,
  neckReinforcement: Object.freeze({ start: 0.87, frequency: 400 }),
  plasticity: Object.freeze({ yield: 0.09, creep: 5, limit: 0.24 }),
  particleRadius: 0.008,
  friction: 0.8,
  linearDamping: 1.5,
} satisfies ShellMaterial)

export const glazedCeramic = Object.freeze({
  friction: 0.48,
  restitution: 0.025,
  fracture: Object.freeze({ forceThreshold: 670, sustainedSeconds: 0.125, fragmentFriction: 0.3 }),
} satisfies RigidMaterial)
