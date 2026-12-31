import { surfaceNoise } from './surfaceNoise'
import { BufferAttribute, MathUtils, Mesh, type BufferGeometry, type MeshStandardMaterial, type Object3D } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import pressUrl from '../assets/models/press.glb?url'
import type { BedFixture } from '../simulation/bedFixtures'
import { ambientShade } from './ambientLight'
import type { PressHead } from '../simulation/pressHeads'
import { mirrorBed, mirrorPlaten } from './bedMirror'

type PressPart = 'frame' | 'bed' | 'ram' | 'needle' | PressHead | Exclude<BedFixture, 'none'>

let loading: Promise<Record<PressPart, Object3D> & { deflect: ReturnType<typeof frameMotion> }> | undefined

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
    parts.flat.traverse(part => {
      if (part instanceof Mesh && part.material.name === 'Steel') {
        part.material = part.material.clone()
        mirrorPlaten(part.material)
      }
    })
    const materials = new Set<MeshStandardMaterial>()
    scene.traverse(part => {
      if (part instanceof Mesh) materials.add(part.material)
    })
    for (const material of materials) {
      if (material.name === 'Steel') brushSteel(material)
      if (material !== bed.material) receiveAmbient(material)
    }
    return { ...parts, deflect: frameMotion(parts.frame, parts.needle) }
  })
}

function receiveAmbient(material: MeshStandardMaterial) {
  const previous = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => 'ambient-' + key
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    ambientShade(shader, material.aoMap ? 'ambientOcclusion' : undefined)
  }
}

// Cut along the length of each face: X, or Z on the ends, as the baked marks run. Local coordinates keep the machining
// attached to the tool as it travels. Fade fine cuts before they alias.
function brushSteel(material: MeshStandardMaterial) {
  const previous = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => 'brushed-' + key
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    shader.vertexShader = 'varying vec3 steelAt, steelNormal;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      steelAt = position;
      steelNormal = normal;
    `)
    shader.fragmentShader = 'varying vec3 steelAt, steelNormal;\n' + surfaceNoise + shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      vec3 along = abs(steelNormal.x) > 0.7 ? steelAt.zyx : steelAt;
      vec3 across = along * vec3(3.0, 340.0, 340.0);
      float fine = 1.0 - smoothstep(0.6, 2.2, length(fwidth(across)));
      float cuts = (grain(across) - 0.5) * fine;
      float wear = grain(along * vec3(2.0, 35.0, 35.0)) - 0.5;
      float oil = grain(steelAt * 6.0) - 0.5;
      roughnessFactor = clamp(roughnessFactor + cuts * 0.115 + wear * 0.045 + oil * 0.055, 0.12, 0.85);
      diffuseColor.rgb *= 0.96 + cuts * 0.18 + wear * 0.05;
    `)
  }
}

// The crown bows upwards between the posts. The gauge and cylinder follow its
// middle as one rigid unit. Relative morphs also reach the depth and shadow passes.
function frameMotion(frame: Object3D, needle: Object3D) {
  const lift = 0.008
  const rest = needle.position.y
  const weights: number[][] = []
  frame.traverse(part => {
    if (!(part instanceof Mesh)) return
    const geometry: BufferGeometry = part.geometry
    const points = geometry.getAttribute('position')
    const bend = new BufferAttribute(new Float32Array(points.count * 3), 3)
    const hose = new BufferAttribute(new Float32Array(points.count * 3), 3)
    for (let i = 0; i < points.count; i++) {
      const x = points.getX(i), y = points.getY(i), z = points.getZ(i)
      const span = 1 - MathUtils.smoothstep(Math.abs(x), 0.42, 1.19)
      bend.setY(i, lift * span * MathUtils.smoothstep(y, 1.9, 2.4))
      // Only the two flexible lines on the Machine mesh cross these volumes.
      // Ramp to zero at the crimped ferrules and where they turn behind the post.
      if (part.material.name !== 'Machine' || x < 0.4) continue
      if (y > 2.89) {
        const crown = MathUtils.smoothstep(x, 0.44, 0.8) * (1 - MathUtils.smoothstep(x, 0.8, 1.09))
        hose.setXYZ(i, 0.012 * crown, 0.042 * crown, -0.02 * crown)
      } else if (z < -0.34 && x > 1 && y > 0) {
        const bow = Math.sin(Math.PI * Math.min(y / 2.65, 1)) ** 2
        hose.setXYZ(i, 0.024 * bow, 0, -0.033 * bow)
      }
    }
    geometry.morphTargetsRelative = true
    geometry.morphAttributes.position = [bend, hose]
    part.updateMorphTargets()
    weights.push(part.morphTargetInfluences!)
  })
  return (flex: number, pressure: number) => {
    needle.position.y = rest + lift * flex
    for (const pair of weights) {
      pair[0] = flex
      pair[1] = pressure
    }
  }
}
