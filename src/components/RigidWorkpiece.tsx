import type { RigidBody } from '@dimforge/rapier3d-compat'
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { BufferAttribute, BufferGeometry, Color, type Mesh } from 'three'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import { fragmentHullScale } from '../objects/brickFracture'
import type { RigidFragment } from '../objects/fracturePhysics'
import type { WorkpieceAppearance } from '../objects/workpieceDefinitions'

type Pick = (event: ThreeEvent<MouseEvent>) => void

function BodyMesh({ body, active, geometry, pick, children }: {
  body: RigidBody
  active: () => boolean
  geometry?: BufferGeometry
  pick?: Pick
  children: ReactNode
}) {
  const mesh = useRef<Mesh>(null)
  useFrame(() => {
    if (!mesh.current) return
    mesh.current.visible = active()
    if (!mesh.current.visible) return

    const position = body.translation()
    const orientation = body.rotation()
    mesh.current.position.set(position.x, position.y, position.z)
    mesh.current.quaternion.set(orientation.x, orientation.y, orientation.z, orientation.w)
  })
  return <mesh ref={mesh} geometry={geometry} onClick={pick} castShadow receiveShadow>{children}</mesh>
}

function FragmentMesh({ fragment, workpiece, appearance, selected, pick }: {
  fragment: RigidFragment
  workpiece: WorkpieceInstance
  appearance: WorkpieceAppearance
  selected: boolean
  pick?: Pick
}) {
  const geometry = useMemo(() => {
    const { vertices, indices, exteriorIndexCount } = fragment.geometry
    const mesh = new BufferGeometry()
    const positions = new Float32Array(indices.length * 3)
    const colors = new Float32Array(positions.length)
    const exterior = new Color(appearance.color)
    const interior = new Color(appearance.fractureColor ?? appearance.color)
    for (let i = 0; i < indices.length; i++) {
      const offset = indices[i] * 3
      positions[i * 3] = vertices[offset] * fragmentHullScale
      positions[i * 3 + 1] = vertices[offset + 1] * fragmentHullScale
      positions[i * 3 + 2] = vertices[offset + 2] * fragmentHullScale
      const color = i < exteriorIndexCount ? exterior : interior
      color.toArray(colors, i * 3)
    }
    mesh.setAttribute('position', new BufferAttribute(positions, 3))
    mesh.setAttribute('color', new BufferAttribute(colors, 3))
    mesh.computeVertexNormals()
    return mesh
  }, [fragment.geometry, appearance])
  useEffect(() => () => geometry.dispose(), [geometry])

  return (
    <BodyMesh body={fragment.body} active={() => workpiece.lifecycle === 'fractured'} geometry={geometry} pick={pick}>
      <meshStandardMaterial vertexColors emissive="#ffc76d" emissiveIntensity={selected ? 0.21 : 0} metalness={appearance.metalness} roughness={appearance.roughness} />
    </BodyMesh>
  )
}

export function RigidWorkpiece({ workpiece, appearance, selected, pick }: {
  workpiece: WorkpieceInstance
  appearance: WorkpieceAppearance
  selected: boolean
  pick?: Pick
}) {
  const fragments = workpiece.fragments
  if (fragments) {
    return fragments.map((fragment, index) => (
      <FragmentMesh key={index} fragment={fragment} workpiece={workpiece} appearance={appearance} selected={selected} pick={pick} />
    ))
  }
  const physics = workpiece.physics
  if (physics?.kind !== 'rigid') return null

  const { width, height, depth } = workpiece.definition.dimensions
  return (
    <BodyMesh body={physics.body} active={() => workpiece.lifecycle === 'active'} pick={pick}>
      <boxGeometry args={[width, height, depth]} />
      <meshStandardMaterial
        color={appearance.color} emissive="#ffc76d" emissiveIntensity={selected ? 0.21 : 0} metalness={appearance.metalness} roughness={appearance.roughness}
      />
    </BodyMesh>
  )
}
