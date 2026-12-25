import { RoundedBox } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import { ExtrudeGeometry, Path, Shape, type Group, type Mesh, type MeshStandardMaterial } from 'three'
import { bedReflection } from '../rendering/bedMirror'
import { surfaceNoise } from '../rendering/surfaceNoise'
import { bedFixtures, spikePositions } from '../simulation/bedFixtures'
import { pressHeads, ramRadius } from '../simulation/pressHeads'
import type { PressSimulation } from '../simulation/PressSimulation'
import { columnX, openPlateY, plateHalfHeight, plateHalfWidth, pressFrame } from '../simulation/rig.mjs'

type Dimensions = [number, number, number]

// The bevel normals identify exposed edges without hard-coded part dimensions.
const wornEnamel: MeshStandardMaterial['onBeforeCompile'] = shader => {
  const varyings = 'varying vec3 enamelPosition; varying vec3 enamelNormal;\n'
  shader.vertexShader = varyings + shader.vertexShader.replace('#include <begin_vertex>', `
    #include <begin_vertex>
    enamelPosition = position + modelMatrix[3].xyz;
    enamelNormal = normal;
  `)
  shader.fragmentShader = varyings + surfaceNoise + shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
    #include <roughnessmap_fragment>
    vec3 n = abs(normalize(enamelNormal));
    float bevel = smoothstep(0.005, 0.12, 1.0 - max(max(n.x, n.y), n.z));
    float scuff = grain(enamelPosition * 28.0);
    float fleck = grain(enamelPosition * 113.0);
    float chip = smoothstep(0.72, 0.82, scuff * 0.6 + fleck * 0.4 + bevel * 0.18);
    chip *= 1.0 - smoothstep(0.006, 0.016, length(fwidth(enamelPosition)));
    diffuseColor.rgb *= 0.95 + 0.1 * scuff;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.105, 0.12, 0.13), chip);
    roughnessFactor += 0.11 * (fleck - 0.5) + 0.12 * chip;
  `)
}
const paint = { color: '#bd862e', metalness: 0.39, roughness: 0.39, onBeforeCompile: wornEnamel }
const iron = { color: '#354349', metalness: 0.53, roughness: 0.45 }
// Machine marks run along the bed and platen. Local coordinates keep
// the grain attached to the steel throughout the stroke.
const brushSteel: MeshStandardMaterial['onBeforeCompile'] = (shader) => {
  shader.vertexShader = 'varying vec3 steelPosition;\n' + shader.vertexShader.replace(
    '#include <begin_vertex>', '#include <begin_vertex>\nsteelPosition = position;')
  shader.fragmentShader = 'varying vec3 steelPosition;\n' + surfaceNoise + shader.fragmentShader.replace(
    '#include <roughnessmap_fragment>', `
    #include <roughnessmap_fragment>
    float across = steelPosition.y + steelPosition.z;
    float brush = sin(across * 420.0 + sin(across * 97.0) + steelPosition.x * 2.0);
    brush *= 1.0 - smoothstep(0.004, 0.014, fwidth(across));
    float polish = 1.0 - smoothstep(0.12, 0.86, length(steelPosition.xz));
    vec3 scratchUV = vec3(steelPosition.x * 6.0, steelPosition.y * 88.0,
      (steelPosition.z + steelPosition.x * 0.22) * 145.0);
    float score = smoothstep(0.73, 0.9, grain(scratchUV)) * polish;
    score *= 1.0 - smoothstep(0.6, 1.5, length(fwidth(scratchUV)));
    roughnessFactor += 0.055 * brush + 0.22 * score - 0.065 * polish;
    diffuseColor.rgb *= 1.0 + 0.045 * brush - 0.26 * score;
  `)
}
const metal = { color: '#9aaab0', metalness: 0.8, roughness: 0.32 }
const steel = { ...metal, onBeforeCompile: brushSteel }
const bedHalfHeight = 0.1
const reflectObjects = bedReflection(bedHalfHeight)
const bedSteel: typeof steel = { ...metal, onBeforeCompile: (shader, renderer) => {
  brushSteel(shader, renderer)
  reflectObjects(shader, renderer)
} }
const screwMetal = { ...metal, metalness: 0.9, roughness: 0.24, envMapIntensity: 1.8 }
const chrome = { color: '#c4d2d7', metalness: 0.94, roughness: 0.16 }
const black = { color: '#252d30', metalness: 0.26, roughness: 0.57 }

// The cylinder's flange and gland sit high enough to clear the flat plate's carriage when fully open.
const glandY = 2.27
const { plinth, base, column, collar, crossbeam } = pressFrame
const [crossbeamWidth, , crossbeamDepth] = crossbeam.size
const crossbeamFront = crossbeamDepth / 2
const plateDepth = base.size[2]

const { point, wedge, cylinder } = pressHeads
const wedgeGeometry = new ExtrudeGeometry(
  new Shape().moveTo(-wedge.halfWidth, wedge.length).lineTo(0, 0).lineTo(wedge.halfWidth, wedge.length).closePath(),
  { depth: wedge.halfLength * 2, bevelEnabled: false },
).translate(0, -plateHalfHeight, -wedge.halfLength)

function Block({ size, at = [0, 0, 0], finish = iron, radius = 0.025 }: {
  size: Dimensions
  at?: Dimensions
  finish?: typeof iron
  radius?: number
}) {
  return (
    <RoundedBox args={size} position={at} radius={radius} smoothness={2} castShadow receiveShadow>
      <meshStandardMaterial {...finish} />
    </RoundedBox>
  )
}

function Cylinder({ radius, length, at, finish = iron, rotation = [0, 0, 0], segments = 32 }: {
  radius: number
  length: number
  at: Dimensions
  finish?: typeof iron
  rotation?: Dimensions
  segments?: number
}) {
  return (
    <mesh position={at} rotation={rotation} castShadow receiveShadow>
      <cylinderGeometry args={[radius, radius, length, segments]} />
      <meshStandardMaterial {...finish} />
    </mesh>
  )
}

export function HydraulicPress({ simulation }: { simulation: PressSimulation }) {
  const moving = useRef<Group>(null)
  const platen = useRef<Group>(null)
  const heads = useRef<Group>(null)
  const rod = useRef<Mesh>(null)

  useFrame(() => {
    const y = simulation.plateY
    const { head, headDepth } = simulation.press
    if (moving.current) moving.current.position.y = y
    if (platen.current) platen.current.visible = head === 'flat'
    for (const mesh of heads.current?.children ?? []) mesh.visible = mesh.name === head
    if (rod.current) {
      const bottom = y + headDepth + plateHalfHeight
      rod.current.position.y = (glandY + bottom) / 2
      rod.current.scale.y = glandY - bottom
    }
  })

  return (
    <group>
      <Block {...plinth} finish={black} />
      <Block {...base} />
      <Block size={[plateHalfWidth * 2, bedHalfHeight * 2, plateDepth]} at={[0, -bedHalfHeight, 0]} finish={bedSteel} radius={0.018} />

      {[-1, 1].map((side) => (
        <group key={side} position={[side * columnX, 0, 0]}>
          <Block {...column} finish={paint} />
          <Block size={[0.165, 2.26, 0.04]} at={[0, 1.1, 0.25]} radius={0.008} />
          <Block size={[0.027, 2.24, 0.014]} at={[-0.046, 1.09, 0.276]} finish={steel} radius={0.004} />
          <Block {...collar} />
          <Block size={[0.39, 0.15, 0.57]} at={[0, 2.36, 0]} />
          {Array.from({ length: 11 }, (_, i) => (
            <Block key={i} size={[i % 5 === 0 ? 0.067 : 0.037, 0.012, 0.009]}
              at={[0.029, 0.29 + i * 0.17, 0.276]} finish={steel} radius={0.002} />
          ))}
        </group>
      ))}

      <Block {...crossbeam} finish={paint} />
      <Block size={[crossbeamWidth, 0.06, crossbeamDepth]} at={[0, 2.352, 0]} />
      {[-1, 1].map((side) => (
        <group key={side}>
          <Cylinder radius={0.074} length={0.012} at={[side * 1.14, 2.54, crossbeamFront + 0.004]} finish={iron}
            rotation={[Math.PI / 2, 0, 0]} />
          <Cylinder radius={0.046} length={0.035} at={[side * 1.14, 2.54, crossbeamFront + 0.01]} finish={screwMetal}
            segments={6} rotation={[Math.PI / 2, 0, 0]} />
          <Cylinder radius={0.046} length={0.03} at={[side * 1.08, -0.34, plateDepth / 2 + 0.013]} finish={screwMetal}
            segments={6} rotation={[Math.PI / 2, 0, 0]} />
        </group>
      ))}
      <Cylinder radius={0.238} length={0.36} at={[0, 2.47, 0]} />
      <Cylinder radius={0.267} length={0.088} at={[0, glandY + 0.036, 0]} finish={steel} />
      <Cylinder radius={0.18} length={0.028} at={[0, glandY - 0.016, 0]} finish={black} />
      <mesh ref={rod} castShadow receiveShadow>
        <cylinderGeometry args={[ramRadius, ramRadius, 1, 40]} />
        <meshStandardMaterial {...chrome} />
      </mesh>

      <group ref={moving} position={[0, openPlateY, 0]}>
        {/* The flat plate comes with its carriage; any other head replaces both on the ram's end. */}
        <group ref={platen}>
          {[-1, 1].map((side) => (
            <Block key={side} size={[0.27, 0.22, 0.37]} at={[side * 1.11, 0.035, 0]} />
          ))}
          <Block size={[2.34, 0.12, 0.45]} at={[0, 0.09, 0]} />
          <Cylinder radius={0.207} length={0.075} at={[0, 0.12, 0]} finish={steel} />
          <Block size={[plateHalfWidth * 2, plateHalfHeight * 2, plateDepth]} finish={steel} radius={0.02} />
        </group>
        {/* Each head matches its collider in pressHeads, from its tip up to the ram. */}
        <group ref={heads}>
          <mesh name="point" visible={false} position={[0, point.length / 2 - plateHalfHeight, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[point.radius, 0, point.length, 48]} />
            <meshStandardMaterial {...chrome} />
          </mesh>
          <mesh name="wedge" visible={false} geometry={wedgeGeometry} castShadow receiveShadow>
            <meshStandardMaterial {...chrome} />
          </mesh>
          <group name="cylinder" visible={false}>
            <Cylinder radius={cylinder.radius} length={cylinder.length} at={[0, cylinder.length / 2 - plateHalfHeight, 0]}
              finish={chrome} segments={40} />
          </group>
        </group>
      </group>
    </group>
  )
}

const { vblock, ring, spikes } = bedFixtures
const vblockGeometry = new ExtrudeGeometry(
  new Shape().moveTo(-vblock.halfWidth, 0).lineTo(vblock.halfWidth, 0).lineTo(vblock.halfWidth, vblock.top)
    .lineTo(vblock.grooveHalfWidth, vblock.top).lineTo(0, vblock.top - vblock.grooveHalfWidth)
    .lineTo(-vblock.grooveHalfWidth, vblock.top).lineTo(-vblock.halfWidth, vblock.top).closePath(),
  { depth: vblock.halfLength * 2, bevelEnabled: false },
).translate(0, 0, -vblock.halfLength)
const ringShape = new Shape().absarc(0, 0, ring.halfWidth, 0, Math.PI * 2)
ringShape.holes.push(new Path().absarc(0, 0, ring.inner, 0, Math.PI * 2))
// Extruded along Z, then stood up so the ring lies flat on the bed.
const ringGeometry = new ExtrudeGeometry(ringShape, { depth: ring.top, bevelEnabled: false, curveSegments: 48 })
  .rotateX(-Math.PI / 2)
const spikeHeight = spikes.top - spikes.base

/** Each fixture matches its collider in bedFixtures, standing on the bed. */
export function BedFixture({ simulation }: { simulation: PressSimulation }) {
  const fixtures = useRef<Group>(null)

  useFrame(() => {
    for (const fixture of fixtures.current?.children ?? []) fixture.visible = fixture.name === simulation.press.fixture
  })

  return (
    <group ref={fixtures}>
      <mesh name="vblock" visible={false} geometry={vblockGeometry} castShadow receiveShadow>
        <meshStandardMaterial {...steel} />
      </mesh>
      <mesh name="ring" visible={false} geometry={ringGeometry} castShadow receiveShadow>
        <meshStandardMaterial {...steel} />
      </mesh>
      <group name="spikes" visible={false}>
        <Block size={[spikes.halfWidth * 2, spikes.base, spikes.halfLength * 2]} at={[0, spikes.base / 2, 0]} radius={0.01} />
        {spikePositions().map(([x, z]) => (
          <mesh key={`${x} ${z}`} position={[x, spikes.base + spikeHeight / 2, z]} castShadow receiveShadow>
            <cylinderGeometry args={[0, spikes.radius, spikeHeight, 20]} />
            <meshStandardMaterial {...chrome} />
          </mesh>
        ))}
      </group>
    </group>
  )
}
