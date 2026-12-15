import { RoundedBox } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import type { Group, Mesh } from 'three'
import type { PressSimulation } from '../simulation/PressSimulation'
import { openPlateY, plateHalfHeight, plateHalfWidth } from '../simulation/rig.mjs'

type Dimensions = [number, number, number]

const paint = { color: '#bd862e', metalness: 0.39, roughness: 0.39 }
const iron = { color: '#354349', metalness: 0.53, roughness: 0.45 }
const steel = { color: '#9aaab0', metalness: 0.67, roughness: 0.33 }
const chrome = { color: '#c4d2d7', metalness: 0.73, roughness: 0.23 }
const black = { color: '#252d30', metalness: 0.26, roughness: 0.57 }

const glandY = 2.19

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
  const rod = useRef<Mesh>(null)

  useFrame(() => {
    const y = simulation.plateY
    if (moving.current) moving.current.position.y = y
    if (rod.current) {
      const bottom = y + plateHalfHeight
      rod.current.position.y = (glandY + bottom) / 2
      rod.current.scale.y = glandY - bottom
    }
  })

  return (
    <group>
      <Block size={[2.8, 0.17, 2.14]} at={[0, -0.56, -0.04]} finish={black} />
      <Block size={[2.58, 0.37, 1.94]} at={[0, -0.32, -0.04]} />
      <Block size={[plateHalfWidth * 2, 0.2, 2]} at={[0, -0.1, 0]} finish={steel} radius={0.018} />
      <Block size={[1.94, 0.046, 0.025]} at={[0, -0.125, 1.004]} finish={chrome} radius={0.006} />
      <Block size={[0.99, 0.09, 0.023]} at={[0, -0.34, 0.941]} finish={black} radius={0.006} />
      {Array.from({ length: 10 }, (_, i) => (
        <mesh key={i} position={[-0.405 + i * 0.09, -0.34, 0.954]} rotation={[0, 0, -0.48]}>
          <planeGeometry args={[0.035, 0.072]} />
          <meshStandardMaterial {...paint} />
        </mesh>
      ))}

      {[-1, 1].map((side) => (
        <group key={side} position={[side * 1.19, 0, -0.23]}>
          <Block size={[0.3, 2.67, 0.49]} at={[0, 1.15, 0]} finish={paint} />
          <Block size={[0.165, 2.16, 0.04]} at={[0, 1.15, 0.25]} radius={0.008} />
          <Block size={[0.027, 2.12, 0.014]} at={[-0.046, 1.15, 0.276]} finish={steel} radius={0.004} />
          <Block size={[0.39, 0.16, 0.62]} at={[0, 0.05, 0]} />
          <Block size={[0.39, 0.15, 0.57]} at={[0, 2.36, 0]} />
          {Array.from({ length: 11 }, (_, i) => (
            <Block key={i} size={[i % 5 === 0 ? 0.067 : 0.037, 0.012, 0.009]}
              at={[0.029, 0.29 + i * 0.17, 0.276]} finish={steel} radius={0.002} />
          ))}
        </group>
      ))}

      <Block size={[2.78, 0.33, 0.68]} at={[0, 2.54, -0.17]} finish={paint} />
      <Block size={[2.49, 0.06, 0.71]} at={[0, 2.352, -0.17]} />
      <Block size={[1.42, 0.102, 0.035]} at={[0, 2.54, 0.175]} finish={black} radius={0.009} />
      {[-1, 1].map((side) => (
        <group key={side}>
          <Cylinder radius={0.046} length={0.035} at={[side * 1.14, 2.54, 0.18]} finish={steel}
            segments={6} rotation={[Math.PI / 2, 0, 0]} />
          <Cylinder radius={0.046} length={0.03} at={[side * 1.08, -0.34, 0.943]} finish={steel}
            segments={6} rotation={[Math.PI / 2, 0, 0]} />
        </group>
      ))}
      <Cylinder radius={0.238} length={0.36} at={[0, 2.39, 0]} />
      <Cylinder radius={0.267} length={0.088} at={[0, 2.226, 0]} finish={steel} />
      <Cylinder radius={0.31} length={0.071} at={[0, 2.732, 0]} />
      <Cylinder radius={0.203} length={0.157} at={[0, 2.837, 0]} finish={steel} />
      <Cylinder radius={0.21} length={0.047} at={[0, 2.93, 0]} />
      <Cylinder radius={0.073} length={0.29} at={[0.25, 2.848, 0]}
        finish={black} rotation={[0, 0, Math.PI / 2]} />
      <mesh ref={rod} castShadow receiveShadow>
        <cylinderGeometry args={[0.138, 0.138, 1, 40]} />
        <meshStandardMaterial {...chrome} />
      </mesh>

      <group ref={moving} position={[0, openPlateY, 0]}>
        {[-1, 1].map((side) => (
          <Block key={side} size={[0.27, 0.22, 0.37]} at={[side * 1.11, 0.035, -0.22]} />
        ))}
        <Block size={[2.34, 0.12, 0.4]} at={[0, 0.09, -0.22]} />
        <Cylinder radius={0.207} length={0.075} at={[0, 0.12, 0]} finish={steel} />
        <Block size={[plateHalfWidth * 2, plateHalfHeight * 2, 2]} finish={steel} radius={0.02} />
        <Block size={[1.89, 0.039, 0.026]} at={[0, 0.008, 1.004]} finish={paint} radius={0.005} />
      </group>
    </group>
  )
}
