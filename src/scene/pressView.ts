import type { PerspectiveCamera } from 'three'

export const homePosition: [number, number, number] = [0, 4.9, 11]
export const homeTarget: [number, number, number] = [0, 2.03, 0]

/** Keep the raised rod in view and the front of the bed above the floating controls. */
export function framePress(camera: PerspectiveCamera, width: number, height: number) {
  // The home view leaves 19% below the bed. Reserve at least the control
  // bar and a small gap on short screens, shifting the centre up to match.
  const inset = Math.max(0, 56 - height * 0.15)
  const span = Math.min(height - inset, width / 0.85)
  camera.aspect = width / height
  camera.fov = Math.atan(Math.tan(36 * Math.PI / 360) * height / span) * 360 / Math.PI
  if (inset) camera.setViewOffset(width, height, 0, inset / 2, width, height)
  else camera.clearViewOffset()
}
