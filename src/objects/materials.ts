import { springWire } from './catalogueGeometry'

export type MaterialBehaviour = 'rigid' | 'elastic' | 'plastic' | 'brittle' | 'mechanical'

interface Plasticity {
  readonly yield: number
  readonly creep: number
  readonly limit: number
}

export interface VolumetricMaterial {
  readonly friction?: number
  readonly plasticity?: Plasticity
  readonly edgeFrequency: number
  readonly edgeDampingRatio: number
  readonly youngModulus: number
  readonly poissonRatio: number
  readonly elasticDampingRatio: number
  readonly particleRadius: number
  readonly linearDamping?: number
  /** Extra solver passes, so a deep squash holds still instead of shaking. */
  readonly solverPasses?: number
}

/** Frequencies are for an object at full size. A smaller one rings higher, see `scaledWorkpiece`. */
export interface ShellMaterial {
  readonly edgeFrequency: number
  readonly edgeDampingRatio: number
  readonly bendFrequency: number
  readonly bendDampingRatio: number
  readonly plasticity?: Plasticity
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

export interface WireMaterial {
  /** Springs between points that are `reaches` steps apart along the wire. */
  readonly ties: readonly { readonly reaches: readonly number[]; readonly frequency: number; readonly dampingRatio: number }[]
  /** Half the wire's thickness. */
  readonly particleRadius: number
  readonly friction: number
  readonly linearDamping: number
  readonly solverPasses: number
}

export interface RigidMaterial {
  readonly friction: number
  readonly restitution?: number
  /** Calms whole bodies that would otherwise rattle against each other. */
  readonly damping?: { readonly linear: number; readonly angular: number; readonly solverPasses: number }
  /**
   * For hollow bodies on a heavy base: how far their weight sits below that of a solid one, as a share of the
   * height, and how many times harder they are to turn. As a solid, a tall one tips and skids when it lands.
   */
  readonly hollow?: { readonly drop: number; readonly turning: number }
  /** For bodies too light for the ram, which would sink into each other instead of breaking. Applies to the whole scene while one is being pressed. */
  readonly stiffContacts?: boolean
  /** Closely packed small fragments need a shorter prediction distance in piles. */
  readonly denseFragments?: boolean
  readonly fracture?: {
    readonly forceThreshold: number
    readonly sustainedSeconds: number
    /** Vertical floor impulse per unit mass (m/s) that breaks the object in a single hit. */
    readonly floorImpactSpeed?: number
    readonly compressionBeforeSplit?: number
    readonly fragmentFriction: number
    /** Collision size of a loose piece. Defaults to `fragmentHullScale`. */
    readonly pieceScale?: number
    readonly releaseRate?: number
    /** Off-centre fraction of the release impulse for brittle shells. */
    readonly tumble?: number
    readonly upwardReleaseScale?: number
    readonly largePieceDamping?: number
    /** Hull corners closer than this share of a piece's size become one. */
    readonly weldShare?: number
    /** Slows pieces that have been squashed flat, so a crumb does not shoot out from under a tool. */
    readonly crumbDamping?: number
    readonly secondaryForce?: number
    /** How long a loose piece must carry its breaking load before it splits again. Defaults to one tick. */
    readonly secondarySeconds?: number
    /** Loose pieces smaller than this hold out longer, by the square root of how much smaller they are. In cubic metres. */
    readonly toughBelow?: number
    readonly secondaryReleaseRate?: number
  }
}

function volumetric(material: VolumetricMaterial) {
  const behaviours: MaterialBehaviour[] = material.plasticity ? ['plastic'] : ['elastic']
  return Object.freeze({ representation: 'volumetric', behaviours: Object.freeze(behaviours), material: Object.freeze(material) } as const)
}

function shell(material: ShellMaterial) {
  const behaviours: MaterialBehaviour[] = material.plasticity ? ['elastic', 'plastic'] : ['elastic']
  return Object.freeze({ representation: 'thin-shell', behaviours: Object.freeze(behaviours), material: Object.freeze(material) } as const)
}

function wire(material: WireMaterial) {
  const behaviours: MaterialBehaviour[] = ['mechanical', 'elastic']
  return Object.freeze({ representation: 'wire', behaviours: Object.freeze(behaviours), material: Object.freeze(material) } as const)
}

function rigid<T extends RigidMaterial>(material: T) {
  const behaviours: MaterialBehaviour[] = material.fracture ? ['rigid', 'brittle'] : ['rigid']
  return Object.freeze({ representation: 'rigid', behaviours: Object.freeze(behaviours), material: Object.freeze(material) } as const)
}

export const modellingClay = volumetric({
  edgeFrequency: 18,
  edgeDampingRatio: 1,
  youngModulus: 6_500,
  poissonRatio: 0.47,
  elasticDampingRatio: 1,
  particleRadius: 0.012,
  solverPasses: 4,
  linearDamping: 18,
  friction: 0.12,
  plasticity: { yield: 0.06, creep: 20, limit: 1.32 },
})

export const rubber = volumetric({
  edgeFrequency: 22,
  edgeDampingRatio: 1,
  youngModulus: 16_000,
  poissonRatio: 0.47,
  elasticDampingRatio: 1,
  particleRadius: 0.016,
  solverPasses: 10,
})

export const aluminium = shell({
  edgeFrequency: 200,
  edgeDampingRatio: 2.5,
  // Stiffer in bending, and a pointed head slips through the wall of a can on its side.
  bendFrequency: 30,
  bendDampingRatio: 2.9,
  plasticity: Object.freeze({ yield: 0.24, creep: 60, limit: 0.6 }),
  // The formed shell is stiff until enough plastic strain creates a buckle.
  // After yield, let panels hinge much more readily than they stretch.
  buckling: Object.freeze({ strain: 0.06, edgeFrequency: 84, bendFrequency: 30, yield: 0.035 }),
  particleRadius: 0.012,
  friction: 0.63,
  linearDamping: 3,
})

// Very low chip-to-chip friction lets the offset layers slip before the ram pins them.
// The bed and floor still contribute their own higher friction.
export const casinoClay = rigid({
  friction: 0.001, restitution: 0.08, damping: { linear: 0.35, angular: 1.2, solverPasses: 2 },
})
export const rigidTestMaterial = rigid({ friction: 0.7 })

export const firedClay = rigid({
  denseFragments: true,
  friction: 0.35,
  restitution: 0.02,
  fracture: Object.freeze({ forceThreshold: 1050, sustainedSeconds: 0.22, fragmentFriction: 0.13, pieceScale: 0.985, secondaryForce: 110, secondarySeconds: 0.015, secondaryReleaseRate: 3 }),
})

export const springSteel = wire({
  ties: [
    { reaches: [1], frequency: 195, dampingRatio: 1 },
    // Chords keep each turn of 12 points round.
    { reaches: [2, 3, 4, 6], frequency: 39, dampingRatio: 1 },
    // Softer ties from turn to turn give the coil its rate.
    { reaches: [12], frequency: 25, dampingRatio: 0.3 },
    { reaches: [9, 15, 18], frequency: 18, dampingRatio: 0.3 },
  ],
  particleRadius: springWire / 2,
  friction: 0.35,
  linearDamping: 1,
  // Fewer let the closed turns sink into each other under the full press load.
  solverPasses: 20,
})

export const laminate = shell({
  edgeFrequency: 320, edgeDampingRatio: 2.5, bendFrequency: 165, bendDampingRatio: 2.5,
  plasticity: { yield: 0.065, creep: 22, limit: 1.1 },
  buckling: { strain: 0.045, edgeFrequency: 185, bendFrequency: 66, yield: 0.03 },
  particleRadius: 0.009, friction: 0.85, linearDamping: 5,
})

// Thin soft aluminium. It creases like the laminate and hardly springs back.
export const foil = shell({
  edgeFrequency: 320, edgeDampingRatio: 2.5, bendFrequency: 150, bendDampingRatio: 2.8,
  plasticity: { yield: 0.06, creep: 34, limit: 1.2 },
  buckling: { strain: 0.04, edgeFrequency: 185, bendFrequency: 60, yield: 0.022 },
  particleRadius: 0.008, friction: 0.8, linearDamping: 5,
})

export const bottlePlastic = shell({
  // The moulded shell holds its shape standing or on its side. Like the can,
  // it softens only once the press has folded it.
  edgeFrequency: 200,
  edgeDampingRatio: 2.5,
  // Stiffer in bending, and a pointed head slips through the wall of a bottle on its side.
  bendFrequency: 60,
  bendDampingRatio: 2.5,
  neckReinforcement: Object.freeze({ start: 0.86, frequency: 350 }),
  plasticity: Object.freeze({ yield: 0.12, creep: 5, limit: 0.3 }),
  buckling: Object.freeze({ strain: 0.03, edgeFrequency: 110, bendFrequency: 44, yield: 0.06 }),
  particleRadius: 0.008,
  friction: 0.8,
  linearDamping: 2.5,
})

export const glazedCeramic = rigid({
  friction: 0.48,
  restitution: 0.025,
  stiffContacts: true,
  fracture: Object.freeze({ tumble: 0.32, forceThreshold: 670, sustainedSeconds: 0.08, fragmentFriction: 0.28, pieceScale: 0.985, releaseRate: 3.5, secondaryForce: 55, secondarySeconds: 0.4, toughBelow: 0.004 }),
})

export const cardboard = shell({
  edgeFrequency: 187, edgeDampingRatio: 2.5, bendFrequency: 74, bendDampingRatio: 2.5,
  buckling: { strain: 0.06, edgeFrequency: 135, bendFrequency: 74, yield: 0.025 },
  plasticity: { yield: 0.11, creep: 45, limit: 1.2 },
  particleRadius: 0.012, friction: 0.72, linearDamping: 4,
})

export const glass = rigid({
  friction: 0.44, restitution: 0.04,
  fracture: { tumble: 0.42, forceThreshold: 510, sustainedSeconds: 0.09, fragmentFriction: 0.26, releaseRate: 1.25, secondaryForce: 34 },
})

export const lampGlass = rigid({
  friction: 0.44, restitution: 0.04,
  fracture: {
    forceThreshold: 295, sustainedSeconds: 0.075, fragmentFriction: 0.24,
    releaseRate: 4.2, upwardReleaseScale: 0.12, secondaryForce: 14, secondaryReleaseRate: 1.2,
  },
})

/** A bottle full of liquid, on sheet metal. */
export const lampBottle = rigid({
  friction: 0.5, restitution: 0.03, stiffContacts: true,
  fracture: {
    forceThreshold: 380, sustainedSeconds: 0.06, floorImpactSpeed: 1.8, fragmentFriction: 0.34,
    releaseRate: 2.6, upwardReleaseScale: 0.12, secondaryForce: 20, secondaryReleaseRate: 1.2,
  },
})

export const milledSoap = rigid({
  friction: 0.45, restitution: 0.01, stiffContacts: true,
  fracture: {
    forceThreshold: 2321, sustainedSeconds: 0.2, fragmentFriction: 0.2, pieceScale: 0.985,
    releaseRate: 0.25, upwardReleaseScale: 0, secondaryForce: 200, secondarySeconds: 0.03, secondaryReleaseRate: 0.25,
    largePieceDamping: 4, weldShare: 0.04, crumbDamping: 8,
  },
})

export const ice = rigid({
  friction: 0.29, restitution: 0.06,
  fracture: {
    forceThreshold: 610, sustainedSeconds: 0.34, fragmentFriction: 0.16,
    releaseRate: 2.9, upwardReleaseScale: 0, secondaryForce: 80, secondaryReleaseRate: 1.5,
  },
})

export const mirrorShell = rigid({
  denseFragments: true,
  friction: 0.62, restitution: 0.02,
  fracture: {
    forceThreshold: 340, sustainedSeconds: 0.06, fragmentFriction: 0.32,
    secondaryForce: 430, largePieceDamping: 8,
  },
})

export const platedMagnet = rigid({
  denseFragments: true,
  friction: 0.42, restitution: 0.16,
  fracture: { forceThreshold: 650, sustainedSeconds: 0.18, fragmentFriction: 0.32 },
})

export const linden = rigid({
  friction: 0.62, restitution: 0.025,
  fracture: {
    forceThreshold: 620, sustainedSeconds: 0.10, fragmentFriction: 0.28,
    largePieceDamping: 6, releaseRate: 10, secondaryForce: 280,
  },
})

export const pine = rigid({
  friction: 0.64,
  fracture: { forceThreshold: 920, sustainedSeconds: 0.18, fragmentFriction: 0.43, releaseRate: 0.85, secondaryForce: 125 },
})

export const rind = rigid({
  friction: 0.58,
  fracture: {
    forceThreshold: 360, sustainedSeconds: 0.42, compressionBeforeSplit: 0.15, fragmentFriction: 0.42,
    largePieceDamping: 3, releaseRate: 2.15, upwardReleaseScale: 0.12, secondaryForce: 23, secondaryReleaseRate: 0.65,
  },
})

export const appleSkin = rigid({
  friction: 0.58,
  fracture: { forceThreshold: 360, sustainedSeconds: 0.30, compressionBeforeSplit: 0.16, fragmentFriction: 0.42, releaseRate: 1.3, secondaryForce: 23 },
})

export const electronics = rigid({
  friction: 0.48,
  fracture: { forceThreshold: 350, sustainedSeconds: 0.055, fragmentFriction: 0.45, releaseRate: 0.55, secondaryForce: 80 },
})

export const keyboardPlastic = rigid({
  friction: 0.5, restitution: 0.05, stiffContacts: true,
  fracture: { forceThreshold: 260, sustainedSeconds: 0.03, fragmentFriction: 0.3, releaseRate: 1, secondaryForce: 250, secondarySeconds: 0.017 },
})

export const toyMetal = rigid({
  friction: 0.5, restitution: 0.04, stiffContacts: true, hollow: { drop: 0.09, turning: 1.5 },
  fracture: { forceThreshold: 140, sustainedSeconds: 0.008, fragmentFriction: 0.35, releaseRate: 1, secondarySeconds: 0.05 },
})

export const enamelledTin = rigid({
  friction: 0.5, restitution: 0.04, stiffContacts: true, hollow: { drop: 0.08, turning: 1.4 },
  fracture: { forceThreshold: 120, sustainedSeconds: 0.008, fragmentFriction: 0.4, releaseRate: 1, secondarySeconds: 0.03 },
})

export const eggshell = rigid({
  friction: 0.54, restitution: 0.03,
  fracture: { forceThreshold: 135, sustainedSeconds: 0.045, fragmentFriction: 0.28, releaseRate: 1.6, secondaryForce: 12 },
})

export const concrete = rigid({
  friction: 0.83, restitution: 0.02,
  fracture: { forceThreshold: 1600, sustainedSeconds: 0.22, fragmentFriction: 0.42, pieceScale: 0.985, releaseRate: 2.8, secondaryForce: 155, secondarySeconds: 0.015 },
})

export const crayonWax = rigid({
  friction: 0.62, restitution: 0.025,
  fracture: {
    forceThreshold: 235, sustainedSeconds: 0.045, fragmentFriction: 0.23, largePieceDamping: 12, crumbDamping: 7,
    releaseRate: 3.8, upwardReleaseScale: 0.08, secondaryForce: 58, secondarySeconds: 0.025, secondaryReleaseRate: 3.1,
  },
})

export const basalt = rigid({
  friction: 0.78, restitution: 0.025,
  fracture: { forceThreshold: 1250, sustainedSeconds: 0.18, fragmentFriction: 0.4, largePieceDamping: 7, releaseRate: 2.1, secondaryForce: 200, secondaryReleaseRate: 2.4 },
})

export const porcelain = rigid({
  friction: 0.55, restitution: 0.09,
  fracture: { forceThreshold: 430, sustainedSeconds: 0.075, fragmentFriction: 0.28, releaseRate: 4.5, upwardReleaseScale: 0.08 },
})

export const stoneware = rigid({
  friction: 0.58, restitution: 0.03,
  fracture: { forceThreshold: 615, sustainedSeconds: 0.065, fragmentFriction: 0.35, releaseRate: 1.5, secondaryForce: 65 },
})

export const softRubber = volumetric({
  edgeFrequency: 14,
  edgeDampingRatio: 1,
  // The coarser Shiba lattice resists compression more at the same modulus.
  youngModulus: 3_700,
  poissonRatio: 0.4,
  elasticDampingRatio: 1,
  particleRadius: 0.012,
  linearDamping: 6,
})
