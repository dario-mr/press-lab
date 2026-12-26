import {
  type BufferGeometry, CatmullRomCurve3, LatheGeometry, MeshStandardMaterial, TubeGeometry, Vector2, Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { socketTop } from '../objects/bulb'
import type { FragmentGeometry } from '../objects/cuboidFracture'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { dropFlatTriangles } from './flatTriangles'

type Size = WorkpieceDefinition['dimensions']

function turn({ width, height }: Size, rings: number[][], sides = 48) {
  // Rings that end on the axis close in a point.
  return dropFlatTriangles(new LatheGeometry(rings.map(([r, y]) => new Vector2(r * width, y * height)), sides))
}

export function screw(size: Size) {
  const thread = Array.from({ length: 65 }, (_, i) => [0.204, -0.451 + 0.167 * i / 64])
  const mesh = turn(size, [
    [0, -0.5], [0.081, -0.5], [0.09, -0.493], [0.09, -0.487], [0.117, -0.485],
    [0.176, -0.457], [0.177, -0.452], ...thread,
    [0.22, -0.281], [0.225, -0.277], [0.225, -0.265], [0.217, socketTop], [0, socketTop],
  ], 64)
  const p = mesh.attributes.position
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / size.height
    const t = (y + 0.451) / 0.167
    if (t <= 0 || t >= 1) continue
    const x = p.getX(i), z = p.getZ(i)
    const r = 1 - 0.094 * Math.min(1, t * 11, (1 - t) * 11) * Math.cos(10 * Math.PI * t - Math.atan2(x, z))
    p.setXYZ(i, x * r, p.getY(i), z * r)
  }
  mesh.computeVertexNormals()
  return mesh
}

// Generate these only on fracture, when the opaque envelope opens.
export function lampInsert(size: Size, cell: FragmentGeometry) {
  const { width, height } = size
  const parts: BufferGeometry[] = [screw(size)]
  if (cell.bulbBase === 'stem') {
    parts.push(turn(size, [[0.15, socketTop], [0.072, -0.22], [0.065, 0.01], [0.04, 0.034],
      [0.019, 0.046], [0.022, 0.129], [0.033, 0.14], [0, 0.15]], 24))
    const wire = (points: number[][], radius: number, steps: number) => {
      const path = points.map(([x, y, z]) => new Vector3(x * width, y * height, z * width))
      parts.push(new TubeGeometry(new CatmullRomCurve3(path), steps, radius * width, 5))
    }
    for (const s of [-1, 1]) {
      wire([[s * 0.034, 0, 0], [s * 0.075, 0.073, 0], [s * 0.24, 0.127, 0], [s * 0.245, 0.218, 0]], 0.009, 14)
      wire([[0, 0.136, 0], [s * 0.108, 0.208, 0]], 0.005, 3)
    }
    wire(Array.from({ length: 193 }, (_, i) => {
      const t = i / 96 - 1
      return [0.245 * t, 0.205 + 0.013 * t * t + 0.006 * Math.sin(24 * Math.PI * t), 0.01 * Math.cos(24 * Math.PI * t)]
    }), 0.004, 192)
  }
  const mesh = mergeGeometries(parts).toNonIndexed()
  for (const part of parts) part.dispose()
  const p = mesh.attributes.position
  mesh.setAttribute('restPosition', p.clone())
  if (cell.bulbBase === 'folded') {
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / height + 0.5
      const x = p.getX(i), z = p.getZ(i)
      const flare = 1.08 + 0.14 * Math.sin(y * 85 + Math.atan2(z, x))
      p.setXYZ(i, x * flare, height * (y * 0.2375 - 0.5), z * flare)
    }
    mesh.computeVertexNormals()
  }
  mesh.addGroup(0, p.count, 0)
  return mesh.translate(0, -cell.center.y, 0)
}

export function applyLampFinish(material: MeshStandardMaterial, size: Size) {
  material.customProgramCacheKey = () => 'bulb'
  material.onBeforeCompile = shader => {
    shader.uniforms.lampSize = { value: [size.width, size.height, size.depth] }
    shader.vertexShader = `
      attribute vec3 restPosition;
      uniform vec3 lampSize;
      varying vec3 vLamp;
      ${shader.vertexShader}`.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vLamp = restPosition / lampSize;
      `)
    shader.fragmentShader = `
      varying vec3 vLamp;
      ${shader.fragmentShader}`.replace('#include <color_fragment>', `
        #include <color_fragment>
        bool screw = vLamp.y <= ${socketTop + 0.00001};
        bool insert = vLamp.y < 0.23 && length(vLamp.xz) < 0.31 && vLamp.y > -0.02;
        bool stem = (insert && length(vLamp.xz) < 0.07 && vLamp.y < 0.151)
          || (vLamp.y < -0.02 && length(vLamp.xz) < 0.16);
        bool insulator = vLamp.y < -0.452 && vLamp.y > -0.487;
        if (screw) diffuseColor.rgb = insulator ? vec3(0.012) : vec3(0.56, 0.50, 0.41);
        else if (stem) diffuseColor.rgb = vec3(0.29, 0.43, 0.47);
        else if (insert) diffuseColor.rgb = vec3(0.07, 0.041, 0.023);
      `).replace('#include <metalnessmap_fragment>', `
        #include <metalnessmap_fragment>
        if (screw && !insulator) metalnessFactor = 0.91;
      `).replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        if (screw || stem) roughnessFactor = stem ? 0.12 : 0.245;
      `)
  }
}
