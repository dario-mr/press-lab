import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { Component, useEffect, useMemo, useReducer, useRef, type ReactNode } from 'react'
import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, FrontSide, Mesh, Plane, Raycaster, Vector2, Vector3 } from 'three'
import type { DeformableSurface } from '../objects/WorkpieceInstance'
import { workpieceCatalogue, type WorkpieceAppearance, type WorkpieceId, type WorkpiecePose } from '../objects/workpieceDefinitions'
import type { PressSimulation } from '../simulation/PressSimulation'
import { floorY } from '../simulation/rig.mjs'
import { HydraulicPress } from './HydraulicPress'
import { RigidWorkpiece } from './RigidWorkpiece'
import { PlacementPreview } from './PlacementPreview'
import type { PlacementEdit } from './PlacementControls'
import { workpieceDragType } from './catalogueDrag'

const target: [number, number, number] = [0, 1.02, 0]
const gridColor = '#3e4e53'

function LightingAndFloor() {
  return (
    <>
      <color attach="background" args={['#283539']} />
      <fog attach="fog" args={['#283539', 7.5, 36]} />
      <ambientLight intensity={0.48} />
      <hemisphereLight args={['#e4f1ff', '#82735c', 1.6]} />
      <directionalLight position={[3, 7, 5]} intensity={3.1} castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-3.5} shadow-camera-right={3.5}
        shadow-camera-top={3.5} shadow-camera-bottom={-3.5}
        shadow-normalBias={0.019} />
      <directionalLight position={[-4, 4, -4]} color="#bbdbf2" intensity={2.25} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, floorY, 0]} receiveShadow>
        <planeGeometry args={[65, 65]} />
        <meshStandardMaterial color="#354347" roughness={0.94} />
      </mesh>
      <gridHelper args={[32, 64, gridColor, gridColor]} position={[0, floorY + 0.003, 0]} />
    </>
  )
}

function DeformableMesh({ surface, appearance, selected, pick }: {
  surface: DeformableSurface
  appearance: WorkpieceAppearance
  selected: boolean
  pick?: (event: ThreeEvent<MouseEvent>) => void
}) {
  const { coating } = appearance
  const revision = useRef(-1)
  const boundsRevision = useRef(-1)
  const geometry = useMemo(() => {
    const mesh = new BufferGeometry()
    mesh.setAttribute('position', new BufferAttribute(surface.positions, 3).setUsage(DynamicDrawUsage))
    mesh.setAttribute('normal', new BufferAttribute(new Float32Array(surface.positions.length), 3).setUsage(DynamicDrawUsage))
    mesh.setIndex(new BufferAttribute(surface.indices, 1))
    if (coating) {
      const colours = new Float32Array(surface.positions.length)
      const baseColor = new Color(coating.baseColor)
      const coatColor = new Color(coating.color)
      for (let offset = 0; offset < colours.length; offset += 3) baseColor.toArray(colours, offset)
      for (let index = coating.indexStart; index < coating.indexEnd; index++) {
        coatColor.toArray(colours, surface.indices[index] * 3)
      }
      mesh.setAttribute('color', new BufferAttribute(colours, 3))
    }
    mesh.computeVertexNormals()
    return mesh
  }, [surface, coating])

  useEffect(() => () => geometry.dispose(), [geometry])
  useFrame(() => {
    if (revision.current === surface.revision) return
    revision.current = surface.revision
    geometry.attributes.position.needsUpdate = true
    geometry.computeVertexNormals()
  })

  return (
    <mesh geometry={geometry} frustumCulled={false} castShadow receiveShadow onClick={pick}
      raycast={function (this: Mesh, ...args: Parameters<Mesh['raycast']>) {
        if (boundsRevision.current !== surface.revision) {
          geometry.computeBoundingSphere()
          boundsRevision.current = surface.revision
        }
        Mesh.prototype.raycast.call(this, ...args)
      }}>
      <meshStandardMaterial
        color={appearance.color}
        emissive="#ffc76d"
        emissiveIntensity={selected ? 0.21 : 0}
        vertexColors={Boolean(coating)}
        metalness={appearance.metalness}
        roughness={appearance.roughness}
        side={appearance.doubleSided ? DoubleSide : FrontSide}
      />
    </mesh>
  )
}

