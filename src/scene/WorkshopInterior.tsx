import { hallReflections } from '../rendering/hallReflections'
import { useThree } from '@react-three/fiber'
import { use, useLayoutEffect } from 'react'
import { loadHall, reflectInFloor } from '../rendering/hallModel'

export function WorkshopInterior() {
  const { gl, scene, invalidate } = useThree()
  const { hall, floor } = use(loadHall())
  // Before the first frame, which the floor cannot draw without its reflection.
  useLayoutEffect(() => {
    const reflection = reflectInFloor(gl, hall, floor)
    const probe = hallReflections(gl, hall)
    scene.environment = probe.texture
    scene.environmentIntensity = 1.25
    invalidate()
    return () => {
      scene.environment = null
      reflection.dispose()
      probe.dispose()
    }
  }, [gl, scene, hall, floor, invalidate])
  return <>
    <primitive object={hall} />
    <primitive object={floor} />
  </>
}
