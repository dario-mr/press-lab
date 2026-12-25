import { BackSide, BoxGeometry, Color, DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, PMREMGenerator, Scene, type WebGLRenderer } from 'three'

type Point = [number, number, number]

/**
 * What steel, glass and glossy paint reflect: a dim hall under rows of strip lamps, with daylight from its windows.
 * A flat plate shows one part of the hall at a time, so for those every side is alike, and none turns the plate white.
 */
export function hallReflections(renderer: WebGLRenderer, even = false) {
  const hall = new Scene()
  const plane = new PlaneGeometry()
  function panel(color: string, brightness: number, [width, height]: [number, number], at: Point, facing: Point = [0, 0.5, 0]) {
    const mesh = new Mesh(plane, new MeshBasicMaterial({ color: new Color(color).multiplyScalar(brightness), side: DoubleSide }))
    mesh.scale.set(width, height, 1)
    mesh.position.set(...at)
    mesh.lookAt(...facing)
    hall.add(mesh)
  }
  const walls = new Mesh(new BoxGeometry(24, 9, 24), new MeshBasicMaterial({ color: '#64696b', side: BackSide }))
  walls.position.y = 3.6
  hall.add(walls)
  panel('#5c5a55', 0.8, [24, 24], [0, -1.2, 0], [0, 10, 0])
  // The press around the object: its bright bed underneath and a column on each side.
  panel('#aab6ba', 0.75, [2, 2], [0, -0.45, 0], [0, 10, 0])
  for (const x of [-1.2, 1.2]) panel('#bd862e', 0.45, [0.5, 2.4], [x, 0.75, 0], [0, 0.75, 0])
  // Bright edges of the guide rails against the dark frame break up the
  // otherwise uniform band around the piston and other curved metal.
  if (!even) {
    for (const side of [-1, 1]) {
      panel('#25282c', 0.6, [0.42, 2.4], [side * 0.78, 0.45, 0.87])
      panel('#deefff', side < 0 ? 2.4 : 1.2, [0.16, 2.4], [side * 0.62, 0.45, 0.93])
    }
  }
  for (const x of [-5, 0, 5]) panel('#fff1dc', 9, [0.6, 17], [x, 7.6, 0], [x, 0, 0.001])
  panel('#c6d9e8', even ? 2 : 3.6, [14, 4], [-11.5, 4, 0])
  panel('#c6d9e8', 2, [18, 3], [0, 4.6, -11.5])
  panel('#c6d9e8', 2, [14, 3], [11.5, 4.6, 0])
  // Behind the default camera, to light the faces it sees.
  if (even) panel('#c6d9e8', 2, [18, 3], [0, 4.6, 11.5])
  else panel('#fff0dd', 3.6, [14, 4.5], [3, 3.8, 11.5])

  const generator = new PMREMGenerator(renderer)
  const target = generator.fromScene(hall, 0.012)
  generator.dispose()
  hall.traverse(object => {
    if (!(object instanceof Mesh)) return
    object.geometry.dispose()
    object.material.dispose()
  })
  return target
}
