import { surfaceNoise } from './surfaceNoise'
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
    const steel = new Set<MeshStandardMaterial>()
    scene.traverse(part => {
      if (part instanceof Mesh && part.material.name === 'Steel') steel.add(part.material)
    })
    for (const material of steel) brushSteel(material)
    return parts
  })
}

// Cut along the length of the plate. Local coordinates keep the machining
// attached to the tool as it travels. Fade fine cuts before they alias.
function brushSteel(material: MeshStandardMaterial) {
  const previous = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => 'brushed-' + key
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    shader.vertexShader = 'varying vec3 steelAt;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      steelAt = position;
    `)
    shader.fragmentShader = 'varying vec3 steelAt;\n' + surfaceNoise + shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      vec3 across = steelAt * vec3(3.0, 340.0, 340.0);
      float fine = 1.0 - smoothstep(0.6, 2.2, length(fwidth(across)));
      float cuts = (grain(across) - 0.5) * fine;
      float wear = grain(steelAt * vec3(2.0, 35.0, 35.0)) - 0.5;
      float oil = grain(steelAt * 6.0) - 0.5;
      roughnessFactor = clamp(roughnessFactor + cuts * 0.115 + wear * 0.045 + oil * 0.055, 0.12, 0.85);
      diffuseColor.rgb *= 0.96 + cuts * 0.18 + wear * 0.05;
    `)
  }
}
