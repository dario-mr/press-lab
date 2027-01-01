import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js'
import { workshopRenderer, type WorkshopRenderer } from '../rendering/workshopRenderer'
import { isPaint } from '../objects/paintTubes'
import { paintStrand } from '../rendering/bedPaint'
import { pasteRibbon } from '../rendering/toothpaste'
import { OrbitControls, TransformControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Component, Suspense, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from 'react'
import { BufferAttribute, DynamicDrawUsage, Mesh, PerspectiveCamera, Vector3, type Group, type Scene as ThreeScene } from 'three'
import { soundEngine } from '../audio/SoundEngine'
import type { DeformableSurface } from '../objects/WorkpieceInstance'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import type { PressSimulation } from '../simulation/PressSimulation'
import { LoadingMessage } from '../ui/LoadingMessage'
import { WorkshopInterior } from './WorkshopInterior'
import { qualityLevels, type Quality, type QualityLevel } from '../rendering/quality'
import { shadowBox } from '../rendering/softShadows'
import { ParticleDisplay } from '../rendering/fractureParticles'
import { warmUp } from '../rendering/warmUp'
import { BedFixture, HydraulicPress } from './HydraulicPress'
import { RigidWorkpiece } from './RigidWorkpiece'
import { homePosition, homeTarget, framePress } from './pressView'
import { SandboxInteraction, type GizmoMode } from './SandboxInteraction'
import { SelectionOutline } from './SelectionOutline'
import { detailedSurface } from '../rendering/deformableDetail'
import { materialLayers, outlineLayer, workpieceGeometry, workpieceMaterial, type Highlight } from '../rendering/workpieceVisual'

RectAreaLightUniformsLib.init()

function LightingAndFloor({ quality, renderer, onLit }: { quality: Quality; renderer: WorkshopRenderer; onLit: () => void }) {
  const { size } = useThree()
  const high = quality === qualityLevels.high
  const resolution = Math.min(quality.shadowMap, size.width < 720 ? 1024 : 2048)
  return (
    <>
      <color attach="background" args={['#283539']} />
      <hemisphereLight args={['#e4f1ff', '#82735c', 0.2]} />
      {/* The renderer never resizes a shadow map, so another size needs another light. */}
      <directionalLight key={resolution} position={[3, 7, 5]} color="#fff4e3" intensity={4.6} castShadow
        shadow-mapSize={[resolution, resolution]}
        shadow-camera-left={-shadowBox.half} shadow-camera-right={shadowBox.half}
        shadow-camera-top={shadowBox.half} shadow-camera-bottom={-shadowBox.half}
        shadow-camera-near={shadowBox.near} shadow-camera-far={shadowBox.far}
        shadow-normalBias={0.006} shadow-bias={-0.00002} />
      <directionalLight position={[-4, 4, -4]} color="#bbdbf2" intensity={high ? 0.26 : 0.85} />
      {/* Share the cool fill with a broad shop light. Keep the shadowed key. */}
      {high && <rectAreaLight position={[-3.8, 3.8, -3.6]} width={3.6} height={1.8}
        color="#d5eaff" intensity={3.8} onUpdate={light => light.lookAt(0, 0.55, 0)} />}
      <Suspense><WorkshopInterior renderer={renderer} high={high} onLit={onLit} /></Suspense>
    </>
  )
}

function DeformableMesh({ surface, definition, highlight }: {
  surface: DeformableSurface
  definition: WorkpieceDefinition
  highlight?: Highlight
}) {
  const paste = useMemo(() => definition.id === 'toothpaste' ? pasteRibbon(definition.dimensions.width) : isPaint(definition.id) ? paintStrand(definition) : undefined, [definition])
  useEffect(() => () => paste?.geometry.dispose(), [paste])
  const revision = useRef(-1)
  const boundsRevision = useRef(-1)
  const skin = useMemo(() => detailedSurface(
    definition, surface.positions, surface.indices, surface.restPositions, surface.folds?.weights,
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
    if (paste) {
      const amount = surface.paste ?? 0
      paste.geometry.setDrawRange(0, amount > 0.005 ? Infinity : 0)
      if (amount > 0.005) paste.update(surface.positions, amount)
    }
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
      {paste && <mesh geometry={paste.geometry} raycast={() => null} frustumCulled={false} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.21} />
      </mesh>}
      {highlight && <SelectionOutline key={highlight} geometry={geometry} highlight={highlight} />}
    </mesh>
  )
}

interface WorkshopProps {
  simulation: PressSimulation
  capturePreview: RefObject<(() => string) | null>
  interaction: RefObject<SandboxInteraction | null>
  selectedIds: number[]
  select: (ids: number[]) => void
  refresh: () => void
  mode: GizmoMode
  snapping: boolean
  quality: QualityLevel
  /** Behind the menu. Nothing moves, sounds or draws. */
  paused: boolean
}

function Gizmo({ interaction, mode, snapping }: { interaction: SandboxInteraction; mode: GizmoMode; snapping: boolean }) {
  const { gl } = useThree()
  const controls = useRef<ComponentRef<typeof TransformControls>>(null)
  useEffect(() => {
    const control = controls.current
    return () => control?.dispose()
  }, [])
  return <TransformControls ref={controls} domElement={gl.domElement} object={interaction.pivot}
    mode={mode} size={0.78} rotationSnap={snapping ? Math.PI / 12 : null}
    onMouseDown={() => interaction.gizmoStart(mode)}
    onObjectChange={() => interaction.gizmoChange()} onMouseUp={() => interaction.gizmoEnd()} />
}

function Scene({ simulation, capturePreview, interaction, selectedIds, select, refresh, mode, snapping, onDrawn, quality, paused }: Omit<WorkshopProps, 'quality'> & {
  onDrawn: () => void
  quality: Quality
}) {
  const { gl, scene, camera, size, invalidate } = useThree()
  useLayoutEffect(() => {
    if (!(camera instanceof PerspectiveCamera) || !size.width || !size.height) return
    framePress(camera, size.width, size.height)
    camera.layers.enable(outlineLayer)
  }, [camera, size.width, size.height])
  const previews = useRef<Group>(null)
  const effects = useRef<Group>(null)
  const renderer = useMemo(() => workshopRenderer(gl, scene, camera), [gl, scene, camera])
  useEffect(() => () => renderer.dispose(), [renderer])
  const workpieces = useRef<ThreeScene>(null)
  const press = useRef<Group>(null)
  const objects = useRef<Group>(null)
  const orbit = useRef<ComponentRef<typeof OrbitControls>>(null)
  const particles = useMemo(() => new ParticleDisplay(), [simulation])
  const controller = useMemo(() => new SandboxInteraction(
    simulation, camera as PerspectiveCamera, gl.domElement, previews, workpieces, particles, press, orbit, select, refresh, invalidate,
  ), [simulation, camera, gl, particles, select, refresh, invalidate])
  useLayoutEffect(() => { controller.snapping = snapping }, [controller, snapping])
  useImperativeHandle(interaction, () => controller, [controller])
  const overlays = useRef<Group>(null)
  const renderView = useCallback(() => renderer.drawView(objects.current, effects.current), [renderer])
  useImperativeHandle(capturePreview, () => () => {
    const source = gl.domElement
    const preview = document.createElement('canvas')
    preview.width = 360
    preview.height = 240
    // Frame the bed at home. Respect the player's framing after orbiting or zooming.
    const home = camera.position.distanceTo(new Vector3(...homePosition)) < 0.01
      && orbit.current && orbit.current.target.distanceTo(new Vector3(...homeTarget)) < 0.01
    const center = home ? new Vector3(0, 0.75, 0).project(camera) : new Vector3()
    const width = home ? new Vector3(2, 0.75, 0).project(camera).x * source.width
      : Math.min(source.width, source.height * preview.width / preview.height)
    const height = width * preview.height / preview.width
    // Draw and copy in the same frame so the GPU can discard its buffer as usual.
    const tools = overlays.current!
    tools.visible = false
    try {
      renderView()
      preview.getContext('2d')!.drawImage(source,
        (source.width - width) / 2, (source.height * (1 - center.y) - height) / 2, width, height,
        0, 0, preview.width, preview.height)
    } finally {
      tools.visible = true
      invalidate()
    }
    return preview.toDataURL('image/webp', 0.88)
  }, [gl, camera, renderView, invalidate])
  useEffect(() => controller.connect(), [controller])
  useEffect(() => {
    if (!paused) return invalidate()
    // Without another frame, the motor would hold its last note.
    soundEngine.update({ motor: 0, strain: 0 }, [], camera.matrixWorld)
    // The next mode would open on a glimpse of this scene. Its first frame shows the canvas again.
    gl.domElement.style.visibility = 'hidden'
  }, [paused, gl, camera, invalidate])
  const [, updateMeshTopology] = useReducer((current: number) => current + 1, 0)
  const renderedRevision = simulation.sceneRevision
  const lastRefresh = useRef(0)
  const stepping = useRef(false)
  const drawn = useRef(false)
  const warmed = useRef(false)
  // Without the hall's reflections, every material would compile a program that is never used again.
  const [lit, setLit] = useState(false)
  const onLit = useCallback(() => setLit(true), [])
  useEffect(() => () => particles.dispose(), [particles])
  useLayoutEffect(() => {
    renderer.setQuality(quality)
    particles.density = quality.debris
    invalidate()
  }, [renderer, quality, particles, invalidate])
  useEffect(() => {
    if (!lit) return
    let cancelled = false
    const ready = () => {
      if (cancelled || warmed.current) return
      warmed.current = true
      invalidate()
    }
    // A failed warm-up only costs smoothness, so it must not hold the loading screen.
    void warmUp(gl, scene, camera, particles, renderView, () => cancelled, ready).finally(ready)
    return () => { cancelled = true }
  }, [lit, gl, scene, camera, particles, renderView, invalidate])
  useFrame((_, delta) => {
    const before = simulation.sceneRevision
    const seeking = simulation.seeking
    const replaying = simulation.replaying
    // The first demand frame includes all the time spent idle.
    const elapsed = simulation.advance(stepping.current ? delta : 0)
    // A rewind rebuilds from tick zero in batches. Keep the last image and camera
    // intact until the destination, including when a new seek supersedes this one.
    if (simulation.seeking) {
      invalidate()
      return
    }
    const running = simulation.running
    // Let short-lived visual effects finish even after the solver sleeps.
    const dt = running || replaying ? elapsed : Math.min(delta, 0.05) * simulation.timeScale
    const soiled = simulation.soiled
    const cleaning = particles.sweep.update(delta, simulation.residue)
    const emitting = particles.update(simulation.workpieces, simulation.plateY, camera, dt, simulation.residue, simulation.press.head)
    // A lit lamp never stands still. Its wax is part of a replay, so there it only moves with the solver.
    const flowing = !running && !replaying && simulation.flow(dt)
    if (running || cleaning || flowing || (!replaying && emitting)) invalidate()
    if (seeking || soiled !== simulation.soiled ||
      (stepping.current && (!running || performance.now() - lastRefresh.current >= (replaying ? 40 : 120)))) {
      lastRefresh.current = performance.now()
      refresh()
    }
    stepping.current = running
    soundEngine.update(simulation.machineSound, [...simulation.drainSoundEvents(), ...controller.vortex.drainSoundEvents()], camera.matrixWorld)
    if (simulation.sceneRevision !== before || (seeking && renderedRevision !== simulation.sceneRevision)) updateMeshTopology()
    if (controller.vortex.update(delta, simulation.press)) invalidate()
    controller.updateCamera(delta)
    controller.updatePivot()
  }, -2)
  // A positive priority takes over drawing, after every other update.
  useFrame(() => {
    // React must commit the replacement meshes before the first draw after a seek.
    if (simulation.seeking || (simulation.replayPaused && renderedRevision !== simulation.sceneRevision)) return
    if (!lit) return
    renderer.drawFrame(objects.current, effects.current, workpieces.current, size, orbit.current?.getDistance() ?? 12, simulation.elapsedSeconds)
    // One frame may already be queued when the view pauses.
    if (!paused) gl.domElement.style.visibility = ''
    if (!drawn.current && warmed.current && press.current?.children.length) {
      drawn.current = true
      onDrawn()
    }
  }, 1)
  const selectedId = selectedIds.at(-1)
  const selected = selectedId === undefined ? undefined : simulation.workpieces.get(selectedId)
  const { failedPiece } = simulation
  const gizmoMode = mode === 'scale' && !selected?.canResize ? 'translate' : mode
  const gizmoVisible = selectedIds.every(id => simulation.workpieces.get(id)?.lifecycle === 'active') && selected?.lifecycle === 'active' && (simulation.canSpawn || controller.manipulatingSelection)
  return (
    <>
      <LightingAndFloor renderer={renderer} quality={quality} onLit={onLit} />
      <OrbitControls ref={orbit} makeDefault target={homeTarget} minDistance={1.8} maxDistance={20} zoomSpeed={0.35}
        maxPolarAngle={Math.PI * 0.505} enableDamping dampingFactor={0.09}
        onChange={() => controller.limitCamera()} />
      {/* Everything the steel bed reflects. */}
      <group ref={objects}>
        <group ref={press}><Suspense><HydraulicPress simulation={simulation} /></Suspense></group>
        {/* Outside the press group: pieces are dropped onto a fixture, not blocked by it. */}
        <Suspense><BedFixture simulation={simulation} /></Suspense>
        <scene ref={workpieces}>
          {Array.from(simulation.workpieces.values(), (workpiece) => {
            const { surface, definition: { appearance } } = workpiece
            if (!appearance) return null
            const highlight = workpiece === failedPiece ? 'failed'
              : !simulation.replaying && selectedIds.includes(workpiece.id) ? 'selected' : undefined
            return (
              <group key={workpiece.id} userData={{ workpieceId: workpiece.id, material: workpiece.definition.id }}>
                {surface
                  ? <DeformableMesh key={surface.id} surface={surface} definition={workpiece.definition} highlight={highlight} />
                  : <RigidWorkpiece workpiece={workpiece} appearance={appearance} highlight={highlight} quality={quality} />}
              </group>
            )
          })}
        </scene>
        {/* Reflected in steel but excluded from solid depth and bounced light. */}
        <group ref={effects}>
          <primitive object={particles.group} />
          <group ref={previews} />
          <primitive object={controller.vortex.group} />
        </group>
      </group>
      <primitive object={controller.pivot} />
      <group ref={overlays}>
        <primitive object={controller.guides} />
        {gizmoVisible && <Gizmo interaction={controller} mode={gizmoMode} snapping={snapping} />}
      </group>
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
  const [drawn, setDrawn] = useState(false)
  const quality = qualityLevels[props.quality]
  return (
    <ViewportBoundary>
      {/* The scene behind glass is drawn separately. Half its resolution is enough through a refracting wall. */}
      <Canvas gl={{ stencil: true, transmissionResolutionScale: 0.5 }} resize={{ debounce: 0 }} frameloop={props.paused ? 'never' : 'demand'} shadows="basic" dpr={[1, quality.pixelRatio]} camera={{ position: homePosition, fov: 36, near: 0.1, far: 110 }}
        fallback={<div className="viewport-message" role="alert">This viewport requires WebGL.</div>}>
        <Scene {...props} onDrawn={() => setDrawn(true)} quality={quality} />
      </Canvas>
      {!drawn && <LoadingMessage />}
    </ViewportBoundary>
  )
}
