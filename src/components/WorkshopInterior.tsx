import { useEffect, useMemo } from 'react'
import { CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, type MeshStandardMaterial } from 'three'
import { floorY } from '../simulation/rig.mjs'

// Two service bays per wall. Bake the distant details and lighting into one
// shared facade instead of rendering hundreds of small fixtures every frame.
function serviceBays() {
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 1024
  const ctx = canvas.getContext('2d')!
  function rect(color: string | CanvasGradient, x: number, y: number, w: number, h: number) {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }
  rect('#36454d', 0, 0, 2048, 1024)
  for (let x = 0; x < 2048; x += 16) {
    rect('#2f3f46', x, 0, 5, 1024)
    rect('#41515a', x + 5, 0, 2, 1024)
  }
  // High windows and their steel mullions.
  rect('#192930', 0, 275, 2048, 264)
  const sky = ctx.createLinearGradient(0, 280, 0, 530)
  sky.addColorStop(0, '#708897')
  sky.addColorStop(1, '#abc1c7')
  for (let x = 0; x < 2048; x += 64) {
    for (let y = 284; y < 530; y += 82) rect(sky, x + 4, y, 56, 76)
  }
  rect('#223037', 0, 833, 2048, 191)
  rect('#947139', 0, 833, 2048, 9)
  for (const y of [555, 578, 603]) {
    rect('#17262c', 0, y, 2048, 15)
    rect('#526068', 0, y, 2048, 5)
    for (let x = 0; x < 2048; x += 128) rect('#243138', x, y - 3, 7, 18)
  }
  // Roller shutter, jambs and warning posts.
  rect('#16252c', 618, 640, 812, 384)
  for (let y = 672; y < 1024; y += 16) rect('#405057', 648, y, 752, 13)
  for (const x of [588, 1440]) {
    rect('#ac823a', x, 935, 18, 89)
    rect('#222d31', x, 947, 18, 12)
    rect('#222d31', x, 976, 18, 12)
  }
  for (const x of [120, 1570]) {
    for (const offset of [26, 43, 61]) rect('#182930', x + offset, 616, 7, 210)
    for (let i = 0; i < 3; i++) {
      const door = x + i * 92
      rect('#18262c', door, 804, 92, 220)
      rect('#45545a', door + 4, 810, 85, 204)
      rect('#1a2a31', door + 72, 895, 6, 32)
      for (let j = 0; j < 5; j++) rect('#2a3940', door + 18, 829 + j * 6, 48, 3)
    }
  }
  for (const x of [0, 512, 1536, 2048]) {
    rect('#15232a', x - 24, 0, 48, 1024)
    rect('#39474e', x - 18, 0, 30, 1024)
    rect('#506068', x - 18, 0, 4, 1024)
  }
  for (const x of [256, 1024, 1792]) {
    const glow = ctx.createRadialGradient(x, 638, 0, x, 638, 300)
    glow.addColorStop(0, '#d3efff55')
    glow.addColorStop(1, '#d3efff00')
    rect(glow, x - 300, 338, 600, 600)
    rect('#18252d', x - 84, 624, 168, 18)
    rect('#d3e2e4', x - 76, 630, 152, 8)
  }
  const shade = ctx.createLinearGradient(0, 0, 0, 1024)
  shade.addColorStop(0, '#283539')
  shade.addColorStop(0.35, '#28353900')
  shade.addColorStop(0.86, '#101a2200')
  shade.addColorStop(1, '#101a22ba')
  rect(shade, 0, 0, 2048, 1024)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = RepeatWrapping
  texture.repeat.x = 2
  return texture
}

function aggregateTexture() {
  const pixels = new Uint8Array(256 * 256 * 4)
  let seed = 173
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    pixels[i] = seed >>> 24
  }
  const texture = new DataTexture(pixels, 256, 256)
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

const concrete: MeshStandardMaterial['onBeforeCompile'] = shader => {
  shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', /* glsl */ `
    // The plane is 128 m across. Sample the same mipmapped noise at three
    // scales, from broad patches of cement to fine exposed aggregate.
    vec2 p = (vMapUv - 0.5) * 128.0;
    vec2 aa = max(fwidth(p), vec2(0.0001));
    float stone = texture2D(map, p / 1.7).r;
    float mottling = texture2D(map, p / 23.0).g;
    float cement = texture2D(map, p / 164.0).b;
    diffuseColor.rgb *= 0.51 + 0.48 * stone + 0.26 * mottling + 0.24 * cement;

    vec2 joint = abs(fract(p / 3.0) - 0.5) * 3.0;
    vec2 seam = 1.0 - smoothstep(vec2(0.0), aa + 0.012, joint);
    diffuseColor.rgb *= 1.0 - 0.45 * max(seam.x, seam.y);

    // Faded paint outlining the work cell and a soft contact shadow at the foot.
    vec2 edge = abs(p) - vec2(2.15, 1.74);
    float d = max(edge.x, edge.y);
    float width = max(fwidth(d), 0.001);
    float line = 1.0 - smoothstep(0.028 - width * 0.5, 0.028 + width * 0.5, abs(d));
    float wear = smoothstep(0.32, 0.98, stone + mottling * 0.53);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.205, 0.042), line * wear * 0.8);
    float foot = length(max(abs(p - vec2(0.0, 0.04)) - vec2(1.53, 1.07), 0.0));
    diffuseColor.rgb *= 0.42 + 0.58 * smoothstep(0.0, 0.34, foot);
    diffuseColor.rgb *= 1.0 - 0.68 * smoothstep(2.5, 14.0, length(p));
  `)
}

export function WorkshopInterior() {
  const walls = useMemo(serviceBays, [])
  const floor = useMemo(aggregateTexture, [])
  useEffect(() => () => { walls.dispose(); floor.dispose() }, [walls, floor])
  return <>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, floorY, 0]} receiveShadow>
      <planeGeometry args={[128, 128]} />
      <meshStandardMaterial map={floor} color="#303a3d" roughness={0.88} envMapIntensity={0.28} onBeforeCompile={concrete} />
    </mesh>
    {[0, 1, 2, 3].map(side => (
      <group key={side} rotation={[0, side * Math.PI / 2, 0]}>
        <mesh position={[0, floorY + 8.15, -32.6]}>
          <planeGeometry args={[65.2, 16.3]} />
          <meshBasicMaterial map={walls} toneMapped={false} />
        </mesh>
      </group>
    ))}
  </>
}
