import { toothpasteTube, tubeSize, type SqueezableTube } from './toothpaste'
import { fanSurface, paintFan, paintFanSize, paintTube, paintTubeSize } from './paintTubes'
import type { Rotation, Vector } from '@dimforge/rapier3d-compat'
import { canDiameter, canHeight, canSurface, compactCan } from './canSurface.mjs'
import { bottleDiameter, bottleHeight, bottleSurface, compactBottle, springCoil, springSize } from './catalogueGeometry'
import { cartonSize, cartonSurface } from './catalogueSolids'
import {
  chipCollider, ballCollider, boxCollider, brickCollider, concreteCollider, glassCollider, mugCollider, profileCollider,
  type Collider,
} from './colliders'
import { crateCollider, crateSize } from './crate'
import { bulbFracture } from './bulb'
import { discoCollider, discoFracture, discoSize } from './discoBall'
import { magnetSize } from './magneticBalls'
import { dollCollider, dollFracture, dollSize } from './dolls'
import type { FracturePolicy } from './fracturePolicy'
import { alarmClockCollider, alarmClockFracture } from './alarmClock'
import { alarmClockSize } from './clockModel'
import { crayonCollider, crayonFracture, crayonSize } from './crayons'
import { geodeCollider, geodeSize } from './geode'
import { keyboardCollider, keyboardFlatGap, keyboardFracture, keyboardSize } from './keyboard'
import { toyCarCollider, toyCarFracture, toyCarSize } from './toyCar'
import { lavaLampCollider, lavaLampFracture, lavaLampSize } from './lavaLamp'
import { laptopCollider, laptopFlatGap, laptopFracture, laptopSize } from './laptop'
import { bankCollider, bankSize } from './piggyBank'
import { soapCollider, soapFracture, soapSize } from './soap'
import { scaleFragment, type FragmentGeometry } from './cuboidFracture'
import {
  crayonWax, modellingClay, laminate, foil, basalt, casinoClay, aluminium, appleSkin, bottlePlastic, cardboard, concrete, eggshell, electronics, enamelledTin, glass, ice, lampBottle, lampGlass, linden, milledSoap, mirrorShell, platedMagnet, pine, rind, firedClay, glazedCeramic, keyboardPlastic, rigidTestMaterial, rubber, porcelain, softRubber, springSteel, stoneware, toyMetal,
  type MaterialBehaviour, type RigidMaterial, type ShellMaterial, type VolumetricMaterial, type WireMaterial,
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

export interface Settling {
  /** Judge the whole object as well as its loose pieces. */
  readonly whole?: 'always' | 'once damaged'
  /** How far a loose piece may move, in metres, and turn, in radians. */
  readonly travel?: number
  readonly turn?: number
  /** Slow creep also counts as rest: measure each sample from the one before, not from where the piece came to rest. */
  readonly creeps?: boolean
}

interface DefinitionMetadata {
  readonly id: WorkpieceId
  readonly size?: { readonly definition: WorkpieceDefinition; readonly factor: number }
  readonly stackCount?: number
  readonly name: string
  readonly catalogueName?: string
  readonly description: string
  readonly category: 'elastomers' | 'metals' | 'masonry' | 'plastics' | 'glass' | 'wood' | 'paper' | 'food' | 'electronics' | 'diagnostics'
  readonly dimensions: { readonly width: number; readonly height: number; readonly depth: number }
  readonly mass: number
  readonly behaviours: readonly MaterialBehaviour[]
  readonly defaultPose: WorkpiecePose
  readonly appearance?: WorkpieceAppearance
  readonly press?: {
    readonly cycle?: { readonly label: string }
    readonly minGap?: number
    /** Where the flat head stops instead. */
    readonly flatMinGap?: number
    /** These heads reach a low surface inside the object's bounds, so its height doesn't limit how far they go. */
    readonly hollowFor?: 'any head' | 'narrow heads'
    readonly measureContactLoad?: boolean
    /** Its pieces fly high enough to land on the head, so the rod above has to stop them. */
    readonly solidRod?: boolean
  }
  /** The size it has when dragged from the catalogue, or `defaultCatalogueScale`. Aim for one unit to 15 cm of the real thing, but keep small objects near half a unit and let two large ones share the bed. */
  readonly catalogueScale?: number
  /** For objects that contact jitter keeps awake: what counts as rest, so the display can stop. */
  readonly settling?: Settling
  /** For tubes that squeeze out what they hold. */
  readonly tube?: SqueezableTube
}

type ShellGeometry = (scale?: number) => { vertices: number[]; faces: number[]; braces?: number[] }

export type WorkpieceDefinition = DefinitionMetadata & (
  | {
    readonly representation: 'volumetric'
    readonly geometry: { readonly latticeSpacing: number } & (
      | { readonly shape: 'sphere'; readonly radius: number; readonly detail: number }
      | { readonly shape: 'shiba' }
      | { readonly shape: 'block' }
    )
    readonly material: VolumetricMaterial
  }
  | {
    readonly representation: 'thin-shell'
    // Braces are extra structural edges to particles off the surface.
    readonly geometry: ShellGeometry
    readonly material: ShellMaterial
    readonly selfContacts: boolean
    /** Use outward normals for contact on a closed, consistently wound shell. */
    readonly oriented?: boolean
    readonly crossingRecovery?: boolean
    readonly compact?: { readonly vertexCount: number; readonly geometry: ShellGeometry }
    /** Keep a record of how sharply each edge has folded, for finishes that show creases. */
    readonly showsFolds?: boolean
  }
  | {
    readonly representation: 'wire'
    /** Points along the centreline. */
    readonly geometry: () => number[]
    readonly material: WireMaterial
  }
  | {
    readonly representation: 'rigid'
    readonly geometry: 'crayons' | 'soap' | 'ice' | 'disco' | 'magnets' | 'dolls' | 'geode' | 'piggy' | 'chip' | 'cuboid' | 'cored-brick' | 'crate' | 'glass' | 'sphere' | 'egg' | 'bulb' | 'mug' | 'apple' | 'laptop' | 'keyboard' | 'toycar' | 'lavalamp' | 'alarmclock'
    readonly material: RigidMaterial
    readonly collider: Collider
    readonly fracturePattern?: readonly FragmentGeometry[]
    readonly fracturePolicy?: FracturePolicy
  }
)

const orientation = Object.freeze({ x: 0, y: 0, z: 0, w: 1 })

function upright(y: number): WorkpiecePose {
  return Object.freeze({ position: Object.freeze({ x: 0, y, z: 0 }), orientation })
}

const ballDiameter = 0.9
const blockSize = Object.freeze({ width: 0.78, height: 0.72, depth: 0.78 })
const brickSize = Object.freeze({ width: 1.08, height: 0.48, depth: 0.63 })
const tileSize = Object.freeze({ width: 0.96, height: 0.1, depth: 0.96 })

const glassSize = Object.freeze({ width: 0.53, height: 1.29, depth: 0.53 })
const melonSize = Object.freeze({ width: 0.94, height: 0.94, depth: 0.94 })
const shibaSize = Object.freeze({ width: 0.465, height: 1.25, depth: 1.176 })
const eggSize = Object.freeze({ width: 0.52, height: 0.71, depth: 0.52 })
// Placement bounds follow the rotated box, so start with its lowest corner
// on the bed and let the egg settle onto its broad flank.
const eggTilt = 1.72
const eggClearance = (eggSize.width * Math.sin(eggTilt) - eggSize.height * Math.cos(eggTilt)) / 2
const bulbSize = Object.freeze({ width: 0.54, height: 0.9, depth: 0.54 })
const mugSize = Object.freeze({ width: 0.99, height: 0.84, depth: 0.75 })
const appleSize = Object.freeze({ width: 0.76, height: 0.78, depth: 0.76 })
const concreteSize = Object.freeze({ width: 1.12, height: 0.56, depth: 0.56 })
const chipSize = Object.freeze({ width: 0.78, height: 0.066, depth: 0.78 })
const iceSize = Object.freeze({ width: 0.84, height: 0.84, depth: 0.84 })
const paintTubeBase = {
  description: 'An aluminium tube that folds around the tool and squeezes oil paint onto the bed.',
  category: 'metals', dimensions: paintTubeSize, mass: 1.2,
  defaultPose: upright(paintTubeSize.height / 2 + 0.01),
  // Foil flattens to much less than the bottom stop leaves.
  press: { minGap: 0.045, hollowFor: 'any head', cycle: { label: 'Squeeze the paint' } },
  tube: paintTube, geometry: paintTube.surface, compact: paintTube.compact, ...foil, selfContacts: true, crossingRecovery: true,
  settling: Object.freeze({ whole: 'once damaged' }),
} as const

const definitions = Object.freeze({
  can: Object.freeze({
    id: 'can',
    name: 'Aluminium can',
    catalogueName: 'Can',
    description: 'A thin aluminium shell that buckles and retains its folds.',
    category: 'metals',
    dimensions: Object.freeze({ width: canDiameter, height: canHeight, depth: canDiameter }),
    mass: 1.6,
    defaultPose: upright(aluminium.material.particleRadius + 0.008),
    appearance: Object.freeze({
      color: '#d20724', metalness: 0.12, roughness: 0.34, doubleSided: true,
    }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run can test' }), minGap: 0.36 }),
    geometry: canSurface, compact: compactCan,
    ...aluminium,
    selfContacts: true,
    crossingRecovery: true,
    showsFolds: true,
  }),
  ball: Object.freeze({
    id: 'ball',
    name: 'Rubber sphere',
    catalogueName: 'Ball',
    description: 'A solid rubber sphere that recovers its shape after compression.',
    category: 'elastomers',
    dimensions: Object.freeze({ width: ballDiameter, height: ballDiameter, depth: ballDiameter }),
    mass: 2.5,
    defaultPose: upright(0.49),
    appearance: Object.freeze({ color: '#bb4237', metalness: 0.025, roughness: 0.48 }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run ball test' }) }),
    // Contact points closer together than the cone is wide, or its tip slips between them.
    geometry: Object.freeze({ shape: 'sphere', radius: ballDiameter / 2, detail: 5, latticeSpacing: 0.36 }),
    ...rubber,
  }),
  brick: Object.freeze({
    id: 'brick',
    name: 'Clay brick',
    catalogueName: 'Brick',
    description: 'A fired clay brick that cracks into rigid fragments under sustained pressure.',
    category: 'masonry',
    dimensions: brickSize,
    mass: 5.2,
    defaultPose: upright(brickSize.height / 2),
    appearance: Object.freeze({ color: '#954d43', metalness: 0, roughness: 0.91 }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run brick test' }), minGap: 0.025 }),
    catalogueScale: 0.8,
    geometry: 'cored-brick',
    collider: brickCollider,
    ...firedClay,
  }),
  spring: Object.freeze({
    id: 'spring',
    name: 'Spring',
    description: 'A steel coil that stores energy under load and rebounds on release.',
    category: 'metals',
    dimensions: springSize,
    mass: 9.5,
    defaultPose: upright(0.008),
    appearance: Object.freeze({ color: '#d9560d', metalness: 0, roughness: 0.27 }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run spring test' }) }),
    geometry: springCoil,
    ...springSteel,
    // A caught coil can stay awake.
    settling: Object.freeze({ whole: 'always' }),
  }),
  bottle: Object.freeze({
    id: 'bottle',
    name: 'Bottle',
    description: 'An empty bottle that buckles and retains some creases.',
    category: 'plastics',
    dimensions: Object.freeze({ width: bottleDiameter, height: bottleHeight, depth: bottleDiameter }),
    mass: 0.61,
    defaultPose: upright(bottlePlastic.material.particleRadius + 0.008),
    appearance: Object.freeze({ color: '#528cce', metalness: 0.04, roughness: 0.29, doubleSided: true }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run bottle test' }), minGap: 0.38 }),
    catalogueScale: 0.95,
    geometry: bottleSurface, compact: compactBottle,
    ...bottlePlastic,
    selfContacts: true,
    crossingRecovery: true,
    showsFolds: true,
    // Self-contact can keep a folded wall awake.
    settling: Object.freeze({ whole: 'once damaged' }),
  }),
  tile: Object.freeze({
    id: 'tile',
    name: 'Ceramic tile',
    catalogueName: 'Tile',
    description: 'A thin hand-painted tile that snaps into sharp shards under load.',
    category: 'masonry',
    dimensions: tileSize,
    mass: 1.85,
    defaultPose: upright(tileSize.height / 2),
    appearance: Object.freeze({ color: '#3b62ad', fractureColor: '#b5714f', metalness: 0, roughness: 0.2 }),
    press: Object.freeze({ cycle: Object.freeze({ label: 'Run tile test' }), minGap: 0.025 }),
    geometry: 'cuboid',
    collider: boxCollider,
    ...glazedCeramic,
  }),
  glass: Object.freeze({
    id: 'glass', name: 'Glass bottle', catalogueName: 'Glass',
    description: 'A hollow green bottle that breaks into curved glass shards.',
    category: 'glass', dimensions: glassSize, mass: 1.25,
    appearance: { color: '#55d6a0', metalness: 0, roughness: 0.085 },
    defaultPose: upright(glassSize.height / 2),
    ...glass,
    geometry: 'glass',
    collider: glassCollider,
    press: { minGap: 0.025, cycle: { label: 'Run glass test' } },
  }),
  crate: Object.freeze({
    id: 'crate', name: 'Wooden crate', catalogueName: 'Crate',
    description: 'A pine crate whose boards split and collapse under load.',
    category: 'wood', dimensions: crateSize, mass: 3.2,
    appearance: { color: '#b98a55', fractureColor: '#dcb27a', metalness: 0, roughness: 0.74 },
    defaultPose: upright(crateSize.height / 2),
    ...pine,
    geometry: 'crate',
    collider: crateCollider,
    press: { minGap: 0.025, cycle: { label: 'Run crate test' } },
    catalogueScale: 0.85,
  }),
  carton: Object.freeze({
    id: 'carton', name: 'Cardboard box', catalogueName: 'Box',
    description: 'A taped carton that creases and stays crushed.',
    category: 'paper', dimensions: cartonSize, mass: 0.85,
    appearance: { color: '#b08457', metalness: 0, roughness: 0.9, doubleSided: true },
    defaultPose: upright(cardboard.material.particleRadius + 0.008),
    ...cardboard,
    geometry: cartonSurface, oriented: true,
    selfContacts: true, crossingRecovery: true, showsFolds: true,
    press: { minGap: 0.14, cycle: { label: 'Run carton test' } },
    catalogueScale: 1.2,
  }),
  melon: Object.freeze({
    id: 'melon', name: 'Watermelon', catalogueName: 'Melon',
    description: 'A mottled green rind and soft red flesh that break down under pressure.',
    category: 'food', dimensions: melonSize, mass: 3.4,
    appearance: { color: '#759e34', fractureColor: '#a30b1b', metalness: 0, roughness: 0.4 },
    defaultPose: upright(melonSize.height / 2),
    ...rind,
    geometry: 'sphere',
    collider: ballCollider,
    press: { minGap: 0.025, cycle: { label: 'Run melon test' } },
    catalogueScale: 0.9,
  }),
  egg: Object.freeze({
    id: 'egg', name: 'Egg', catalogueName: 'Egg',
    description: 'A speckled shell that cracks open and spills yolk.',
    category: 'food', dimensions: eggSize, mass: 0.45,
    appearance: { color: '#bf7644', fractureColor: '#f3d9b2', metalness: 0, roughness: 0.43 },
    defaultPose: Object.freeze({
      position: Object.freeze({ x: 0, y: eggClearance, z: 0 }),
      orientation: Object.freeze({ x: 0, y: 0, z: Math.sin(eggTilt / 2), w: Math.cos(eggTilt / 2) }),
    }),
    ...eggshell,
    geometry: 'egg',
    collider: profileCollider('egg'),
    press: { minGap: 0.025, cycle: { label: 'Run egg test' } },
    catalogueScale: 0.65,
  }),
  bulb: Object.freeze({
    id: 'bulb', name: 'Light bulb', catalogueName: 'Bulb',
    description: 'A frosted glass globe with a threaded metal base.',
    category: 'glass', dimensions: bulbSize, mass: 0.56,
    appearance: { color: '#c9d6d9', fractureColor: '#b9dee0', metalness: 0.025, roughness: 0.34 },
    defaultPose: upright(bulbSize.height / 2),
    ...lampGlass,
    geometry: 'bulb',
    collider: profileCollider('bulb'),
    fracturePolicy: bulbFracture,
    press: { minGap: 0.025, cycle: { label: 'Run bulb test' } },
  }),
  mug: Object.freeze({
    id: 'mug', name: 'Ceramic mug', catalogueName: 'Mug',
    description: 'A glazed stoneware cup with a breakable loop handle.',
    category: 'masonry', dimensions: mugSize, mass: 1.8,
    appearance: { color: '#1c2a33', fractureColor: '#bc8758', metalness: 0, roughness: 0.21 },
    defaultPose: upright(mugSize.height / 2),
    ...stoneware,
    geometry: 'mug',
    collider: mugCollider,
    press: Object.freeze({ minGap: 0.025, hollowFor: 'narrow heads', cycle: { label: 'Run mug test' } }),
  }),
  apple: Object.freeze({
    id: 'apple', name: 'Apple', catalogueName: 'Apple',
    description: 'A red apple that splits into juicy wedges.',
    category: 'food', dimensions: appleSize, mass: 1.05,
    appearance: { color: '#c71d16', fractureColor: '#ffe8b1', metalness: 0, roughness: 0.33 },
    defaultPose: upright(appleSize.height / 2),
    ...appleSkin,
    geometry: 'apple',
    collider: profileCollider('apple'),
    press: { minGap: 0.025, cycle: { label: 'Run apple test' } },
  }),
  laptop: Object.freeze({
    id: 'laptop', name: 'Laptop', catalogueName: 'Laptop',
    description: 'An open laptop with a glass display, and batteries, a circuit board and fans under its keys.',
    category: 'electronics', dimensions: laptopSize, mass: 2.7,
    appearance: { color: '#7d8188', metalness: 0.95, roughness: 0.36 },
    defaultPose: upright(laptopSize.height / 2),
    ...electronics,
    geometry: 'laptop',
    collider: laptopCollider,
    fracturePolicy: laptopFracture,
    // The display gives way to the low deck under any head.
    press: Object.freeze({ minGap: 0.025, flatMinGap: laptopFlatGap, hollowFor: 'any head', cycle: { label: 'Run laptop test' } }),
    catalogueScale: 1,
  }),
  keyboard: Object.freeze({
    id: 'keyboard', name: 'Mechanical keyboard', catalogueName: 'Keyboard',
    description: 'Keycaps pop off in waves and bare the switches before the case snaps and folds.',
    category: 'electronics', dimensions: keyboardSize, mass: 2.2,
    appearance: { color: '#123f4a', metalness: 0, roughness: 0.4 },
    defaultPose: upright(keyboardSize.height / 2),
    geometry: 'keyboard', collider: keyboardCollider, fracturePolicy: keyboardFracture,
    // The caps lie loose on a tilted case and keep it trembling.
    settling: { travel: 0.004, turn: 0.07, creeps: true },
    catalogueScale: 1,
    press: Object.freeze({ minGap: 0.025, flatMinGap: keyboardFlatGap, hollowFor: 'any head', solidRod: true, cycle: { label: 'Crush the keyboard' } }),
    ...keyboardPlastic,
  }),
  toycar: Object.freeze({
    id: 'toycar', name: 'Toy car', catalogueName: 'Toy car',
    description: 'A die-cast city car that sinks on its springs, caves in, bursts its windows and loses its wheels.',
    category: 'metals', dimensions: toyCarSize, mass: 4.5,
    appearance: { color: '#f2ab12', metalness: 0, roughness: 0.34 },
    defaultPose: Object.freeze({ ...upright(toyCarSize.height / 2), orientation: Object.freeze({ x: 0, y: -Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }) }),
    geometry: 'toycar', collider: toyCarCollider, fracturePolicy: toyCarFracture,
    press: Object.freeze({ minGap: 0.04, hollowFor: 'narrow heads', cycle: { label: 'Crush the toy car' } }),
    ...toyMetal,
  }),
  alarmclock: Object.freeze({
    id: 'alarmclock', name: 'Alarm clock', catalogueName: 'Alarm clock',
    description: 'A wind-up clock whose bells fly off before its glass cracks, its case buckles and its gears and springs spill out.',
    category: 'metals', dimensions: alarmClockSize, mass: 4.5,
    appearance: { color: '#3a9682', metalness: 0, roughness: 0.3 },
    defaultPose: upright(alarmClockSize.height / 2),
    geometry: 'alarmclock', collider: alarmClockCollider, fracturePolicy: alarmClockFracture,
    // The movement lies in a heap that goes on trembling.
    settling: { travel: 0.01, turn: 0.5, creeps: true },
    press: Object.freeze({ minGap: 0.04, hollowFor: 'narrow heads', solidRod: true, cycle: { label: 'Crush the alarm clock' } }),
    ...enamelledTin,
  }),
  lavalamp: Object.freeze({
    id: 'lavalamp', name: 'Lava lamp', catalogueName: 'Lava lamp',
    description: 'A glowing lamp of violet liquid and drifting wax. The bottle bursts, the wax flattens and the base folds.',
    category: 'glass', dimensions: lavaLampSize, mass: 1.9,
    appearance: { color: '#f4faf8', metalness: 0, roughness: 0.06 },
    defaultPose: upright(lavaLampSize.height / 2),
    geometry: 'lavalamp', collider: lavaLampCollider, fracturePolicy: lavaLampFracture,
    // The bottle and the base give way, however tall they were.
    press: Object.freeze({ minGap: 0.07, flatMinGap: 0.08, hollowFor: 'any head', cycle: { label: 'Crush the lava lamp' } }),
    catalogueScale: 0.85,
    ...lampBottle,
  }),
  concrete: Object.freeze({
    id: 'concrete', name: 'Concrete block', catalogueName: 'Block',
    description: 'A hollow cast block that fractures into rough aggregate.',
    category: 'masonry', dimensions: concreteSize, mass: 9,
    appearance: { color: '#92918d', fractureColor: '#797775', metalness: 0, roughness: 0.97 },
    defaultPose: upright(concreteSize.height / 2),
    ...concrete,
    geometry: 'cored-brick',
    collider: concreteCollider,
    press: { minGap: 0.025, cycle: { label: 'Run concrete test' } },
    catalogueScale: 0.85,
  }),
  shiba: Object.freeze({
    id: 'shiba', name: 'Rubber Shiba', catalogueName: 'Shiba',
    description: 'A springy rubber Shiba toy that squashes and pops back into shape.',
    category: 'elastomers', dimensions: shibaSize, mass: 1.55,
    defaultPose: upright(shibaSize.height / 2 + softRubber.material.particleRadius + 0.008),
    appearance: { color: '#c98249', metalness: 0, roughness: 0.5 },
    press: { cycle: { label: 'Run Shiba test' } },
    geometry: Object.freeze({ shape: 'shiba', latticeSpacing: 0.44 }),
    ...softRubber,
  }),
  chips: Object.freeze({
    id: 'chips', name: 'Poker chip', catalogueName: 'Chips',
    description: 'A stack of loose casino chips that slide apart under pressure.',
    category: 'plastics', dimensions: chipSize, mass: 0.48,
    defaultPose: upright(chipSize.height / 2),
    appearance: { color: '#bf132b', metalness: 0, roughness: 0.45 },
    geometry: 'chip', collider: chipCollider,
    // A loose chip pinned under the platen can jitter just like a shard.
    settling: Object.freeze({ whole: 'always' }),
    catalogueScale: 0.5,
    ...casinoClay,
  }),
  piggy: Object.freeze({
    id: 'piggy', name: 'Piggy bank', catalogueName: 'Piggy bank',
    description: 'A glazed ceramic pig shatters and spills a dozen gold coins.',
    category: 'masonry', dimensions: bankSize, mass: 2.4,
    appearance: { color: '#ff919a', fractureColor: '#ffead6', metalness: 0, roughness: 0.23 },
    defaultPose: upright(bankSize.height / 2),
    geometry: 'piggy', collider: bankCollider,
    press: { minGap: 0.025, cycle: { label: 'Break the piggy bank' } },
    ...porcelain,
  }),
  geode: Object.freeze({
    id: 'geode', name: 'Geode', catalogueName: 'Geode',
    description: 'A rough stone splits to reveal amethyst crystals, then crumbles under pressure.',
    category: 'masonry', dimensions: geodeSize, mass: 6.4,
    appearance: { color: '#887461', fractureColor: '#c19ade', metalness: 0, roughness: 0.86 },
    defaultPose: upright(geodeSize.height / 2),
    geometry: 'geode', collider: geodeCollider,
    press: { minGap: 0.025, cycle: { label: 'Crush the geode' } },
    ...basalt,
  }),
  dolls: Object.freeze({
    id: 'dolls', name: 'Nested Russian dolls', catalogueName: 'Nesting dolls',
    description: 'Five painted wooden dolls crack one at a time, right down to the solid baby.',
    category: 'wood', dimensions: dollSize, mass: 2.8,
    appearance: { color: '#bd2031', fractureColor: '#e1b481', metalness: 0, roughness: 0.34 },
    defaultPose: upright(dollSize.height / 2),
    geometry: 'dolls', collider: dollCollider, fracturePolicy: dollFracture,
    press: { minGap: 0.025, cycle: { label: 'Crush the nesting dolls' } },
    ...linden,
  }),
  magnets: Object.freeze({
    id: 'magnets', name: 'Magnetic cube', catalogueName: 'Magnets',
    description: 'Sustained pressure buckles the grid. Nearby balls snap together regardless of color.',
    category: 'metals', dimensions: magnetSize, mass: 8.64,
    appearance: { color: '#ffffff', metalness: 0.86, roughness: 0.18 },
    defaultPose: upright(magnetSize.height / 2),
    geometry: 'magnets', collider: boxCollider,
    // Smooth balls can spin in place and creep as their neighbours tug.
    settling: { travel: 0.004, turn: Math.PI, creeps: true },
    press: { minGap: 0.025, cycle: { label: 'Separate the magnets' } },
    catalogueScale: 0.6,
    ...platedMagnet,
  }),
  disco: Object.freeze({
    id: 'disco', name: 'Disco ball',
    description: 'The hanging ring folds down as strips of mirror glass peel off the collapsing shell.',
    category: 'glass', dimensions: discoSize, mass: 3.8,
    appearance: { color: '#c4d2de', metalness: 1, roughness: 0.09 },
    defaultPose: upright(discoSize.height / 2),
    geometry: 'disco', collider: discoCollider, fracturePolicy: discoFracture,
    // Thin mirror strips make small corrections as the pile settles.
    settling: { travel: 0.004, turn: 0.07, creeps: true },
    press: { minGap: 0.025, cycle: { label: 'Crush the disco ball' } },
    catalogueScale: 1.15,
    ...mirrorShell,
  }),
  ice: Object.freeze({
    id: 'ice', name: 'Ice cube',
    description: 'Cracks spread through cloudy ice before the cube splinters into slippery chunks.',
    category: 'food', dimensions: iceSize, mass: 3.2,
    appearance: { color: '#94d6f5', metalness: 0, roughness: 0.09 },
    defaultPose: upright(iceSize.height / 2),
    geometry: 'ice', collider: boxCollider,
    press: { minGap: 0.025, cycle: { label: 'Crush the ice cube' } },
    catalogueScale: 0.6,
    ...ice,
  }),
  clay: Object.freeze({
    id: 'clay', name: 'Rainbow clay', catalogueName: 'Clay',
    description: 'Six layers of modelling clay spread sideways and stay flattened after release.',
    category: 'plastics', dimensions: Object.freeze({ width: 1.15, height: 0.75, depth: 0.9 }),
    mass: 3.2, defaultPose: upright(0.395),
    appearance: Object.freeze({ color: '#eb3249', metalness: 0, roughness: 0.63 }),
    settling: { whole: 'always' as const },
    press: { cycle: { label: 'Flatten the clay' } },
    geometry: Object.freeze({ shape: 'block', latticeSpacing: 0.55 }),
    ...modellingClay,
  }),
  soap: Object.freeze({
    id: 'soap', name: 'Bar of soap', catalogueName: 'Soap',
    description: 'A hard milled bar that takes a crisp dent, splits and crumbles into flakes.',
    category: 'plastics', dimensions: soapSize, mass: 12,
    appearance: { color: '#a5dcb9', fractureColor: '#c4ead0', metalness: 0, roughness: 0.5 },
    defaultPose: upright(soapSize.height / 2),
    geometry: 'soap', collider: soapCollider, fracturePolicy: soapFracture,
    press: { minGap: 0.025, cycle: { label: 'Crush the soap' } },
    settling: Object.freeze({ whole: 'always', travel: 0.02, creeps: true }),
    ...milledSoap,
  }),
  toothpaste: Object.freeze({
    id: 'toothpaste', name: 'Toothpaste tube', catalogueName: 'Toothpaste',
    description: 'The tube folds flat and squeezes striped mint paste from the open nozzle.',
    category: 'plastics', dimensions: tubeSize, mass: 1.6,
    defaultPose: upright(0.015),
    appearance: { color: '#155aca', metalness: 0, roughness: 0.32 },
    press: { minGap: 0.045, cycle: { label: 'Squeeze the toothpaste' } },
    tube: toothpasteTube, geometry: toothpasteTube.surface, compact: toothpasteTube.compact, ...laminate, selfContacts: true, crossingRecovery: true,
    settling: Object.freeze({ whole: 'once damaged' }),
  }),
  paint: Object.freeze({
    ...paintTubeBase, id: 'paint', name: 'Blue paint tube', catalogueName: 'Paint tubes',
    appearance: { color: '#0a63b8', metalness: 0, roughness: 0.34 },
  }),
  yellowpaint: Object.freeze({
    ...paintTubeBase, id: 'yellowpaint', name: 'Yellow paint tube',
    appearance: { color: '#ffc800', metalness: 0, roughness: 0.34 },
  }),
  redpaint: Object.freeze({
    ...paintTubeBase, id: 'redpaint', name: 'Red paint tube',
    appearance: { color: '#d3202a', metalness: 0, roughness: 0.34 },
  }),
  crayons: Object.freeze({
    id: 'crayons', name: 'Crayon bundle', catalogueName: 'Crayons',
    description: 'Twelve wrapped crayons scatter, snap and flatten into flakes of colored wax.',
    category: 'paper', dimensions: crayonSize, mass: 2.4,
    appearance: { color: '#ff445c', metalness: 0, roughness: 0.54 },
    defaultPose: upright(crayonSize.height / 2),
    geometry: 'crayons', collider: crayonCollider, fracturePolicy: crayonFracture,
    settling: { travel: 0.009, turn: 0.12, creeps: true },
    press: { minGap: 0.035, cycle: { label: 'Crush the crayons' } },
    catalogueScale: 0.55,
    ...crayonWax,
  }),
  block: Object.freeze({
    id: 'block',
    name: 'Rigid test block',
    description: 'A rigid workpiece for checking press force and travel limits.',
    category: 'diagnostics',
    dimensions: blockSize,
    mass: 40,
    defaultPose: upright(blockSize.height / 2),
    press: Object.freeze({ measureContactLoad: true }),
    geometry: 'cuboid',
    collider: boxCollider,
    ...rigidTestMaterial,
  }),
} as const)

export type WorkpieceId = keyof typeof definitions
export const workpieceDefinitions = definitions satisfies {
  [Id in WorkpieceId]: WorkpieceDefinition & { id: Id }
}
/** Shapes cut from one solid field, whose display pieces are meshed before they come loose. */
export const isMasonry = ({ id }: Pick<WorkpieceDefinition, 'id'>) => id === 'brick' || id === 'concrete' || id === 'tile'

const brittleSurfaces = new Set(['brick', 'concrete', 'tile', 'mug', 'piggy', 'glass', 'bulb', 'ice', 'soap'])
export const showsCracks = ({ id }: Pick<WorkpieceDefinition, 'id'>) => brittleSurfaces.has(id)

/** These fix their crack when the load sets in, so the display can build the pieces before they come loose. */
export const meshesAhead = (definition: Pick<WorkpieceDefinition, 'id'>) => isMasonry(definition) || definition.id === 'apple' || definition.id === 'soap'
export const defaultWorkpiece = workpieceDefinitions.ball
// The catalogue places a stack. Saved scenes, duplication and replay operate on individual chips.
const stackCount = 11
const stackHeight = chipSize.height * stackCount
const chipStack: WorkpieceDefinition = Object.freeze({
  ...definitions.chips, name: 'Poker chips', stackCount,
  dimensions: Object.freeze({ ...chipSize, height: stackHeight }),
  defaultPose: upright(stackHeight / 2), mass: definitions.chips.mass * stackCount,
})
// The three tubes come as a set and are separate objects from then on.
const paintSet: WorkpieceDefinition = Object.freeze({
  ...definitions.paint, name: 'Paint tubes', stackCount: paintFan.length,
  description: 'Three aluminium tubes fold up and squeeze out oil paints that mix where they meet.',
  dimensions: paintFanSize, geometry: fanSurface,
  defaultPose: upright(paintFanSize.height / 2 + 0.01), mass: definitions.paint.mass * paintFan.length,
})
const sets: Partial<Record<WorkpieceId, WorkpieceDefinition>> = { chips: chipStack, paint: paintSet }
const setMembers = new Set<WorkpieceId>(['yellowpaint', 'redpaint'])
export const workpieceCatalogue: readonly WorkpieceDefinition[] = Object.freeze(
  Object.values(workpieceDefinitions).filter(({ id, category }) => category !== 'diagnostics' && !setMembers.has(id))
    .map(definition => sets[definition.id] ?? definition),
)

export function findWorkpiece(id: WorkpieceId | 'empty'): WorkpieceDefinition | undefined {
  return id === 'empty' ? undefined : sets[id] ?? workpieceDefinitions[id]
}

export const workpieceScaleLimits = { min: 0.5, max: 2 }
export const defaultCatalogueScale = 0.75

export function smallClay(definition: WorkpieceDefinition) {
  return definition.id === 'clay' && (definition.size?.factor ?? 1) < defaultCatalogueScale
}

/** Use the same dimensions, mass and material with fewer shell triangles or internal clay particles. */
export function compactWorkpiece(definition: WorkpieceDefinition) {
  const base = definition.size?.definition ?? definition
  const scale = definition.size?.factor ?? 1
  if (base.representation === 'volumetric' && smallClay(definition)) {
    return scaledWorkpiece({ ...base, geometry: { ...base.geometry, latticeSpacing: 0.62 } }, scale)
  }
  if (base.representation !== 'thin-shell' || !base.compact) return
  return scaledWorkpiece({ ...base, geometry: base.compact.geometry, compact: undefined }, scale)
}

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
    press: base.press?.minGap === undefined ? base.press : {
      ...base.press, minGap: base.press.minGap * factor, flatMinGap: base.press.flatMinGap && base.press.flatMinGap * factor,
    },
  }

  if (base.representation === 'rigid') {
    const fracture = base.material.fracture && {
      ...base.material.fracture,
      forceThreshold: base.material.fracture.forceThreshold * factor ** 2,
      // A light object sinks into the bed while its load builds up, so a small one has to give way sooner.
      sustainedSeconds: base.material.fracture.sustainedSeconds * Math.min(1, factor / defaultCatalogueScale) ** 2,
    }
    return {
      ...base, ...metadata, material: { ...base.material, fracture },
      fracturePattern: base.fracturePattern?.map(cell => scaleFragment(cell, factor)),
    }
  }

  const particleRadius = base.material.particleRadius * factor
  if (base.representation === 'volumetric') {
    // At full force the plate can pass through light toys or push clay into the bed.
    const material = { ...base.material, particleRadius }
    if (base.id === 'shiba' && factor < 0.75) material.solverPasses = 6
    if (base.id === 'clay' && factor < 0.55) material.solverPasses = 8
    // Smaller spheres can keep close contact spacing with fewer triangles.
    // The lightest need extra damping and iterations to hold a stack.
    if (base.geometry.shape === 'sphere' && factor < 1) {
      const small = factor < defaultCatalogueScale
      return {
        ...base, ...metadata,
        material: { ...material, youngModulus: 18_000, solverPasses: small ? 8 : 6, linearDamping: small ? 3.5 : 1.5 },
        geometry: { ...base.geometry, radius: base.geometry.radius * factor, detail: 4, latticeSpacing: 0.455 * factor },
      }
    }
    return {
      ...base, ...metadata, material,
      geometry: {
        ...base.geometry,
        ...(base.geometry.shape === 'sphere' ? { radius: base.geometry.radius * factor } : {}),
        latticeSpacing: base.geometry.latticeSpacing * factor,
      },
    }
  }

  if (base.representation === 'wire') {
    // Contacts give way in proportion to the weight behind them, so a lighter coil would squash through itself.
    const weight = Math.max(volumeScale, 0.75 ** 3)
    // Every size closes by the same distance under the same force.
    const ties = base.material.ties.map(tie => ({ ...tie, frequency: tie.frequency / Math.sqrt(weight) }))
    return {
      ...base, ...metadata, mass: base.mass * weight, material: { ...base.material, particleRadius, ties },
      geometry: () => base.geometry().map(coordinate => coordinate * factor),
    }
  }

  // The same sheet rings lower the larger it is. The force that folds it then grows with its area,
  // like the breaking force of a rigid object.
  const { edgeFrequency, bendFrequency, buckling, neckReinforcement } = base.material
  const material = {
    ...base.material, particleRadius, edgeFrequency: edgeFrequency / factor, bendFrequency: bendFrequency / factor,
    buckling: buckling && {
      ...buckling, edgeFrequency: buckling.edgeFrequency / factor, bendFrequency: buckling.bendFrequency / factor,
    },
    neckReinforcement: neckReinforcement && { ...neckReinforcement, frequency: neckReinforcement.frequency / factor },
  }
  return {
    ...base, ...metadata, material,
    geometry: () => {
      const surface = base.geometry(factor)
      return { ...surface, vertices: surface.vertices.map((coordinate) => coordinate * factor) }
    },
  }
}
