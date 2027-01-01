import type { RigidBody } from '@dimforge/rapier3d-compat'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import type { BufferGeometry, Mesh } from 'three'
import type { WorkpieceInstance } from '../objects/WorkpieceInstance'
import type { WorkpieceAppearance } from '../objects/workpieceDefinitions'
import { plankChecks } from '../rendering/crate'
import { surfaceCracks } from '../rendering/cracks'
import { fruitShaper } from '../rendering/fruitDent'
import { fragmentBatches, usesPieceWorker } from '../rendering/fractureDisplay'
import type { Quality } from '../rendering/quality'
import { trackWax } from '../rendering/lavaLamp'
import { markSoap, soapShaper } from '../rendering/soap'
import { fragmentMaterials, materialLayers, rigidDisplayGeometry, workpieceMaterial, type Highlight } from '../rendering/workpieceVisual'
import { SelectionOutline } from './SelectionOutline'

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

export function RigidWorkpiece({ workpiece, appearance, highlight, quality }: {
  workpiece: WorkpieceInstance
  appearance: WorkpieceAppearance
  highlight?: Highlight
  quality: Quality
}) {
  const { definition, fractureDefinition } = workpiece
  const invalidate = useThree(state => state.invalidate)
  const fragments = workpiece.fragments
  const geometry = useMemo(() => rigidDisplayGeometry(definition), [definition, workpiece])
  const lampQuality = definition.id === 'lavalamp' ? quality : undefined
  const brokenLamp = !!lampQuality && !!fragments
  const material = useMemo(() => {
    if (brokenLamp) return []
    const whole = workpieceMaterial(definition, false, false, lampQuality)
    if (lampQuality) trackWax(materialLayers(whole), workpiece)
    return whole
  }, [definition, workpiece, brokenLamp, lampQuality])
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
  const shapeFruit = useMemo(() => fruitShaper(geometry, definition), [geometry, definition])
  const shapeSoap = useMemo(() => definition.id === 'soap' ? soapShaper(geometry, definition) : undefined, [geometry, definition])
  useFrame(() => {
    cracks?.update(workpiece.cracking)
    if (definition.id === 'crate') {
      const skin = fragmentMaterial?.[0] ?? (Array.isArray(material) ? material[0] : material)
      plankChecks(skin).value = workpiece.cracking
    }
    if (shapeSoap) {
      const { dents } = workpiece
      shapeSoap(dents)
      for (const layer of [...materialLayers(material), ...fragmentMaterial ?? []]) markSoap(layer, dents)
    }
    const squeeze = shapeFruit(workpiece)
    if (!display || fractureDefinition !== workpiece.fractureDefinition) return
    const { fragments, apple } = workpiece
    if (!('prepare' in display)) {
      if (fragments) display.update(fragments)
    } else if (fragments) display.update(fragments, apple?.stalk, apple?.squeezed, squeeze)
    else display.prepare()
  })
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => { for (const layer of materialLayers(material)) layer.dispose() }, [material])
  useEffect(() => () => { for (const layer of fragmentMaterial ?? []) layer.dispose() }, [fragmentMaterial])
  useEffect(() => () => {
    display?.dispose()
  }, [display])
  useEffect(() => {
    // A paused replay draws nothing more by itself.
    invalidate()
    if (!highlight) return
    const layers = (fragmentMaterial ?? []).filter(layer => !layer.emissiveMap)
    const colors = layers.map(layer => layer.color.clone())
    for (const layer of layers) {
      // A glow alone leaves white glass pale pink, so a failed object is painted red too.
      if (highlight === 'failed') layer.color.set('#ff3326')
      layer.emissive.set(highlight === 'failed' ? '#ff2a1a' : '#ffc74d')
      layer.emissiveIntensity = highlight === 'failed' ? 0.35 : 0.21
    }
    return () => layers.forEach((layer, i) => {
      layer.color.copy(colors[i])
      layer.emissiveIntensity = 0
    })
  }, [fragmentMaterial, highlight, invalidate])

  const physics = workpiece.physics
  // Drawing the hidden pieces beside the whole object uploads them ahead of the break.
  return <>
    {display && <primitive object={display.group} />}
    {!(fragments && display) && physics?.kind === 'rigid' && <BodyMesh body={physics.body} active={() => workpiece.lifecycle === 'active'}
      hold={() => workpiece.lifecycle === 'fractured' && !(display && fractureDefinition === workpiece.fractureDefinition)} geometry={geometry}>
      <primitive attach="material" object={material} />
      {cracks && <primitive object={cracks.mesh} />}
      {highlight && <SelectionOutline key={highlight} geometry={geometry} highlight={highlight} />}
    </BodyMesh>}
  </>
}
