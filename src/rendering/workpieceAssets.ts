import { RepeatWrapping, SRGBColorSpace, TextureLoader, type Texture, type Object3D, Box3, BufferGeometry, Matrix4, Mesh, MeshStandardMaterial, Plane, Quaternion, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { stackParts } from '../objects/stackParts'
import type { FragmentGeometry } from '../objects/cuboidFracture'
import { discoPieces, discoSize } from '../objects/discoBall'
import iceUrl from '../assets/models/ice.glb?url'
import discoUrl from '../assets/models/disco.glb?url'
import { dollSize, outerPieceCount, splinters } from '../objects/dolls'
import dollsUrl from '../assets/models/dolls.glb?url'
import { geodeChunks, geodeSize } from '../objects/geode'
import geodeUrl from '../assets/models/geode.glb?url'
import { bankCells, bankSize } from '../objects/piggyBank'
import bankUrl from '../assets/models/piggy-bank.glb?url'
import chipUrl from '../assets/models/chip.glb?url'
import laptopUrl from '../assets/models/macbook.glb?url'
import concreteUrl from '../assets/models/concrete.glb?url'
import rockColorUrl from '../assets/textures/geode-color.webp'
import rockNormalUrl from '../assets/textures/geode-normal.webp'
import clayBreakUrl from '../assets/textures/clay-break.webp'
import clayBreakNormalUrl from '../assets/textures/clay-break-normal.webp'
import claySkinUrl from '../assets/textures/clay-skin.webp'
import claySkinNormalUrl from '../assets/textures/clay-skin-normal.webp'
import concreteBreakUrl from '../assets/textures/concrete-break.webp'
import concreteBreakNormalUrl from '../assets/textures/concrete-break-normal.webp'
import concreteSkinUrl from '../assets/textures/concrete-skin.webp'
import concreteSkinNormalUrl from '../assets/textures/concrete-skin-normal.webp'
import ballUrl from '../assets/models/ball.glb?url'
import brickUrl from '../assets/models/brick.glb?url'
import canUrl from '../assets/models/cola-can.glb?url'
import bottleUrl from '../assets/models/plastic-bottle.glb?url'
import shibaUrl from '../assets/models/shiba.glb?url'
import spongeUrl from '../assets/models/sponge.glb?url'
import tileUrl from '../assets/models/ceramic-tile.glb?url'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { clipGeometry } from './clipGeometry'
import type { BottleCapRange } from './workpieceModels'

interface Source {
  readonly url: string
  /** Turns the model's scene into the workpiece frame: Y up, long side along X. */
  readonly transform?: Matrix4
  /** Discards everything below this height, in the transformed model's units. */
  readonly keepAbove?: number
  /** Material of the bottle cap, which stays rigid while the shell deforms. */
  readonly capMaterial?: string
}

const sources: Readonly<Record<string, Source>> = {
  ice: { url: iceUrl },
  disco: { url: discoUrl },
  dolls: { url: dollsUrl },
  geode: { url: geodeUrl },
  piggy: { url: bankUrl },
  chips: { url: chipUrl },
  laptop: { url: laptopUrl },
  concrete: { url: concreteUrl },
  ball: { url: ballUrl },
  brick: { url: brickUrl },
  can: { url: canUrl },
  bottle: { url: bottleUrl, capMaterial: 'Aqua closure' },
  sponge: { url: spongeUrl },
  shiba: { url: shibaUrl },
  tile: {
    url: tileUrl,
    // The model is a stove tile standing on its edge: the painted face points along +Z.
    transform: new Matrix4().set(0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1),
    // Keep the glazed plate and drop the deep hollow flange behind it.
    keepAbove: 27,
  },
}

interface Asset {
  /** Centred on its bounding box. */
  geometry: BufferGeometry
  materials: MeshStandardMaterial[]
  size: Vector3
  pieces?: BufferGeometry[]
}

const assets = new Map<string, Asset>()
const loading = new Map<string, Promise<Asset>>()

export let rockColor: Texture
export let rockNormal: Texture
/** The unbroken surface and fresh breaks of each masonry material. */
export type MasonryMaps = Record<'skinColor' | 'skinNormal' | 'breakColor' | 'breakNormal', Texture>
export const masonryMaps: Record<string, MasonryMaps> = {}
const masonryUrls: Readonly<Record<string, readonly string[]>> = {
  brick: [claySkinUrl, claySkinNormalUrl, clayBreakUrl, clayBreakNormalUrl],
  concrete: [concreteSkinUrl, concreteSkinNormalUrl, concreteBreakUrl, concreteBreakNormalUrl],
}

/** Whether the loaded model's vertex colours carry an alpha, which selects a different shader. */
export function hasVertexAlpha(id: string) {
  return assets.get(id)?.geometry.attributes.color?.itemSize === 4
}

export function hasImportedModel(id: string) {
  return id in sources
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
  return { geometry, materials, pieces, size: new Vector3(width, height, depth) }
}

export function precutPieces(id: 'disco' | 'dolls' | 'geode' | 'piggy') {
  return getAsset(id).pieces!
}

async function loadAsset(loader: GLTFLoader, { url, transform, keepAbove, capMaterial }: Source): Promise<Asset> {
  const { scene } = await loader.loadAsync(url)
  scene.updateMatrixWorld(true)
  if (url === discoUrl) return precutAsset(scene, discoPieces, discoSize, () => true)
  if (url === dollsUrl) return precutAsset(scene, splinters, dollSize, (_, index) => index < outerPieceCount)
  if (url === bankUrl) return precutAsset(scene, bankCells, bankSize, name => name !== 'Break')
  if (url === geodeUrl) return precutAsset(scene, geodeChunks, geodeSize, name => name === 'Rock')
  const parts: BufferGeometry[] = []
  const materials: MeshStandardMaterial[] = []
  let cap: BottleCapRange | undefined
  let vertexCount = 0
  let screenStart: number | undefined
  scene.traverse((object) => {
    if (!(object instanceof Mesh) || !(object.material instanceof MeshStandardMaterial)) return
    let part = object.geometry.clone().applyMatrix4(object.matrixWorld)
    object.geometry.dispose()
    if (transform) part.applyMatrix4(transform)
    // Tangents would not follow the deforming surface; normal maps fall back to derivatives.
    part.deleteAttribute('tangent')
    if (!part.hasAttribute('normal')) part.computeVertexNormals()
    if (keepAbove !== undefined) {
      const kept = clipGeometry(part, [new Plane(new Vector3(0, -1, 0), keepAbove)])
      part.dispose()
      part = kept
    }
    if (url === laptopUrl) {
      // Each GLB assembly becomes a consecutive range of material groups.
      if (object.parent?.parent?.name === 'VCQqxpxkUlzqcJI_62') screenStart ??= parts.length
      // Only the aluminium normal map uses a second UV set. Keep the
      // attribute layout identical across the keyboard and lid meshes.
      for (const name of Object.keys(part.attributes)) {
        if (!['position', 'normal', 'uv', 'uv1'].includes(name)) part.deleteAttribute(name)
      }
      if (!part.hasAttribute('uv1')) part.setAttribute('uv1', part.attributes.uv)
      // The app controls emissive colour for selection. Keep the display
      // image visible through the diffuse map even when unselected.
      if (object.material.emissiveMap) {
        object.material.map = object.material.emissiveMap
        object.material.emissiveMap = null
        object.material.color.set(0xffffff)
        object.material.metalness = 0
      }
    }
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
  if (url === laptopUrl) {
    if (!screenStart) throw new Error('Missing MacBook display assembly')
    geometry.userData.screenStart = screenStart
  }
  if (cap) geometry.userData.bottleCap = cap
  geometry.computeBoundingBox()
  const size = geometry.boundingBox!.getSize(new Vector3())
  geometry.center()
  return { geometry, materials, size }
}

function createLoader() {
  const loader = new GLTFLoader()
  // The tile and Shiba use Sketchfab's legacy diffuse/gloss material, which three.js no longer reads.
  // Keep its diffuse image and represent the glaze with the metallic-roughness model.
  loader.register((parser) => ({
    name: 'KHR_materials_pbrSpecularGlossiness',
    async beforeRoot() {
      for (const material of parser.json.materials ?? []) {
        const legacy = material.extensions?.KHR_materials_pbrSpecularGlossiness
        if (!legacy) continue
        material.pbrMetallicRoughness = {
          baseColorFactor: legacy.diffuseFactor,
          baseColorTexture: legacy.diffuseTexture,
          metallicFactor: 0,
          roughnessFactor: 0.4,
        }
      }
    },
  }))
  return loader
}

export function loadWorkpieceAsset(id: string) {
  let pending = loading.get(id)
  if (!pending) {
    pending = Promise.all([
      loadAsset(createLoader(), sources[id]),
      id === 'geode' && Promise.all([rockColorUrl, rockNormalUrl].map(url =>
        new TextureLoader().loadAsync(url))).then(([color, normal]) => {
        color.colorSpace = SRGBColorSpace
        color.anisotropy = normal.anisotropy = 4
        rockColor = color
        rockNormal = normal
      }),
      id in masonryUrls && Promise.all(masonryUrls[id].map(url =>
        new TextureLoader().loadAsync(url))).then((maps) => {
        for (const map of maps) {
          map.wrapS = map.wrapT = RepeatWrapping
          map.anisotropy = 4
        }
        const [skinColor, skinNormal, breakColor, breakNormal] = maps
        skinColor.colorSpace = breakColor.colorSpace = SRGBColorSpace
        masonryMaps[id] = { skinColor, skinNormal, breakColor, breakNormal }
      }),
    ]).then(([asset]) => {
      assets.set(id, asset)
      return asset
    })
    loading.set(id, pending)
  }
  return pending
}

function getAsset(id: string) {
  const asset = assets.get(id)
  if (!asset) throw new Error(`The ${id} model is unavailable.`)
  return asset
}

/** A copy of the model stretched to fill the box. */
export function importedGeometry(id: string, box: Box3) {
  const { geometry, size } = getAsset(id)
  const target = box.getSize(new Vector3())
  return geometry.clone()
    .scale(target.x / size.x, target.y / size.y, target.z / size.z)
    .translate(...box.getCenter(new Vector3()).toArray())
}

/** The model filling the workpiece's dimensions around its centre. */
export function rigidAssetGeometry(definition: WorkpieceDefinition): BufferGeometry {
  if (definition.stackCount) {
    const parts = stackParts(definition, { position: new Vector3(), orientation: new Quaternion() })
      .map(({ definition, pose }) => rigidAssetGeometry(definition)
        .applyQuaternion(pose.orientation).translate(...pose.position.toArray()))
    const stack = mergeGeometries(parts)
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
