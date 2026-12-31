import { RepeatWrapping, SRGBColorSpace, TextureLoader, type Texture, type Object3D, Box3, BufferGeometry, Matrix4, Mesh, MeshStandardMaterial, Plane, Quaternion, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { isPaint, paintIndex } from '../objects/paintTubes'
import { stackParts } from '../objects/stackParts'
import type { FragmentGeometry } from '../objects/cuboidFracture'
import { discoPieces, discoSize } from '../objects/discoBall'
import iceUrl from '../assets/models/ice.glb?url'
import discoUrl from '../assets/models/disco.glb?url'
import { dollSize, outerPieceCount, splinters } from '../objects/dolls'
import dollsUrl from '../assets/models/dolls.glb?url'
import { crayonPieces, crayonSize } from '../objects/crayons'
import crayonsUrl from '../assets/models/crayons.glb?url'
import { geodeChunks, geodeSize } from '../objects/geode'
import geodeUrl from '../assets/models/geode.glb?url'
import { keyboardPieces, keyboardSize } from '../objects/keyboard'
import { laptopPattern, laptopPieces, laptopSize } from '../objects/laptop'
import { bankCells, bankSize } from '../objects/piggyBank'
import bankUrl from '../assets/models/piggy-bank.glb?url'
import chipUrl from '../assets/models/chip.glb?url'
import appleUrl from '../assets/models/apple.glb?url'
import keyboardUrl from '../assets/models/keyboard.glb?url'
import laptopUrl from '../assets/models/laptop.glb?url'
import { toyCarPieces, toyCarSize } from '../objects/toyCar'
import toyCarUrl from '../assets/models/toy-car.glb?url'
import { alarmClockPieces } from '../objects/alarmClock'
import { alarmClockSize, clockParts } from '../objects/clockModel'
import alarmClockUrl from '../assets/models/alarm-clock.glb?url'
import { lavaLampPieces, lavaLampSize } from '../objects/lavaLamp'
import lavaLampUrl from '../assets/models/lava-lamp.glb?url'
import concreteUrl from '../assets/models/concrete.glb?url'
import rockColorUrl from '../assets/textures/geode-color.webp'
import rockNormalUrl from '../assets/textures/geode-normal.webp'
import melonFleshUrl from '../assets/textures/melon-flesh.webp'
import appleFleshUrl from '../assets/textures/apple-flesh.webp'
import clayBreakUrl from '../assets/textures/clay-break.webp'
import clayBreakNormalUrl from '../assets/textures/clay-break-normal.webp'
import claySkinUrl from '../assets/textures/clay-skin.webp'
import claySkinNormalUrl from '../assets/textures/clay-skin-normal.webp'
import concreteBreakUrl from '../assets/textures/concrete-break.webp'
import concreteBreakNormalUrl from '../assets/textures/concrete-break-normal.webp'
import concreteSkinUrl from '../assets/textures/concrete-skin.webp'
import concreteSkinNormalUrl from '../assets/textures/concrete-skin-normal.webp'
import soapBreakUrl from '../assets/textures/soap-break.webp'
import soapBreakNormalUrl from '../assets/textures/soap-break-normal.webp'
import soapStampUrl from '../assets/textures/soap-stamp.webp'
import tileBreakUrl from '../assets/textures/tile-break.webp'
import tileBreakNormalUrl from '../assets/textures/tile-break-normal.webp'
import tileSkinUrl from '../assets/textures/tile-skin.webp'
import clayUrl from '../assets/models/clay.glb?url'
import ballUrl from '../assets/models/ball.glb?url'
import brickUrl from '../assets/models/brick.glb?url'
import canUrl from '../assets/models/cola-can.glb?url'
import bottleUrl from '../assets/models/plastic-bottle.glb?url'
import shibaUrl from '../assets/models/shiba.glb?url'
import soapUrl from '../assets/models/soap.glb?url'
import springUrl from '../assets/models/spring.glb?url'
import paintTubeUrl from '../assets/models/paint-tube.glb?url'
import toothpasteUrl from '../assets/models/toothpaste.glb?url'
import tileUrl from '../assets/models/tile.glb?url'
import type { WorkpieceDefinition, WorkpieceId } from '../objects/workpieceDefinitions'
import { clipGeometry } from './clipGeometry'
import type { BottleCapRange } from './workpieceModels'

interface Source {
  readonly url: string
  /** Material of the bottle cap, which stays rigid while the shell deforms. */
  readonly capMaterial?: string
}

export const sources: Readonly<Record<string, Source>> = {
  ice: { url: iceUrl },
  disco: { url: discoUrl },
  dolls: { url: dollsUrl },
  crayons: { url: crayonsUrl },
  geode: { url: geodeUrl },
  piggy: { url: bankUrl },
  chips: { url: chipUrl },
  apple: { url: appleUrl },
  laptop: { url: laptopUrl },
  keyboard: { url: keyboardUrl },
  toycar: { url: toyCarUrl },
  alarmclock: { url: alarmClockUrl },
  lavalamp: { url: lavaLampUrl },
  concrete: { url: concreteUrl },
  clay: { url: clayUrl },
  ball: { url: ballUrl },
  brick: { url: brickUrl },
  can: { url: canUrl },
  bottle: { url: bottleUrl, capMaterial: 'Aqua closure' },
  shiba: { url: shibaUrl },
  soap: { url: soapUrl },
  spring: { url: springUrl },
  toothpaste: { url: toothpasteUrl },
  paint: { url: paintTubeUrl },
  tile: { url: tileUrl },
}

interface Asset {
  /** Centred on its bounding box. */
  geometry: BufferGeometry
  materials: MeshStandardMaterial[]
  size: Vector3
  pieces?: BufferGeometry[]
}

const assets = new Map<string, Asset>()
const loading = new Map<string, Promise<Asset | undefined>>()

export let rockColor: Texture
export let rockNormal: Texture
/** The unbroken surface and fresh breaks of each masonry material and of soap, and the fruit flesh. */
export type MasonryMaps = Partial<Record<'skinColor' | 'skinNormal' | 'breakColor' | 'breakNormal', Texture>>
export const masonryMaps: Record<string, MasonryMaps> = {}
const masonryUrls: Readonly<Record<string, Readonly<Partial<Record<keyof MasonryMaps, string>>>>> = {
  melon: { breakColor: melonFleshUrl },
  apple: { breakNormal: appleFleshUrl },
  brick: { skinColor: claySkinUrl, skinNormal: claySkinNormalUrl, breakColor: clayBreakUrl, breakNormal: clayBreakNormalUrl },
  concrete: {
    skinColor: concreteSkinUrl, skinNormal: concreteSkinNormalUrl, breakColor: concreteBreakUrl, breakNormal: concreteBreakNormalUrl,
  },
  soap: { skinNormal: soapStampUrl, breakColor: soapBreakUrl, breakNormal: soapBreakNormalUrl },
  tile: { skinColor: tileSkinUrl, breakColor: tileBreakUrl, breakNormal: tileBreakNormalUrl },
}

/** Whether the loaded model's vertex colours carry an alpha, which selects a different shader. */
export function hasVertexAlpha(id: string) {
  return assets.get(id)?.geometry.attributes.color?.itemSize === 4
}

/** The paint tubes share one model. */
const modelOf = (id: string) => isPaint(id as WorkpieceId) ? 'paint' : id

export function hasImportedModel(id: string) {
  return modelOf(id) in sources
}

// A shared vertex on two different exterior patches lies on their seam.
// Index the baked skin once at load time, before any pieces are moving.
interface Joint { neighbour?: FragmentGeometry; point: Vector3 }
const joints = new WeakMap<FragmentGeometry, Joint[]>()

export function surfaceJoints(cell: FragmentGeometry) { return joints.get(cell) }

function indexJoints(pieces: BufferGeometry[], cells: readonly FragmentGeometry[], materials: MeshStandardMaterial[]) {
  const skins = materials.map(m => m.name === 'Rock' || m.name.startsWith('Lacquer') || m.name === 'Broken screen')
  if (!skins.includes(true)) return
  const seen = new Map<number, number>()
  pieces.forEach((piece, i) => {
    const cell = cells[i]
    const connections: Joint[] = []
    joints.set(cell, connections)
    const points = piece.attributes.restPosition
    for (const { materialIndex, start, count } of piece.groups) {
      if (!skins[materialIndex!]) continue
      // The laptop panes have a baked hairline gap. Their cut polygon
      // corners already lie on the exposed rims and cannot weld together.
      const pane = cell.laptop === 'screen'
      for (let j = start; j < start + count; j++) {
        const x = points.getX(j), y = points.getY(j), z = points.getZ(j)
        const key = (Math.round(x * 32768) * 131072 + Math.round(y * 32768)) * 131072 + Math.round(z * 32768)
        const other = seen.get(key)
        if (pane && other !== i) {
          connections.push({ point: new Vector3(x, y, z) })
          seen.set(key, i)
        } else if (other === undefined) seen.set(key, i)
        else if (other >= 0 && other !== i) {
          connections.push({ neighbour: cells[other], point: new Vector3(x, y, z) })
          seen.set(key, -1)
        }
      }
    }
  })
}

// Group the exterior by material and keep one mesh per smallest fragment.
// Larger pieces reuse those meshes while the fragments still move together.
function precutAsset(
  scene: Object3D, cells: readonly FragmentGeometry[], size: WorkpieceDefinition['dimensions'],
  exterior: (name: string, index: number) => boolean,
): Asset {
  const materials: MeshStandardMaterial[] = []
  const intact: BufferGeometry[] = []
  const fragments = cells.map(() => [] as BufferGeometry[])
  scene.traverse(object => {
    if (!(object instanceof Mesh) || !(object.material instanceof MeshStandardMaterial)) return
    const index = object.userData.piece ?? object.parent?.userData.piece
    const parts = fragments[index]
    if (!parts) throw new Error('Unmatched model fragment')
    const part = object.geometry.index ? object.geometry.toNonIndexed() : object.geometry.clone()
    part.applyMatrix4(object.matrixWorld)
    object.geometry.dispose()
    let layer = materials.indexOf(object.material)
    if (layer < 0) layer = materials.push(object.material) - 1
    part.clearGroups()
    part.addGroup(0, part.attributes.position.count, layer)
    parts.push(part)
    if (exterior(object.material.name, index)) intact.push(part)
  })

  function combine(parts: BufferGeometry[]) {
    if (!parts.length) throw new Error('Missing fragment geometry')
    parts.sort((a, b) => a.groups[0].materialIndex! - b.groups[0].materialIndex!)
    const mesh = mergeGeometries(parts)
    let offset = 0
    for (const part of parts) {
      const { count, materialIndex } = part.groups[0]
      const last = mesh.groups.at(-1)
      if (last && last.materialIndex === materialIndex) last.count += count
      else mesh.addGroup(offset, count, materialIndex)
      offset += count
    }
    return mesh
  }
  const geometry = combine(intact)
  const pieces = fragments.map((parts, i) => {
    const mesh = combine(parts)
    mesh.setAttribute('restPosition', mesh.attributes.position.clone())
    const { x, y, z } = cells[i].center
    mesh.translate(-x, -y, -z)
    for (const part of parts) part.dispose()
    return mesh
  })
  const { width, height, depth } = size
  indexJoints(pieces, cells, materials)
  return { geometry, materials, pieces, size: new Vector3(width, height, depth) }
}

// The bank's hulls are collision proxies. Its actual cuts are baked into the GLB.
export function bankBreaks() {
  const { materials, pieces } = getAsset('piggy')
  const cut = materials.findIndex(material => material.name === 'Break')
  return pieces!.flatMap((piece, index) => piece.groups.filter(group => group.materialIndex === cut)
    .map(({ start, count }) => ({ index, faces: piece.attributes.restPosition.array.subarray(start * 3, (start + count) * 3) })))
}

export function precutPieces(id: 'alarmclock' | 'crayons' | 'disco' | 'dolls' | 'geode' | 'keyboard' | 'laptop' | 'lavalamp' | 'piggy' | 'toycar') {
  return getAsset(id).pieces!
}

async function loadAsset(loader: GLTFLoader, { url, capMaterial }: Source): Promise<Asset> {
  const { scene } = await loader.loadAsync(url)
  scene.updateMatrixWorld(true)
  if (url === discoUrl) return precutAsset(scene, discoPieces, discoSize, () => true)
  if (url === dollsUrl) return precutAsset(scene, splinters, dollSize, (_, index) => index < outerPieceCount)
  if (url === bankUrl) return precutAsset(scene, bankCells, bankSize, name => name !== 'Break')
  // The two intact halves; everything after them is a torn or inner part.
  if (url === laptopUrl) return precutAsset(scene, laptopPieces, laptopSize, (_, index) => laptopPattern.includes(laptopPieces[index]))
  if (url === keyboardUrl) return precutAsset(scene, keyboardPieces, keyboardSize, () => true)
  if (url === toyCarUrl) {
    // The splinters only show once the panes have burst. The casting bends, so its faces share their vertices.
    const asset = precutAsset(scene, toyCarPieces, toyCarSize, (_, index) => index < 6)
    asset.pieces = asset.pieces!.map((piece, i) => toyCarPieces[i].toyCar!.hulls ? mergeVertices(piece) : piece)
    return asset
  }
  if (url === alarmClockUrl) {
    // The movement and the splinters only show once the clock is open. The parts bend, so their faces share their vertices.
    const asset = precutAsset(scene, alarmClockPieces, alarmClockSize, (_, index) => clockParts[index].exterior)
    asset.pieces = asset.pieces!.map((piece, i) => clockParts[i].bends ? mergeVertices(piece) : piece)
    return asset
  }
  if (url === lavaLampUrl) {
    // The wax that stays in the base only shows once the bottle is gone. The metal bends, so its faces share their vertices.
    const asset = precutAsset(scene, lavaLampPieces, lavaLampSize, name => name !== 'Wax')
    asset.pieces = asset.pieces!.map(piece => mergeVertices(piece))
    return asset
  }
  if (url === crayonsUrl) return precutAsset(scene, crayonPieces, crayonSize, () => true)
  if (url === geodeUrl) return precutAsset(scene, geodeChunks, geodeSize, name => name === 'Rock')
  const parts: BufferGeometry[] = []
  const materials: MeshStandardMaterial[] = []
  let cap: BottleCapRange | undefined
  let vertexCount = 0
  scene.traverse((object) => {
    if (!(object instanceof Mesh) || !(object.material instanceof MeshStandardMaterial)) return
    const part = object.geometry.clone().applyMatrix4(object.matrixWorld)
    object.geometry.dispose()
    // Tangents would not follow the deforming surface; normal maps fall back to derivatives.
    part.deleteAttribute('tangent')
    if (!part.hasAttribute('normal')) part.computeVertexNormals()
    const count = part.attributes.position.count
    if (object.material.name === capMaterial) cap = { start: vertexCount, count }
    vertexCount += count
    parts.push(part)
    materials.push(object.material)
  })
  if (capMaterial && !cap) throw new Error(`The model has no ${capMaterial} cap.`)
  const geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts, true)
  if (parts.length > 1) for (const part of parts) part.dispose()
  if (!geometry) throw new Error('The model has no compatible mesh.')
  if (cap) geometry.userData.bottleCap = cap
  geometry.computeBoundingBox()
  const size = geometry.boundingBox!.getSize(new Vector3())
  geometry.center()
  return { geometry, materials, size }
}

