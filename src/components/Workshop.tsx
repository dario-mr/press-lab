import { OrbitControls, RoundedBox } from '@react-three/drei'
import { Canvas, useFrame } from '@react-three/fiber'
import { Component, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, FrontSide, type Group } from 'three'
import { canWallEnd, canWallStart } from '../objects/AluminiumCan.mjs'
import { blockSize, type DeformableSurface, type PressSimulation, type Specimen } from '../simulation/PressSimulation'
import { floorY } from '../simulation/rig.mjs'
import { HydraulicPress } from './HydraulicPress'

const target: [number, number, number] = [0, 1.02, 0]

function LightingAndFloor() {
  return (
    <>
      <color attach="background" args={['#283539']} />
      <fog attach="fog" args={['#283539', 7.5, 23]} />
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
      <gridHelper args={[32, 64, '#4d5e60', '#3e4e53']} position={[0, floorY + 0.003, 0]} />
      {[-1, 1].map((side) => (
        <mesh key={side} rotation={[-Math.PI / 2, 0, 0]} position={[side * 1.64, floorY + 0.008, -0.05]}>
          <planeGeometry args={[0.035, 2.65]} />
          <meshBasicMaterial color="#907642" />
        </mesh>
      ))}
    </>
  )
}

function DeformableMesh({ surface, metal }: { surface: DeformableSurface; metal: boolean }) {
  const revision = useRef(-1)
  const geometry = useMemo(() => {
    const mesh = new BufferGeometry()
    mesh.setAttribute('position', new BufferAttribute(surface.positions, 3).setUsage(DynamicDrawUsage))
    mesh.setAttribute('normal', new BufferAttribute(new Float32Array(surface.positions.length), 3).setUsage(DynamicDrawUsage))
    mesh.setIndex(new BufferAttribute(surface.indices, 1))
    if (metal) {
      const colours = new Float32Array(surface.positions.length)
      const aluminium = new Color('#b1bbc0')
      const coating = new Color('#38aeb4')
      for (let offset = 0; offset < colours.length; offset += 3) aluminium.toArray(colours, offset)
      for (let index = canWallStart; index < canWallEnd; index++) {
        coating.toArray(colours, surface.indices[index] * 3)
      }
      mesh.setAttribute('color', new BufferAttribute(colours, 3))
    }
    mesh.computeVertexNormals()
    return mesh
  }, [surface, metal])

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
        color={metal ? '#ffffff' : '#bb4237'}
        vertexColors={metal}
        metalness={metal ? 0.32 : 0.025}
        roughness={metal ? 0.37 : 0.48}
        side={metal ? DoubleSide : FrontSide}
      />
    </mesh>
  )
}

function RigidBlock({ simulation }: { simulation: PressSimulation }) {
  const mesh = useRef<Group>(null)
  useFrame(() => {
    const body = simulation.block
    if (!mesh.current || !body) return
    const { x, y, z } = body.translation()
    const rotation = body.rotation()
    mesh.current.position.set(x, y, z)
    mesh.current.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w)
  })

  return (
    <group ref={mesh} position={[0, blockSize.height / 2, 0]}>
      <RoundedBox args={[blockSize.width, blockSize.height, blockSize.depth]}
        radius={0.018} smoothness={2} castShadow receiveShadow>
        <meshStandardMaterial color="#86969b" metalness={0.53} roughness={0.34} />
      </RoundedBox>
    </group>
  )
}

function Scene({ simulation, specimen }: { simulation: PressSimulation; specimen: Specimen }) {
  useFrame((_, delta) => simulation.advance(delta), -2)
  const surface = simulation.surface
  return (
    <>
      <LightingAndFloor />
      <OrbitControls target={target} minDistance={2.9} maxDistance={12} zoomSpeed={0.35}
        maxPolarAngle={Math.PI * 0.505} enableDamping dampingFactor={0.09} />
      <HydraulicPress simulation={simulation} />
      {/* Each workpiece mounts its own material because the shell uses a different shader. */}
      {surface && <DeformableMesh key={specimen} surface={surface} metal={specimen === 'can'} />}
      {specimen === 'block' && <RigidBlock simulation={simulation} />}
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

export function Workshop({ simulation, specimen }: { simulation: PressSimulation; specimen: Specimen }) {
  return (
    <ViewportBoundary>
      <Canvas shadows="percentage" dpr={[1, 1.5]} camera={{ position: [3.8, 2.3, 6.45], fov: 36, near: 0.1, far: 60 }}
        fallback={<div className="viewport-message" role="alert">This viewport requires WebGL.</div>}>
        <Scene simulation={simulation} specimen={specimen} />
      </Canvas>
    </ViewportBoundary>
  )
}
