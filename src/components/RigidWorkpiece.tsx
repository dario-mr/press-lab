import type { RigidBody } from '@dimforge/rapier3d-compat'
import { useFrame } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { BackSide, MeshStandardMaterial, type BufferGeometry, type Mesh } from 'three'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { RigidFragment } from '../objects/fracturePhysics'
import type { WorkpieceAppearance, WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { fragmentDisplayGeometry } from './fragmentGeometry'
import { applyWorkpieceFinish } from './workpieceFinish'
import { materialLayers, rigidDisplayGeometry, workpieceMaterial } from './workpieceVisual'

// Keep CPU templates for the two authored fracture patterns. Each object owns
// its cloned buffers, so removing one never disposes another object's GPU data.
const templates = new WeakMap<WorkpieceDefinition, BufferGeometry[]>()

function fracturePieces(definition: WorkpieceDefinition, capMaterial: number) {
  const base = definition.size?.definition ?? definition
  if (base.representation !== 'rigid' || !base.fracturePattern) return
  let pieces = templates.get(base)
  if (!pieces) {
    const geometry = rigidDisplayGeometry(base)
    const model = geometry.index ? geometry.toNonIndexed() : geometry
    try {
      pieces = base.fracturePattern.map((fragment) =>
        fragmentDisplayGeometry(model, fragment, base.dimensions, capMaterial))
      templates.set(base, pieces)
    } finally {
      if (model !== geometry) model.dispose()
      geometry.dispose()
    }
  }
  const scale = definition.size?.factor ?? 1
  return pieces.map((template) => {
    const piece = template.clone()
    if (scale !== 1) {
      piece.scale(scale, scale, scale)
      const rest = piece.attributes.restPosition.array
      for (let i = 0; i < rest.length; i++) rest[i] *= scale
    }
    return piece
  })
}

function BodyMesh({ body, active, hold, geometry, children }: {
  body: RigidBody
  active: () => boolean
  /** Keeps the mesh visible at its last pose after the body stops being active. */
  hold?: () => boolean
  geometry?: BufferGeometry
  children: ReactNode
}) {
  const mesh = useRef<Mesh>(null)
  useFrame(() => {
    if (!mesh.current) return
    const live = active()
    mesh.current.visible = live || Boolean(hold?.())
    if (!live) return

    const position = body.translation()
    const orientation = body.rotation()
    mesh.current.position.set(position.x, position.y, position.z)
    mesh.current.quaternion.set(orientation.x, orientation.y, orientation.z, orientation.w)
  })
  return <mesh ref={mesh} geometry={geometry} castShadow receiveShadow>{children}</mesh>
}

function FragmentMesh({ fragment, workpiece, geometry, material }: {
  fragment: RigidFragment
  workpiece: WorkpieceInstance
  geometry: BufferGeometry
  material: MeshStandardMaterial[]
}) {
  return (
    <BodyMesh body={fragment.body} active={() => workpiece.lifecycle === 'fractured'} geometry={geometry}>
      <primitive attach="material" object={material} />
    </BodyMesh>
  )
}

export function RigidWorkpiece({ workpiece, appearance, selected }: {
  workpiece: WorkpieceInstance
  appearance: WorkpieceAppearance
  selected: boolean
}) {
  const definition = workpiece.definition
  const fragments = workpiece.fragments
  const geometry = useMemo(() => rigidDisplayGeometry(definition), [definition])
  const material = useMemo(() => workpieceMaterial(definition), [definition])
  const pattern = definition.representation === 'rigid' ? definition.fracturePattern : undefined
  const fragmentMaterial = useMemo(() => {
    if (!pattern) return
    const broken = new MeshStandardMaterial({
      color: appearance.fractureColor ?? appearance.color, metalness: 0, roughness: 0.93, emissive: '#ffc76d',
    })
    applyWorkpieceFinish(broken, definition, true)
    return [...materialLayers(workpieceMaterial(definition)), broken]
  }, [pattern, definition, appearance])
  // Cut the pieces up front: doing it at the moment of fracture stalls the frame that should show them.
  const pieces = useMemo(() => fragmentMaterial && fracturePieces(definition, fragmentMaterial.length - 1),
    [fragmentMaterial, definition])
  const fragmentsShown = useRef(false)
  const showingFragments = Boolean(fragments && pieces && fragmentMaterial)
  useLayoutEffect(() => { fragmentsShown.current = showingFragments }, [showingFragments])
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => { for (const layer of materialLayers(material)) layer.dispose() }, [material])
  useEffect(() => () => { for (const layer of fragmentMaterial ?? []) layer.dispose() }, [fragmentMaterial])
  useEffect(() => () => { for (const piece of pieces ?? []) piece.dispose() }, [pieces])
  useEffect(() => {
    for (const layer of fragmentMaterial ?? []) layer.emissiveIntensity = selected ? 0.21 : 0
  }, [fragmentMaterial, selected])

  if (fragments && pieces && fragmentMaterial) {
    return fragments.map((fragment, index) => (
      <FragmentMesh key={index} fragment={fragment} workpiece={workpiece} geometry={pieces[index]} material={fragmentMaterial} />
    ))
  }
  const physics = workpiece.physics
  if (physics?.kind !== 'rigid') return null

  return (
    <BodyMesh body={physics.body} active={() => workpiece.lifecycle === 'active'}
      hold={() => workpiece.lifecycle === 'fractured' && !fragmentsShown.current} geometry={geometry}>
      <primitive attach="material" object={material} />
      {selected && <mesh raycast={() => null} geometry={geometry} scale={1.028}>
        <meshBasicMaterial color="#ffca52" side={BackSide} toneMapped={false} />
      </mesh>}
    </BodyMesh>
  )
}
