import { Quaternion, Vector4, type BufferGeometry, type MeshStandardMaterial } from 'three'
import shape from '../assets/models/soap.json'
import { soapMarks, type Dent } from '../objects/soap'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { headBorder as border, pressHeads, type PressHead } from '../simulation/pressHeads'
import { applyMasonry } from './masonryFinish'
import { lip, raised, toolFrame, toolSkin } from './soapPiece'
import { surfaceNoise } from './surfaceNoise'
import { masonryMaps } from './workpieceAssets'

const { half, corner, edge, bow, crown, stamp, grid } = shape
const { wedge, point, cylinder } = pressHeads
const float = (value: number) => value.toFixed(5)
const heads: PressHead[] = ['flat', 'cylinder', 'wedge', 'point']

const noMarks = () => ({
  dentTip: { value: Array.from({ length: soapMarks }, () => new Vector4()) },
  dentTurn: { value: Array.from({ length: soapMarks }, () => new Vector4()) },
  dentHead: { value: new Int32Array(soapMarks) },
})
const marks = new WeakMap<MeshStandardMaterial, ReturnType<typeof noMarks> & { shown?: readonly Dent[] }>()

/** Shades the marks of the tools on a bar or on its pieces. */
export function markSoap(material: MeshStandardMaterial, dents: readonly Dent[] = []) {
  const uniforms = marks.get(material)
  if (!uniforms || uniforms.shown === dents) return
  uniforms.shown = dents
  uniforms.dentTip.value.forEach((tip, i) => {
    const dent = dents[i]
    if (!dent) return tip.setW(0)
    tip.set(...dent.tip, dent.scale)
    uniforms.dentTurn.value[i].fromArray(dent.rotation)
    uniforms.dentHead.value[i] = heads.indexOf(dent.head)
  })
}

/**
 * Milled soap: a smooth stamped skin with chalky scuffs, over a paler inside in thin layers. The skin is
 * found from the same shape as in soapPiece.ts, so the edges of a mark are sharper than the mesh.
 */
