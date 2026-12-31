import {
  AmbientLight, Group, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGLRenderer,
} from 'three'
import { ambientPass, ambientShade } from '../src/rendering/ambientLight'

// Two triangles of one mesh, just in front of a white receiver. Only the black triangle casts shade.
export function sampleAmbient() {
  const gl = new WebGLRenderer()
  const size = 128
  gl.setSize(size, size)
  const camera = new PerspectiveCamera(50, 1, 0.1, 10)
  camera.position.z = 2
  const scene = new Scene()
  const objects = new Group()
  scene.add(objects, new AmbientLight(0xffffff, 1))
  const white = new MeshStandardMaterial()
  white.onBeforeCompile = (shader, renderer) => ambientShade(shader, renderer, 'press')
  const receiver = new Mesh(new PlaneGeometry(4, 4), white)
  const panel = new PlaneGeometry(1, 1)
  panel.addGroup(0, 3, 0)
  panel.addGroup(3, 3, 1)
  const glass = new MeshPhysicalMaterial({ transmission: 1 })
  const blocker = new Mesh(panel, [new MeshStandardMaterial({ color: 0 }), glass])
  blocker.position.z = 0.08
  objects.add(receiver, blocker)
  const pass = ambientPass(gl)
  const pixels = new Uint8Array(size * size * 4)
  function read() {
    gl.render(scene, camera)
    const context = gl.getContext()
    context.readPixels(0, 0, size, size, context.RGBA, context.UNSIGNED_BYTE, pixels)
    // Compare the receiver just outside the left and right edges.
    const red = (x: number) => pixels[(64 * size + x) * 4]
    return [red(26), red(101)]
  }
  pass.draw(scene, [objects], [], camera, size / 2, size / 2)
  blocker.visible = false
  const shaded = read()
  // All four depth samples now belong to a different surface.
  receiver.position.z = 0.4
  const moved = read()
  pass.finish()
  const neutral = read()
  pass.dispose()
  gl.dispose()
  return { shaded, moved, neutral }
}
