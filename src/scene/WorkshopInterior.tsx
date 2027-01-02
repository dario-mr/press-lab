import type { WorkshopRenderer } from '../rendering/workshopRenderer'
import { hallReflections } from '../rendering/hallReflections'
import { hallBackdrop } from '../rendering/hallFocus'
import { useThree } from '@react-three/fiber'
import { use, useLayoutEffect, useMemo } from 'react'
import { detailFloor, dustFragment, dustTime, dustVertex, loadHall, reflectInFloor } from '../rendering/hallModel'
import { qualityLevels, type Quality } from '../rendering/quality'

// Fixed scatter keeps the room identical across restarts without sharing the solver's random state.
const dust = new Float32Array(400 * 3)
for (let i = 0; i < dust.length; i += 3) {
  dust[i] = -17 + 18 * ((i * 0.75487766) % 1)
  dust[i + 1] = 5 * ((i * 0.56984029) % 1)
  dust[i + 2] = -24 + 19 * ((i * 0.41421356) % 1)
}

export function WorkshopInterior({ quality, renderer, onLit }: { quality: Quality; renderer: WorkshopRenderer; onLit: () => void }) {
  const { gl, scene, invalidate } = useThree()
  const { hall, floor } = use(loadHall())
  const high = quality === qualityLevels.high
  const backdrop = useMemo(() => high ? hallBackdrop(hall) : undefined, [high, hall])
  useLayoutEffect(() => detailFloor(floor, quality.floor), [floor, quality])
  useLayoutEffect(() => {
    renderer.setInterior({ floor, backdrop })
    return () => {
      renderer.setInterior(undefined)
      backdrop?.dispose()
    }
  }, [renderer, floor, backdrop])
  // Before the first frame, which the floor cannot draw without its reflection.
  useLayoutEffect(() => {
    const reflection = reflectInFloor(gl, hall, floor)
    const probe = hallReflections(gl, hall)
    scene.environment = probe.texture
    scene.environmentIntensity = 1.25
    onLit()
    invalidate()
    return () => {
      scene.environment = null
      reflection.dispose()
      probe.dispose()
    }
  }, [gl, scene, hall, floor, onLit, invalidate])
  return <>
    <primitive object={backdrop?.mesh ?? hall} />
    <primitive object={floor} />
    <points raycast={() => {}}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[dust, 3]} />
      </bufferGeometry>
      <shaderMaterial transparent depthWrite={false} uniforms-seconds={dustTime}
        vertexShader={dustVertex} fragmentShader={dustFragment} />
    </points>
  </>
}
