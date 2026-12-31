import {
  Color, Float32BufferAttribute, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute,
  Mesh, ShaderMaterial, Vector3, Vector4,
} from 'three'
import type { ToolContact } from '../objects/contactFracture'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { melonSize } from '../objects/catalogueSolids'
import { rindDeformation } from './fruitDent'
import { crackEdges, edgeStride } from './crackEdges'

// Reach is the fraction of the distance from the nearest seam to the
// farthest. Even at peak load some breaks stay hidden until separation.
const rind = { reach: 0.87, width: 1, opacity: 1, sheen: 0.12, shade: '#661819', light: '#ffe9a7' }
const ceramic = { reach: 0.66, width: 0.36, opacity: 0.34, sheen: 0.85, shade: '#625450', light: '#fff2db' }
const glass = { reach: 0.74, width: 0.40, opacity: 0.54, sheen: 1, shade: '#acccd1', light: '#f4ffff' }
const ice = { reach: 0.82, width: 0.86, opacity: 0.58, sheen: 0.32, shade: '#c2e0eb', light: '#f6ffff' }
const soap = { reach: 0.93, width: 0.62, opacity: 0.42, sheen: 0.05, shade: '#507860', light: '#9fc9ae' }
const masonry = { reach: 0.72, width: 0.62, opacity: 0.52, sheen: 0.10, shade: '#473b31', light: '#c2ac94' }

