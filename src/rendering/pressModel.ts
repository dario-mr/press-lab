import { Mesh, type BufferGeometry, type MeshStandardMaterial, type Object3D } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import pressUrl from '../assets/models/press.glb?url'
import type { BedFixture } from '../simulation/bedFixtures'
import type { PressHead } from '../simulation/pressHeads'
import { mirrorBed } from './bedMirror'

type PressPart = 'frame' | 'bed' | 'ram' | 'needle' | PressHead | Exclude<BedFixture, 'none'>

let loading: Promise<Record<PressPart, Object3D>> | undefined

/** The press from scripts/preview/press.py: one node per part that moves or swaps, named after it. */
export function loadPress() {
  return loading ??= new GLTFLoader().loadAsync(pressUrl).then(({ scene }) => {
    scene.traverse(part => {
      if (!(part instanceof Mesh)) return
      const material: MeshStandardMaterial = part.material
      part.castShadow = part.receiveShadow = !material.transparent
      // The exporter leaves occlusion in the unused channel of this map.
      material.aoMap = material.roughnessMap
      for (const map of [material.map, material.roughnessMap, material.normalMap]) if (map) map.anisotropy = 8
    })
    const parts = Object.fromEntries(scene.children.map(part => [part.name, part])) as Record<PressPart, Object3D>
    const bed = parts.bed as Mesh<BufferGeometry, MeshStandardMaterial>
    bed.material = bed.material.clone() // the platen shares it
    mirrorBed(bed)
    return parts
  })
}
