import type { Camera, Object3D, Scene, WebGLRenderer } from 'three'
import { ambientPass } from './ambientLight'
import { bedMirrors } from './bedMirror'
import { focusDistance, viewportHeight, type hallBackdrop } from './hallFocus'
import { dustTime, hallDefocus } from './hallModel'
import { qualityLevels, type Quality } from './quality'

/** One viewport. The interior registers its floor and cached backdrop once its assets load. */
export function workshopRenderer(gl: WebGLRenderer, scene: Scene, camera: Camera) {
  const ambient = ambientPass(gl)
  const mirrors = bedMirrors(gl)
  let interior: { floor: Object3D; backdrop?: ReturnType<typeof hallBackdrop> } | undefined
  let quality = qualityLevels.high

  // Warm-up and thumbnails reuse the last reflection.
  function drawView(objects: Object3D | null, effects: Object3D | null) {
    if (objects && quality === qualityLevels.high) {
      const solid = interior ? [objects, interior.floor] : [objects]
      ambient.draw(scene, solid, effects ? [effects] : [], camera, gl.domElement.width / 2, gl.domElement.height / 2)
    }
    try {
      gl.render(scene, camera)
    } finally {
      ambient.finish()
    }
  }

  return {
    setQuality(level: Quality) {
      quality = level
      mirrors.setResolution(level.bedReflection)
      gl.transmissionResolutionScale = level.behindGlass
    },
    setInterior(value: typeof interior) {
      interior = value
    },
    drawView,
    drawFrame(objects: Object3D | null, effects: Object3D | null, pieces: Scene | null,
      size: { width: number; height: number }, distance: number, time: number) {
      const close = Math.max(0, Math.min(1, (10 - distance) / 6))
      const high = quality === qualityLevels.high
      dustTime.value = time
      focusDistance.value = distance
      viewportHeight.value = high ? size.height : 0
      hallDefocus.value = high ? 0 : close * 2.4
      gl.toneMappingExposure = 0.93 + 0.08 * close
      if (size.width && size.height) interior?.backdrop?.draw(gl, camera, Math.ceil(size.width), Math.ceil(size.height))
      if (objects) mirrors.draw(scene, camera, objects, pieces)
      drawView(objects, effects)
    },
    dispose() {
      ambient.dispose()
      mirrors.dispose()
    },
  }
}

export type WorkshopRenderer = ReturnType<typeof workshopRenderer>