// One narrow strip per exposed edge, in one draw. Only the advancing front
// changes during a crush. Keep hairlines legible at the home camera distance.
export function crackMaterial() {
  return new ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      origin: { value: new Vector3() }, front: { value: 0 }, pixel: { value: 0 },
      response: { value: new Vector3() }, load: { value: 0 },
      shade: { value: new Color() }, glint: { value: new Color() }, lift: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 startPoint, endPoint, cutNormal;
      uniform float pixel, lift;
      varying vec3 at;
      varying float across, shine;
      void main() {
        at = mix(startPoint, endPoint, position.x);
        across = position.y;
        vec4 a = modelViewMatrix * vec4(startPoint, 1.);
        vec4 b = modelViewMatrix * vec4(endPoint, 1.);
        vec4 p = mix(a,b,position.x);
        // Match the workshop key. Both sides of a fracture catch the light.
        vec3 key = mat3(viewMatrix) * normalize(vec3(3., 7., 5.));
        vec3 halfVector = normalize(key - normalize(p.xyz));
        float alignment = abs(dot(normalMatrix * cutNormal, halfVector));
        shine = smoothstep(0.35, 0.95, alignment);
        vec2 axis = b.xy*a.z - a.xy*b.z;
        vec2 dir = axis / max(length(axis), 0.000001);
        float unit = -p.z * pixel / projectionMatrix[1][1];
        float width = max(unit, 0.003 * length(modelMatrix[0].xyz));
        p.xy += vec2(dir.y, -dir.x) * across * width;
        // A small depth bias bridges the difference between the collision
        // profile and the polished surface without moving the projected line.
        p.xyz *= 1.0 + lift / p.z;
        gl_Position = projectionMatrix * p;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 origin, shade, glint, response;
      uniform float front, load;
      varying vec3 at;
      varying float across, shine;
      void main() {
        float age = front - distance(at, origin);
        // Object-space variation fades sections of real seams without
        // displacing them. It stays fixed as the workpiece or camera moves.
        vec2 bands = abs(fract(vec2(dot(at, vec3(2.7, -3.2, 1.8)),
                                    dot(at, vec3(5.1, 2.4, -4.7)))) * 2. - 1.);
        float patchiness = dot(bands, vec2(0.65, 0.35));
        float openAmount = smoothstep(0.0, 0.14, age) * smoothstep(0.16, 0.64, patchiness);
        float width = response.x * (0.32 + 0.68 * load) * openAmount;
        // Integrate a subpixel hairline over the pixel, including both edges.
        float span = max(0.001, fwidth(across));
        float coverage = clamp((width - abs(across)) / span + 0.5, 0., min(1., 2. * width / span));
        float sheen = response.z;
        float reflection = shine * sheen;
        float opacity = response.y * load * (1. - 0.54 * sheen + 0.54 * reflection);
        gl_FragColor = vec4(mix(shade, glint, reflection), opacity * coverage);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
}

export function surfaceCracks(definition: WorkpieceDefinition, contact: ToolContact) {
  const edges = crackEdges(definition)
  if (!edges.length) return
  const geometry = new InstancedBufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute([0,-1,0, 1,-1,0, 1,1,0, 0,1,0], 3))
  geometry.setIndex([0,1,2, 0,2,3])
  const data = new InstancedInterleavedBuffer(new Float32Array(edges), edgeStride, 1)
  geometry.setAttribute('startPoint', new InterleavedBufferAttribute(data, 3, 0))
  geometry.setAttribute('endPoint', new InterleavedBufferAttribute(data, 3, 3))
  geometry.setAttribute('cutNormal', new InterleavedBufferAttribute(data, 3, 6))
  geometry.instanceCount = data.count
  const material = crackMaterial()
  const { origin, front, pixel, shade, glint, lift, response, load } = material.uniforms
  const { id } = definition
  const finish = id === 'melon' ? rind : id === 'soap' ? soap : id === 'ice' ? ice : id === 'glass' || id === 'bulb' ? glass
    : id === 'brick' || id === 'concrete' ? masonry : ceramic
  shade.value.set(finish.shade)
  glint.value.set(finish.light)
  response.value.set(finish.width, finish.opacity, finish.sheen)
  const scale = definition.size?.factor ?? 1
  lift.value = scale * (definition.id === 'piggy' ? 0.001 : 0.006)
  const hit = origin.value.fromArray(contact.point)
  // Flat heads can land over an empty mouth. Begin at the nearest seam.
  let near = Infinity, far = 0
  const a = new Vector3(), b = new Vector3()
  for (let i = 0; i < edges.length; i += edgeStride) {
    a.fromArray(edges, i).sub(hit)
    b.fromArray(edges, i + 3).sub(hit)
    far = Math.max(far, a.lengthSq(), b.lengthSq())
    b.sub(a)
    const t = Math.max(0, Math.min(1, -a.dot(b) / Math.max(b.lengthSq(), 1e-12)))
    near = Math.min(near, a.addScaledVector(b, t).lengthSq())
  }
  const first = Math.sqrt(near), travel = (Math.sqrt(far) - first) * finish.reach
  const mesh = new Mesh(geometry, material)
  mesh.scale.setScalar(scale)
  mesh.frustumCulled = false
  mesh.raycast = () => {}
  const compression = definition.representation === 'rigid' && definition.material.fracture?.compressionBeforeSplit
  let last = -1
  const viewport = new Vector4()
  mesh.onBeforeRender = renderer => { pixel.value = 2 / renderer.getCurrentViewport(viewport).w }
  return {
    mesh,
    update(progress: number) {
      if (id === 'melon' && compression) {
        const opening = Math.max(0, (progress - 0.62) / 0.38)
        if (opening && progress !== last) {
          const diameter = melonSize.width
          const move = rindDeformation(contact, diameter / 2, diameter * (1 - progress * compression), 1)
          for (let i = 0; i < edges.length; i += edgeStride) {
            for (const j of [i, i + 3]) {
              move(a.fromArray(edges, j).setLength(diameter / 2))
              a.toArray(data.array, j)
            }
          }
          data.needsUpdate = true
          last = progress
        }
        progress = opening
      }
      mesh.visible = progress > 0
      load.value = progress
      front.value = first + Math.sqrt(progress) * travel
    },
    dispose() { geometry.dispose(); material.dispose() },
  }
}
