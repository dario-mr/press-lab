import type { RigidBody } from '@dimforge/rapier3d-compat'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import type { BufferGeometry, Mesh } from 'three'
import type { StalkDirection } from '../objects/appleStalk'
import type { ToolContact } from '../objects/contactFracture'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { WorkpieceAppearance } from '../objects/workpieceDefinitions'
import { surfaceCracks } from '../rendering/cracks'
import { dentFruit, shapeApple, type Squeeze } from '../rendering/fruitDent'
import { fragmentBatches, usesPieceWorker } from '../rendering/fractureDisplay'
import { fragmentMaterials, materialLayers, outlines, rigidDisplayGeometry, workpieceMaterial } from '../rendering/workpieceVisual'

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
  const invalidate = useThree(state => state.invalidate)
  const fragments = workpiece.fragments
  const geometry = useMemo(() => rigidDisplayGeometry(definition), [definition, workpiece])
  const material = useMemo(() => workpieceMaterial(definition), [definition])
  const pattern = fractureDefinition.representation === 'rigid' ? fractureDefinition.fracturePattern : undefined
  const hit = !fragments && pattern ? workpiece.crackContact : undefined
  const cracks = useMemo(() => hit && surfaceCracks(fractureDefinition, hit), [fractureDefinition, hit])
  useEffect(() => () => cracks?.dispose(), [cracks])
  const prepare = !!fragments || usesPieceWorker(definition)
  const fragmentMaterial = useMemo(() => prepare && pattern ? fragmentMaterials(definition, appearance) : undefined,
    [prepare, pattern, definition, appearance])
  // Build the batch once the physics step has resolved the contact geometry. A brick's is known before it breaks.
  const display = useMemo(() => fragmentMaterial && fragmentBatches(fractureDefinition, fragmentMaterial, () => invalidate()),
    [fragmentMaterial, fractureDefinition, invalidate])
  const lastDent = useRef<{ geometry?: BufferGeometry, height: number, contact?: ToolContact, stalk?: StalkDirection, squeeze?: Squeeze }>(undefined)
  useFrame(() => {
    cracks?.update(workpiece.cracking)
    const contact = workpiece.rindContact
    const height = workpiece.height
    const { stalk } = workpiece
    const shown = lastDent.current?.geometry === geometry ? lastDent.current : { height: definition.dimensions.height, contact: undefined, stalk: undefined }
    if (height && definition.id === 'apple' && (contact !== shown.contact || stalk !== shown.stalk || height !== shown.height)) {
      const squeeze = shapeApple(geometry, definition, height, contact, stalk)
      lastDent.current = { geometry, height, contact, stalk, squeeze }
    } else if (contact && height && height !== shown.height && definition.id !== 'apple') {
      dentFruit(geometry, contact, definition.dimensions.height / 2, height, definition.size?.factor ?? 1)
      lastDent.current = { geometry, height }
    }
    if (!display || fractureDefinition !== workpiece.fractureDefinition) return
    const { fragments } = workpiece
    if (!('prepare' in display)) {
      if (fragments) display.update(fragments)
    } else if (fragments) display.update(fragments, stalk, workpiece.squeezed, lastDent.current?.squeeze)
    else display.prepare()
  })
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => { for (const layer of materialLayers(material)) layer.dispose() }, [material])
  useEffect(() => () => { for (const layer of fragmentMaterial ?? []) layer.dispose() }, [fragmentMaterial])
  useEffect(() => () => {
    display?.dispose()
  }, [display])
  useEffect(() => {
    for (const layer of fragmentMaterial ?? []) if (!layer.emissiveMap) layer.emissiveIntensity = selected ? 0.21 : 0
  }, [fragmentMaterial, selected])

  const physics = workpiece.physics
  // Drawing the hidden pieces beside the whole object uploads them ahead of the break.
  return <>
    {display && <primitive object={display.group} />}
    {!(fragments && display) && physics?.kind === 'rigid' && <BodyMesh body={physics.body} active={() => workpiece.lifecycle === 'active'}
      hold={() => workpiece.lifecycle === 'fractured' && !(display && fractureDefinition === workpiece.fractureDefinition)} geometry={geometry}>
      <primitive attach="material" object={material} />
      {cracks && <primitive object={cracks.mesh} />}
      {selected && <mesh userData={{ outline: true }} raycast={() => null} geometry={definition.id === 'crate' ? undefined : geometry} scale={1.028}>
        {definition.id === 'crate' && <boxGeometry args={[definition.dimensions.width, definition.dimensions.height, definition.dimensions.depth]} />}
        <primitive attach="material" object={definition.id === 'glass' ? outlines.glass : outlines.rigid} />
      </mesh>}
    </BodyMesh>}
  </>
}
