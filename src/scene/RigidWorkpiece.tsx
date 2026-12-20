import type { RigidBody } from '@dimforge/rapier3d-compat'
import { useFrame } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { BackSide, MeshStandardMaterial, type BufferGeometry, type Mesh } from 'three'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { WorkpieceAppearance } from '../objects/workpieceDefinitions'
import { dentFruit } from '../rendering/fruitDent'
import { fragmentBatches } from '../rendering/fractureDisplay'
import { applyWorkpieceFinish } from '../rendering/workpieceFinish'
import { materialLayers, rigidDisplayGeometry, workpieceMaterial } from '../rendering/workpieceVisual'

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

export function RigidWorkpiece({ workpiece, appearance, selected }: {
  workpiece: WorkpieceInstance
  appearance: WorkpieceAppearance
  selected: boolean
}) {
  const { definition, fractureDefinition } = workpiece
  const fragments = workpiece.fragments
  const geometry = useMemo(() => rigidDisplayGeometry(definition), [definition, workpiece])
  const material = useMemo(() => workpieceMaterial(definition), [definition])
  const pattern = fractureDefinition.representation === 'rigid' ? fractureDefinition.fracturePattern : undefined
  const fragmentMaterial = useMemo(() => {
    if (!pattern) return
    const broken = new MeshStandardMaterial({
      color: appearance.fractureColor ?? appearance.color, metalness: 0, roughness: 0.93, emissive: '#ffc76d',
    })
    if (definition.id === 'glass') broken.setValues({ color: appearance.color, roughness: 0.19 })
    else applyWorkpieceFinish(broken, definition, true)
    return [...materialLayers(workpieceMaterial(definition)), broken]
  }, [pattern, definition, appearance])
  // Build the batch once the physics step has resolved the contact geometry.
  const display = useMemo(() => fragmentMaterial && fragmentBatches(fractureDefinition, fragmentMaterial),
    [fragmentMaterial, fractureDefinition])
  const lastDent = useRef<{ geometry: BufferGeometry, height: number } | undefined>(undefined)
  useFrame(() => {
    const contact = workpiece.rindContact
    const height = workpiece.height
    if (contact && height && (lastDent.current?.geometry !== geometry || lastDent.current.height !== height)) {
      dentFruit(geometry, contact, definition.dimensions.height / 2, height, definition.size?.factor ?? 1)
      lastDent.current = { geometry, height }
    }
    if (workpiece.fragments && fractureDefinition === workpiece.fractureDefinition) display?.update(workpiece.fragments)
  })
  const fragmentsShown = useRef(false)
  const showingFragments = Boolean(fragments && display)
  useLayoutEffect(() => { fragmentsShown.current = showingFragments }, [showingFragments])
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => { for (const layer of materialLayers(material)) layer.dispose() }, [material])
  useEffect(() => () => { for (const layer of fragmentMaterial ?? []) layer.dispose() }, [fragmentMaterial])
  useEffect(() => () => {
    display?.dispose()
  }, [display])
  useEffect(() => {
    for (const layer of fragmentMaterial ?? []) layer.emissiveIntensity = selected ? 0.21 : 0
  }, [fragmentMaterial, selected])

  if (fragments && display) return <primitive object={display.group} />
  const physics = workpiece.physics
  if (physics?.kind !== 'rigid') return null

  return (
    <BodyMesh body={physics.body} active={() => workpiece.lifecycle === 'active'}
      hold={() => workpiece.lifecycle === 'fractured' && !fragmentsShown.current} geometry={geometry}>
      <primitive attach="material" object={material} />
      {selected && <mesh userData={{ outline: true }} raycast={() => null} geometry={definition.id === 'crate' ? undefined : geometry} scale={1.028}>
        {definition.id === 'crate' && <boxGeometry args={[definition.dimensions.width, definition.dimensions.height, definition.dimensions.depth]} />}
        <meshBasicMaterial color="#ffca52" side={BackSide} toneMapped={false} />
      </mesh>}
    </BodyMesh>
  )
}
