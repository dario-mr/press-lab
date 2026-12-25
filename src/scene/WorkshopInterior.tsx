import { useThree } from '@react-three/fiber'
import { use, useLayoutEffect } from 'react'
import { loadHall, reflectInFloor } from '../rendering/hallModel'

export function WorkshopInterior() {
  const { gl, invalidate } = useThree()
  const { hall, floor } = use(loadHall())
  // Before the first frame, which the floor cannot draw without its reflection.
  useLayoutEffect(() => {
    const reflection = reflectInFloor(gl, hall, floor)
    invalidate()
    return () => reflection.dispose()
  }, [gl, hall, floor, invalidate])
  return <>
    <primitive object={hall} />
    <primitive object={floor} />
  </>
}