export function applySoap(material: MeshStandardMaterial, scale: number, broken: boolean) {
  applyMasonry(material, {
    maps: masonryMaps.soap, key: broken ? 'soapBreak' : 'soap', scale,
    declare: /* glsl */ `
      uniform vec4 dentTip[${soapMarks}];
      uniform vec4 dentTurn[${soapMarks}];
      uniform int dentHead[${soapMarks}];
      varying float vFlattened;
      ${surfaceNoise}
      float rounded(float a, float b, float radius) {
        return length(max(vec2(a, b) + radius, 0.0)) + min(max(a, b) + radius, 0.0) - radius;
      }
      float barSkin(vec3 q) {
        vec3 e = abs(q), s = e / vec3(${half.map(float).join(', ')});
        s *= s;
        float side = rounded(e.x - ${float(half[0])} + ${float(bow[0])} * s.z + ${float(bow[2])} * s.y,
          e.z - ${float(half[2])} + ${float(bow[1])} * s.x + ${float(bow[2])} * s.y, ${float(corner)});
        return rounded(side, e.y - ${float(half[1])} + ${float(crown)} * min(s.x + s.z, 1.6), ${float(edge)});
      }
      float toolSkin(int head, vec3 q) {
        if (head == 0) return -q.y;
        if (head == 1) return rounded(length(q.xz) - ${float(cylinder.radius)}, -q.y, ${float(border)});
        bool blade = head == 2;
        vec2 n = normalize(blade ? vec2(${float(wedge.length)}, ${float(wedge.halfWidth)}) : vec2(${float(point.length)}, ${float(point.radius)}));
        float flank = (blade ? abs(q.x) : length(q.xz)) * n.x - (q.y - ${float(border)}) * n.y - ${float(border)};
        return blade ? rounded(flank, abs(q.z) - ${float(wedge.halfLength)}, ${float(border)}) : flank;
      }
      vec3 unturned(vec4 turn, vec3 q) { return q + 2.0 * cross(turn.xyz, cross(turn.xyz, q) - turn.w * q); }
      float soapDepth(vec3 q) {
        // The two halves of the die meet in a thin raised line.
        float line = q.y / 0.0045;
        float skin = barSkin(q) - 0.0022 * exp(-line * line);
        for (int i = 0; i < ${soapMarks}; i++) {
          float size = dentTip[i].w;
          if (size == 0.0) break;
          vec3 up = unturned(vec4(-dentTurn[i].xyz, dentTurn[i].w), vec3(0.0, 1.0, 0.0));
          vec3 from = q - dentTip[i].xyz;
          float away = toolSkin(dentHead[i], unturned(dentTurn[i], from) * size) / size;
          if (dentHead[i] > 0) {
            float below = dot(abs(up), vec3(${half.map(float).join(', ')})) - dot(up, q);
            float ring = (away - ${float(lip.away)}) / ${float(lip.width)};
            skin -= ${float(lip.height)} * exp(-ring * ring) * clamp((0.08 - below) / 0.05, 0.0, 1.0);
          }
          skin = eased(skin, -away, dentHead[i] > 0 ? 0.005 : 0.012);
        }
        return -skin;
      }
    `,
    depth: 'soapDepth',
    shade: /* glsl */ `
      vec3 p = vMasonry;
      Masonry cut = sampleMasonry(breakColor, breakNormal, p, vec3(0.0), meshNormal, 1.0, 4.0);
      float fresh = ${broken ? 'smoothstep(0.004, 0.009, soapDepth(p) + 0.002 * (cut.pores - 1.0))' : '0.0'};
      // A flattened piece no longer faces the way its skin did.
      vec3 facing = normalize(mix(skinDirection(p), meshNormal, vFlattened));
      float cloud = grain(p * 3.1 + 7.0), mid = grain(p * 14.0 + 2.0);

      // Faint streaks from the plodder run along the bar.
      float streak = grain(p * vec3(1.6, 24.0, 11.0) + 4.0);
      vec3 skin = mix(vec3(0.255, 0.5, 0.37), vec3(0.31, 0.572, 0.43), 0.6 * cloud + 0.4 * streak);
      // Handling leaves chalky scuffs on the seam, the eased edges and the corners.
      vec3 e = abs(p);
      float seam = exp(-pow(p.y / 0.012, 2.0));
      float rim = smoothstep(0.115, 0.15, e.y) * max(smoothstep(0.38, 0.44, e.x), smoothstep(0.215, 0.27, e.z));
      float corners = smoothstep(0.58, 0.72, e.x + e.z * 0.9);
      float patches = smoothstep(0.35, 0.62, grain(p * 9.0 + 40.0));
      float flecks = smoothstep(0.54, 0.78, grain(p * 80.0 + 15.0) * 0.65 + grain(p * 34.0) * 0.35);
      float scuff = clamp(flecks * (0.75 * (seam + rim) * patches + 0.45 * corners * patches), 0.0, 1.0);
      skin = mix(skin, vec3(0.68, 0.83, 0.74), 0.8 * scuff);

      // The stamp, unless a tool has pressed it flat.
      vec2 at = 0.5 + vec2(p.x, -p.z) / vec2(${stamp.map(float).join(', ')});
      vec3 mark = texture2D(skinNormal, at).rgb;
      float sunk = step(0.1, p.y) * step(max(abs(at.x - 0.5), abs(at.y - 0.5)), 0.5)
        * smoothstep(-0.0008, 0.0008, 0.0125 * mark.b + barSkin(p) - 0.001);
      vec3 outer = vec3(mark.x - 0.5, 0.0, mark.y - 0.5) * 8.0 * sunk;
      skin *= 1.0 - 0.3 * mark.b * sunk;

      // Milling folds the soap into thin layers, which show where it breaks.
      vec3 q = p + 0.05 * (vec3(grain(p * 3.7 + 9.0), grain(p * 3.7 + 31.0), grain(p * 3.7 + 57.0)) - 0.5) * 0.6;
      float fold = sqrt(q.y * q.y * 3.2 + q.z * q.z * 0.75) + 0.035 * q.x;
      float phase = fold * 150.0 + 4.0 * grain(q * 5.0);
      float layered = smoothstep(0.35, 0.75, grain(p * 8.0 + 60.0));
      vec3 inside = cut.color * vec3(0.95, 1.0, 1.02) * (0.97 + 0.045 * layered * sin(phase)) * mix(0.75, 1.0, cut.pores);
      vec3 inner = 2.1 * cut.slope + 0.022 * layered * cos(phase) * vec3(0.0, 3.2 * q.y, 0.75 * q.z) / max(fold, 0.05);
      // The workshop lamps are brighter than daylight.
      diffuseColor.rgb = mix(skin, inside, fresh) * 0.55;
    `,
    roughness: 'mix(0.42 + 0.1 * mid + 0.3 * scuff, 0.68, fresh)',
  })
  const finish = material.onBeforeCompile
  const uniforms = noMarks()
  marks.set(material, uniforms)
  material.onBeforeCompile = function (shader, renderer) {
    finish.call(this, shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = 'attribute float flattened;\nvarying float vFlattened;\n'
      + shader.vertexShader.replace('vMasonry = ', 'vFlattened = flattened;\nvMasonry = ')
  }
}

/** How far a head's surface rises above its tip, off to the side, at its real size. */
const rise: Record<PressHead, (x: number, z: number) => number> = {
  flat: () => 0,
  point: (x, z) => Math.hypot(x, z) * point.length / point.radius,
  wedge: (x, z) => Math.abs(z) >= wedge.halfLength ? Infinity : Math.abs(x) * wedge.length / wedge.halfWidth,
  cylinder: (x, z) => Math.hypot(x, z) >= cylinder.radius ? Infinity : 0,
}

/** Moves a vertex beside an upright wall onto its rim or its foot, which the even mesh would leave jagged. */
function toWall(distance: number, wall: number, spacing: number) {
  const inside = wall - distance
  return Math.abs(inside) < 0.6 * spacing ? wall + 1e-6 : inside > 0 && inside < 1.6 * spacing ? wall - 0.1 * spacing : distance
}

/** Presses the marks into the mesh of a whole bar, always from its shape at rest. */
export function soapShaper(geometry: BufferGeometry, definition: WorkpieceDefinition) {
  const { position } = geometry.attributes
  const size = definition.size?.factor ?? 1
  const rest = position.array.slice()
  // The skin is shaded from where it lies now.
  geometry.setAttribute('restPosition', position)
  let shown: readonly Dent[] = []
  return (dents: readonly Dent[] = []) => {
    if (dents === shown) return
    shown = dents
    const points = position.array
    points.set(rest)
    for (const dent of dents) {
      const { e, top, up } = toolFrame(dent)
      const { head, scale } = dent
      for (let i = 0; i < points.length; i += 3) {
        const x = points[i] / size, y = points[i + 1] / size, z = points[i + 2] / size
        const height = e[1] * x + e[5] * y + e[9] * z + e[13]
        if (height < -0.02) continue
        const from = [(e[0] * x + e[4] * y + e[8] * z + e[12]) * scale, (e[2] * x + e[6] * y + e[10] * z + e[14]) * scale]
        let [across, along] = from
        if (height > 0 && head === 'cylinder') {
          const radius = Math.hypot(across, along)
          const moved = toWall(radius, cylinder.radius, grid * scale) / Math.max(radius, 1e-9)
          across *= moved
          along *= moved
        } else if (head === 'wedge' && height * scale > Math.abs(across) * wedge.length / wedge.halfWidth) {
          along = Math.sign(along) * toWall(Math.abs(along), wedge.halfLength, grid * scale)
        }
        const surface = rise[head](across, along) / scale
        let shift = 0
        if (height > surface) shift = surface - height
        else if (head !== 'flat') shift = raised(top - height, toolSkin(head, across, height * scale, along) / scale)
        for (let a = 0; a < 3; a++) points[i + a] += (up[a] * shift + (e[4 * a] * (across - from[0]) + e[4 * a + 2] * (along - from[1])) / scale) * size
      }
    }
    position.needsUpdate = true
    geometry.computeVertexNormals()
  }
}
