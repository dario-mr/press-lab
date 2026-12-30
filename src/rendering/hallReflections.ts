import { Color, DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, PMREMGenerator, Scene, type Group, type WebGLRenderer } from 'three'
import { floorY } from '../simulation/rig.mjs'

/** One linear, half-float probe for the press and workpieces. The exported
 * luminaires retain their HDR emission. The baked walls need a little lift. */
export function hallReflections(renderer: WebGLRenderer, workshop: Group) {
  const hall = new Scene()
  const copy = workshop.clone()
  const walls = copy.getObjectByName('hall') as Mesh<PlaneGeometry, MeshBasicMaterial>
  walls.material = walls.material.clone()
  walls.material.color.multiplyScalar(1.6)
  hall.add(copy)
  const plane = new PlaneGeometry()
  const panels: MeshBasicMaterial[] = []
  function panel(color: string, brightness: number, width: number, height: number, x: number, y: number, z: number) {
    const material = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(brightness), side: DoubleSide })
    panels.push(material)
    const mesh = new Mesh(plane, material)
    mesh.scale.set(width, height, 1)
    mesh.position.set(x, y, z)
    mesh.lookAt(0, y < 0 ? 10 : y, 0)
    hall.add(mesh)
  }
  // Nearby shapes missing from the static hall. Leave the moving load to the bed mirror.
  panel('#756f65', 0.9, 66, 66, 0, floorY, 0)
  panel('#aab6ba', 0.75, 2, 2, 0, -0.45, 0)
  for (const side of [-1, 1]) {
    panel('#bd862e', 0.55, 0.5, 2.4, side * 1.2, 0.75, 0)
    panel('#25282c', 0.6, 0.42, 2.4, side * 0.78, 0.45, 0.87)
    panel('#deefff', 1.6, 0.16, 2.4, side * 0.62, 0.45, 0.93)
  }
  const generator = new PMREMGenerator(renderer)
  const target = generator.fromScene(hall, 0.012, 0.1, 100)
  generator.dispose()
  walls.material.dispose()
  plane.dispose()
  for (const material of panels) material.dispose()
  return target
}