interface WorkshopProps {
  simulation: PressSimulation
  selectedId?: number
  select: (id?: number) => void
  edit?: PlacementEdit
  valid: boolean
  update: (pose: WorkpiecePose) => void
  drop: (id: WorkpieceId, at: { x: number; z: number }) => void
}

function Scene({ simulation, selectedId, select, edit, valid, update, drop }: WorkshopProps) {
  const { gl, camera } = useThree()
  useEffect(() => {
    const canvas = gl.domElement
    function onDragOver(event: DragEvent) {
      if (!event.dataTransfer?.types.includes(workpieceDragType)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    }
    function onDrop(event: DragEvent) {
      const value = event.dataTransfer?.getData(workpieceDragType)
      const definition = workpieceCatalogue.find(({ id }) => id === value)
      if (!definition) return
      event.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const pointer = new Vector2((event.clientX - rect.left) / rect.width * 2 - 1,
        1 - (event.clientY - rect.top) / rect.height * 2)
      const ray = new Raycaster()
      ray.setFromCamera(pointer, camera)
      const point = ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3())
      if (point) drop(definition.id, point)
    }
    canvas.addEventListener('dragover', onDragOver)
    canvas.addEventListener('drop', onDrop)
    return () => {
      canvas.removeEventListener('dragover', onDragOver)
      canvas.removeEventListener('drop', onDrop)
    }
  }, [gl, camera, drop])
  const [, updateMeshTopology] = useReducer((revision: number) => revision + 1, 0)
  useFrame((_, delta) => {
    const before = simulation.sceneRevision
    simulation.advance(delta)
    if (simulation.sceneRevision !== before) updateMeshTopology()
  }, -2)
  return (
    <>
      <LightingAndFloor />
      <OrbitControls makeDefault target={target} minDistance={1.8} maxDistance={20} zoomSpeed={0.35}
        maxPolarAngle={Math.PI * 0.505} enableDamping dampingFactor={0.09} />
      <HydraulicPress simulation={simulation} />
      {Array.from(simulation.workpieces.values(), (workpiece) => {
        const { surface, definition: { appearance } } = workpiece
        if (!appearance || workpiece === edit?.draft.source) return null
        const selected = workpiece.id === selectedId
        function pick(event: ThreeEvent<MouseEvent>) {
          if (edit || event.delta > 4 || event.button !== 0) return
          event.stopPropagation()
          select(workpiece.id)
        }
        return surface
          ? <DeformableMesh key={surface.id} surface={surface} appearance={appearance} selected={selected} pick={pick} />
          : <RigidWorkpiece key={workpiece.id} workpiece={workpiece} appearance={appearance} selected={selected} pick={pick} />
      })}
      {edit && <PlacementPreview edit={edit} valid={valid} update={update} />}
    </>
  )
}

class ViewportBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    return this.state.failed
      ? <div className="viewport-message" role="alert">The 3D viewport could not start.</div>
      : this.props.children
  }
}

export function Workshop(props: WorkshopProps) {
  return (
    <ViewportBoundary>
      <Canvas onPointerMissed={(event) => { if (!props.edit && event.button === 0) props.select() }}
        shadows="percentage" dpr={[1, 1.5]} camera={{ position: [3.8, 2.3, 6.45], fov: 36, near: 0.1, far: 60 }}
        fallback={<div className="viewport-message" role="alert">This viewport requires WebGL.</div>}>
        <Scene {...props} />
      </Canvas>
    </ViewportBoundary>
  )
}