// Some procedural models only need their surface maps.
export function needsWorkpieceAsset(id: string) {
  return hasImportedModel(id) || id in masonryUrls
}

export function loadWorkpieceAsset(piece: string) {
  const id = modelOf(piece)
  let pending = loading.get(id)
  if (!pending) {
    pending = Promise.all([
      hasImportedModel(id) ? loadAsset(new GLTFLoader(), sources[id]) : undefined,
      id === 'geode' && Promise.all([rockColorUrl, rockNormalUrl].map(url =>
        new TextureLoader().loadAsync(url))).then(([color, normal]) => {
        color.colorSpace = SRGBColorSpace
        color.anisotropy = normal.anisotropy = 4
        rockColor = color
        rockNormal = normal
      }),
      id in masonryUrls && Promise.all(Object.entries(masonryUrls[id]).map(async ([name, url]) => {
        const map = await new TextureLoader().loadAsync(url)
        map.wrapS = map.wrapT = RepeatWrapping
        map.anisotropy = 4
        if (name.endsWith('Color')) map.colorSpace = SRGBColorSpace
        return [name, map]
      })).then(maps => { masonryMaps[id] = Object.fromEntries(maps) }),
    ]).then(([asset]) => {
      if (asset) assets.set(id, asset)
      return asset
    })
    loading.set(id, pending)
  }
  return pending
}

