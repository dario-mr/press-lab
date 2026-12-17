import { OrbitControls, TransformControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Component, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, type ComponentRef, type ReactNode, type RefObject } from 'react'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { PMREMGenerator, BufferAttribute, BackSide, DynamicDrawUsage, Mesh, PerspectiveCamera, type Group } from 'three'
import { soundEngine } from '../audio/SoundEngine'
import type { DeformableSurface } from '../objects/WorkpieceInstance'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import type { PressSimulation } from '../simulation/PressSimulation'
import { floorY } from '../simulation/rig.mjs'
import { ParticleDisplay } from './fractureParticles'
import { HydraulicPress } from './HydraulicPress'
import { RigidWorkpiece } from './RigidWorkpiece'
import { homePosition, homeTarget, SandboxInteraction, type GizmoMode } from './SandboxInteraction'
import { detailedSurface } from './deformableDetail'
import { materialLayers, workpieceGeometry, workpieceMaterial } from './workpieceVisual'

function expandSilhouette(shader: { vertexShader: string }) {
  shader.vertexShader = shader.vertexShader.replace(
    '#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normal * 0.013;',
  )
}

const gridColor = '#39484d'

function LightingAndFloor() {
  const { gl, scene, invalidate, size } = useThree()
  const resolution = size.width < 720 ? 1024 : 2048
  useEffect(() => {
    const room = new RoomEnvironment()
    const generator = new PMREMGenerator(gl)
    const studio = generator.fromScene(room, 0.04)
    generator.dispose()
    room.dispose()
    scene.environment = studio.texture
    scene.environmentIntensity = 0.65
    invalidate()
    return () => {
      scene.environment = null
      studio.dispose()
    }
  }, [gl, scene, invalidate])

  return (
    <>
      <color attach="background" args={['#283539']} />
      <fog attach="fog" args={['#283539', 8, 36]} />
      <hemisphereLight args={['#e4f1ff', '#82735c', 1.25]} />
      <directionalLight position={[3, 7, 5]} color="#fff4e3" intensity={3.2} castShadow
        shadow-mapSize={[resolution, resolution]}
        shadow-camera-left={-3.5} shadow-camera-right={3.5}
        shadow-camera-top={3.5} shadow-camera-bottom={-3.5}
        shadow-normalBias={0.006} shadow-bias={-0.00002} shadow-camera-far={18} />
      <directionalLight position={[-4, 4, -4]} color="#bbdbf2" intensity={2.25} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, floorY, 0]} receiveShadow>
        <planeGeometry args={[128, 128]} />
        <meshStandardMaterial color="#2c383c" roughness={0.94} envMapIntensity={0.28} />
      </mesh>
      <gridHelper args={[32, 64, gridColor, gridColor]} position={[0, floorY + 0.003, 0]} />
    </>
  )
}

function DeformableMesh({ surface, definition, selected }: {
  surface: DeformableSurface
  definition: WorkpieceDefinition
  selected: boolean
}) {
  const revision = useRef(-1)
  const boundsRevision = useRef(-1)
  const skin = useMemo(() => detailedSurface(
    definition, surface.positions, surface.indices, surface.restPositions,
  ), [definition, surface])
  const geometry = useMemo(() => {
    const mesh = skin?.geometry ?? workpieceGeometry(surface.positions, surface.indices, surface.restPositions)
    const { position, normal } = mesh.attributes
    if (position instanceof BufferAttribute) position.setUsage(DynamicDrawUsage)
    if (normal instanceof BufferAttribute) normal.setUsage(DynamicDrawUsage)
    return mesh
  }, [skin, surface])
  const material = useMemo(() => workpieceMaterial(definition), [definition])

  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => { for (const layer of materialLayers(material)) layer.dispose() }, [material])
  useFrame(() => {
    if (revision.current === surface.revision) return
    revision.current = surface.revision
    if (skin) skin.update(surface.positions)
    else {
      geometry.attributes.position.needsUpdate = true
      geometry.computeVertexNormals()
    }
  })

  return (
    <mesh geometry={geometry} frustumCulled={false} castShadow receiveShadow
      raycast={function (this: Mesh, ...args: Parameters<Mesh['raycast']>) {
        if (boundsRevision.current !== surface.revision) {
          geometry.computeBoundingSphere()
          boundsRevision.current = surface.revision
        }
        Mesh.prototype.raycast.call(this, ...args)
      }}>
      <primitive attach="material" object={material} />
      {selected && <mesh geometry={geometry} raycast={() => null} frustumCulled={false}>
        <meshBasicMaterial color="#ffca52" side={BackSide} toneMapped={false} onBeforeCompile={expandSilhouette} />
      </mesh>}
    </mesh>
  )
}

interface WorkshopProps {
  simulation: PressSimulation
  interaction: RefObject<SandboxInteraction | null>
  selectedIds: number[]
  select: (ids: number[]) => void
  refresh: () => void
  mode: GizmoMode
}

