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
    readonly releaseRate?: number
    readonly secondaryForce?: number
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
  bendDampingRatio: 2.9,
  plasticity: Object.freeze({ yield: 0.24, creep: 24, limit: 0.55 }),
  // The formed shell is stiff until enough plastic strain creates a buckle.
  // Retain bending resistance after yield so adjacent folds stay separated.
  buckling: Object.freeze({ strain: 0.12, edgeFrequency: 115, bendFrequency: 75, yield: 0.025 }),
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
  fracture: Object.freeze({ forceThreshold: 670, sustainedSeconds: 0.125, fragmentFriction: 0.04, releaseRate: 6.5, secondaryForce: 55 }),
} satisfies RigidMaterial)

export const cardboard = Object.freeze({
  edgeFrequency: 415, edgeDampingRatio: 2.5, bendFrequency: 165, bendDampingRatio: 2.5,
  buckling: { strain: 0.06, edgeFrequency: 160, bendFrequency: 48, yield: 0.04 },
  plasticity: { yield: 0.11, creep: 18, limit: 0.72 },
  particleRadius: 0.012, friction: 0.72, linearDamping: 4,
} satisfies ShellMaterial)

export const glass = Object.freeze({
  friction: 0.44, restitution: 0.04,
  fracture: { forceThreshold: 510, sustainedSeconds: 0.09, fragmentFriction: 0.26, releaseRate: 1.25, secondaryForce: 34 },
} satisfies RigidMaterial)

export const pine = Object.freeze({
  friction: 0.64,
  fracture: { forceThreshold: 920, sustainedSeconds: 0.18, fragmentFriction: 0.43, releaseRate: 0.85 },
} satisfies RigidMaterial)

export const rind = Object.freeze({
  friction: 0.58,
  fracture: { forceThreshold: 360, sustainedSeconds: 0.13, fragmentFriction: 0.42, releaseRate: 1.3, secondaryForce: 23 },
} satisfies RigidMaterial)

export const electronics = Object.freeze({
  friction: 0.48,
  fracture: { forceThreshold: 350, sustainedSeconds: 0.055, fragmentFriction: 0.45, releaseRate: 0.55, secondaryForce: 80 },
} satisfies RigidMaterial)

export const eggshell = Object.freeze({
  friction: 0.54, restitution: 0.03,
  fracture: { forceThreshold: 135, sustainedSeconds: 0.045, fragmentFriction: 0.28, releaseRate: 1.6 },
} satisfies RigidMaterial)

export const concrete = Object.freeze({
  friction: 0.83, restitution: 0.02,
  fracture: { forceThreshold: 1600, sustainedSeconds: 0.22, fragmentFriction: 0.53, releaseRate: 1.2, secondaryForce: 155 },
} satisfies RigidMaterial)

export const stoneware = Object.freeze({
  friction: 0.58, restitution: 0.03,
  fracture: { forceThreshold: 615, sustainedSeconds: 0.11, fragmentFriction: 0.35, releaseRate: 1.5 },
} satisfies RigidMaterial)