function getAsset(id: string) {
  const asset = assets.get(modelOf(id))
  if (!asset) throw new Error(`The ${id} model is unavailable.`)
  return asset
}

/** A copy of the model stretched to fill the box. */
export function importedGeometry(id: string, box: Box3) {
  const { geometry, size } = getAsset(id)
  const target = box.getSize(new Vector3())
  const model = geometry.clone()
    .scale(target.x / size.x, target.y / size.y, target.z / size.z)
    .translate(...box.getCenter(new Vector3()).toArray())
  // Their labels lie side by side in one texture.
  const label = paintIndex(id as WorkpieceId)
  if (label > 0) {
    const { uv } = model.attributes
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) + label / 3)
  }
  return model
}

/** The model filling the workpiece's dimensions around its centre. */
export function rigidAssetGeometry(definition: WorkpieceDefinition): BufferGeometry {
  if (definition.stackCount) {
    const parts = stackParts(definition, { position: new Vector3(), orientation: new Quaternion() })
      .map(({ definition, pose }) => rigidAssetGeometry(definition)
        .applyQuaternion(pose.orientation).translate(...pose.position.toArray()))
    const stack = mergeGeometries(parts)
    // Pieces with several materials repeat them in the same order.
    let start = 0
    for (const { groups, index, attributes } of parts) {
      for (const group of groups) stack.addGroup(start + group.start, group.count, group.materialIndex)
      start += (index ?? attributes.position).count
    }
    for (const part of parts) part.dispose()
    return stack
  }
  const { width, height, depth } = definition.dimensions
  const half = new Vector3(width / 2, height / 2, depth / 2)
  return importedGeometry(definition.id, new Box3(half.clone().negate(), half))
}

export function importedMaterials(id: string) {
  const materials = getAsset(id).materials.map((material) => material.clone())
  return materials.length === 1 ? materials[0] : materials
}