function Gizmo({ interaction, mode }: { interaction: SandboxInteraction; mode: GizmoMode }) {
  const { gl } = useThree()
  const controls = useRef<ComponentRef<typeof TransformControls>>(null)
  useEffect(() => {
    const control = controls.current
    return () => control?.dispose()
  }, [])
  return <TransformControls ref={controls} domElement={gl.domElement} object={interaction.pivot}
    mode={mode} size={0.78}
    onMouseDown={() => interaction.gizmoStart(mode)}
    onObjectChange={() => interaction.gizmoChange()} onMouseUp={() => interaction.gizmoEnd()} />
}

function Scene({ simulation, interaction, selectedIds, select, refresh, mode }: WorkshopProps) {
  const { gl, camera, size, invalidate } = useThree()
  useLayoutEffect(() => {
    if (!(camera instanceof PerspectiveCamera) || !size.width || !size.height) return
    const aspect = size.width / size.height
    camera.fov = Math.atan(Math.tan(36 * Math.PI / 360) * Math.max(1, 0.85 / aspect)) * 360 / Math.PI
    camera.updateProjectionMatrix()
  }, [camera, size.width, size.height])
  const previews = useRef<Group>(null)
  const workpieces = useRef<Group>(null)
  const press = useRef<Group>(null)
  const orbit = useRef<ComponentRef<typeof OrbitControls>>(null)
  const controller = useMemo(() => new SandboxInteraction(
    simulation, camera as PerspectiveCamera, gl.domElement, previews, workpieces, press, orbit, select, refresh, invalidate,
  ), [simulation, camera, gl, select, refresh, invalidate])
  useImperativeHandle(interaction, () => controller, [controller])
  useEffect(() => controller.connect(), [controller])
  const [, updateMeshTopology] = useReducer((current: number) => current + 1, 0)
  const lastRefresh = useRef(0)
  const stepping = useRef(false)
  const particles = useMemo(() => new ParticleDisplay(), [simulation])
  useEffect(() => () => particles.dispose(), [particles])
  useFrame((_, delta) => {
    const before = simulation.sceneRevision
    // The first demand frame includes all the time spent idle.
    const elapsed = simulation.advance(stepping.current ? delta : 0)
    const running = simulation.running
    // Let short-lived visual effects finish even after the solver sleeps.
    const dt = running ? elapsed : Math.min(delta, 0.05) * simulation.timeScale
    const emitting = particles.update(simulation.workpieces, simulation.plateY, camera, dt)
    if (running || emitting) invalidate()
    if (stepping.current && (!running || performance.now() - lastRefresh.current >= 120)) {
      lastRefresh.current = performance.now()
      refresh()
    }
    stepping.current = running
    soundEngine.update(simulation.machineSound, simulation.drainSoundEvents())
    if (simulation.sceneRevision !== before) updateMeshTopology()
    controller.updateCamera()
    controller.updatePivot()
  }, -2)
  const selectedId = selectedIds.at(-1)
  const selected = selectedId === undefined ? undefined : simulation.workpieces.get(selectedId)
  const gizmoMode = mode === 'scale' && !selected?.canResize ? 'translate' : mode
  const gizmoVisible = selectedIds.every(id => simulation.workpieces.get(id)?.lifecycle === 'active') && selected?.lifecycle === 'active' && (simulation.canSpawn || controller.manipulatingSelection)
  return (
    <>
      <LightingAndFloor />
      <primitive object={particles.group} />
      <OrbitControls ref={orbit} makeDefault target={homeTarget} minDistance={1.8} maxDistance={20} zoomSpeed={0.35}
        maxPolarAngle={Math.PI * 0.505} enableDamping dampingFactor={0.09} />
      <group ref={press}><HydraulicPress simulation={simulation} /></group>
      <group ref={workpieces}>
        {Array.from(simulation.workpieces.values(), (workpiece) => {
          const { surface, definition: { appearance } } = workpiece
          if (!appearance) return null
          const highlighted = selectedIds.includes(workpiece.id)
          return (
            <group key={workpiece.id} userData={{ workpieceId: workpiece.id }}>
              {surface
                ? <DeformableMesh key={surface.id} surface={surface} definition={workpiece.definition} selected={highlighted} />
                : <RigidWorkpiece workpiece={workpiece} appearance={appearance} selected={highlighted} />}
            </group>
          )
        })}
      </group>
      <group ref={previews} />
      <primitive object={controller.pivot} />
      {gizmoVisible && <Gizmo interaction={controller} mode={gizmoMode} />}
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
      <Canvas frameloop="demand" shadows="percentage" dpr={[1, 1.5]} camera={{ position: homePosition, fov: 36, near: 0.1, far: 60 }}
        fallback={<div className="viewport-message" role="alert">This viewport requires WebGL.</div>}>
        <Scene {...props} />
      </Canvas>
    </ViewportBoundary>
  )
}
