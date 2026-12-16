import { TransformControls } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { BufferAttribute, BufferGeometry, DoubleSide, Group } from 'three'
import type { WorkpiecePose } from '../objects/workpieceDefinitions'
import type { PlacementEdit } from './PlacementControls'

export function PlacementPreview({ edit, valid, update }: {
  edit: PlacementEdit
  valid: boolean
  update: (pose: WorkpiecePose) => void
}) {
  const [group] = useState(() => new Group())
  const controls = useRef<ComponentRef<typeof TransformControls>>(null)
  const orbit = useThree((state) => state.controls)
  const { draft, pose, mode } = edit
  const geometry = useMemo(() => {
    const mesh = new BufferGeometry()
    mesh.setAttribute('position', new BufferAttribute(draft.positions, 3))
    if (draft.indices) mesh.setIndex(new BufferAttribute(draft.indices, 1))
    mesh.computeVertexNormals()
    return mesh
  }, [draft])
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => {
    const control = controls.current
    return () => control?.dispose()
  }, [])
  useEffect(() => () => {
    if (orbit && 'enabled' in orbit) orbit.enabled = true
  }, [orbit])
  useLayoutEffect(() => {
    const { position, orientation } = pose
    group.position.set(position.x, position.y, position.z)
    group.quaternion.set(orientation.x, orientation.y, orientation.z, orientation.w)
  }, [group, pose])

  return (
    <>
      <primitive object={group}>
        <mesh geometry={geometry} raycast={() => null}>
          <meshStandardMaterial color={valid ? '#ffc968' : '#f26058'}
            transparent opacity={0.55} depthWrite={false} side={DoubleSide} />
        </mesh>
      </primitive>
      <TransformControls ref={controls} object={group} mode={mode} size={0.8}
        onObjectChange={() => {
          const { position: { x, y, z }, quaternion } = group
          update({ position: { x, y, z }, orientation: { x: quaternion.x, y: quaternion.y, z: quaternion.z, w: quaternion.w } })
        }} />
    </>
  )
}
