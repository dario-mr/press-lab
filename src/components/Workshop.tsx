import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame } from '@react-three/fiber'
import { Component, useEffect, useMemo, useReducer, useRef, type ReactNode } from 'react'
import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, FrontSide } from 'three'
import type { DeformableSurface } from '../objects/WorkpieceInstance'
import type { WorkpieceAppearance } from '../objects/workpieceDefinitions'
import type { PressSimulation } from '../simulation/PressSimulation'
import { floorY } from '../simulation/rig.mjs'
import { HydraulicPress } from './HydraulicPress'
import { RigidWorkpiece } from './RigidWorkpiece'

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

function DeformableMesh({ surface, appearance }: { surface: DeformableSurface; appearance: WorkpieceAppearance }) {
  const { coating } = appearance
  const revision = useRef(-1)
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
    <mesh geometry={geometry} frustumCulled={false} castShadow receiveShadow>
      <meshStandardMaterial
        color={appearance.color}
        vertexColors={Boolean(coating)}
        metalness={appearance.metalness}
        roughness={appearance.roughness}
        side={appearance.doubleSided ? DoubleSide : FrontSide}
      />
    </mesh>
  )
}

function Scene({ simulation }: { simulation: PressSimulation }) {
  const [, updateMeshTopology] = useReducer((revision: number) => revision + 1, 0)
  useFrame((_, delta) => {
    const workpiece = simulation.workpiece
    const before = workpiece?.fragments
    simulation.advance(delta)
    if (workpiece?.fragments !== before) updateMeshTopology()
  }, -2)
  const workpiece = simulation.workpiece
  const appearance = workpiece?.definition.appearance
  const surface = workpiece?.surface
  return (
    <>
      <LightingAndFloor />
      <OrbitControls target={target} minDistance={1.8} maxDistance={20} zoomSpeed={0.35}
        maxPolarAngle={Math.PI * 0.505} enableDamping dampingFactor={0.09} />
      <HydraulicPress simulation={simulation} />
      {surface && appearance && <DeformableMesh key={workpiece.definition.id} surface={surface} appearance={appearance} />}
      {workpiece && appearance && !surface && (
        <RigidWorkpiece key={workpiece.id} workpiece={workpiece} appearance={appearance} />
      )}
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

export function Workshop({ simulation }: { simulation: PressSimulation }) {
  return (
    <ViewportBoundary>
      <Canvas shadows="percentage" dpr={[1, 1.5]} camera={{ position: [3.8, 2.3, 6.45], fov: 36, near: 0.1, far: 60 }}
        fallback={<div className="viewport-message" role="alert">This viewport requires WebGL.</div>}>
        <Scene simulation={simulation} />
      </Canvas>
    </ViewportBoundary>
  )
}
