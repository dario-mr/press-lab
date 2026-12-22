import { CanvasTexture, SRGBColorSpace, type MeshStandardMaterial } from 'three'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'

let artwork: CanvasTexture | undefined

function pressLabMark() {
  if (artwork) return artwork
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 512
  const ctx = canvas.getContext('2d')!
  // Match the 27-unit press mark in the header.
  ctx.save()
  ctx.translate(390.5, 28)
  ctx.scale(9, 9)
  ctx.fillStyle = ctx.strokeStyle = '#ffca52'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(1, 1, 25, 25, 5)
  ctx.stroke()
  ctx.fillRect(11.85, 5, 3.3, 7)
  ctx.fillRect(6, 11.5, 15, 3.5)
  ctx.fillRect(6, 19, 15, 2)
  ctx.restore()
  ctx.fillStyle = '#edf0f1'
  ctx.textAlign = 'center'
  ctx.font = 'bold 184px system-ui, sans-serif'
  ctx.fillText('Press Lab', 512, 460, 964)
  artwork = new CanvasTexture(canvas)
  artwork.colorSpace = SRGBColorSpace
  artwork.anisotropy = 4
  return artwork
}

export function applyMugGlaze(material: MeshStandardMaterial, { width, height, depth }: WorkpieceDefinition['dimensions']) {
  material.customProgramCacheKey = () => 'mug'
  material.onBeforeCompile = shader => {
    shader.uniforms.mark = { value: pressLabMark() }
    shader.uniforms.cup = { value: [(width - depth) / 2, depth, height] }
    shader.vertexShader = `
      attribute vec3 restPosition;
      varying vec3 vCup;
      uniform vec3 cup;
      ${shader.vertexShader}`.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vCup = (restPosition + vec3(cup.x, 0., 0.)) / cup.yzy;
      `)
    shader.fragmentShader = `
      varying vec3 vCup;
      uniform sampler2D mark;
      ${shader.fragmentShader}`.replace('#include <color_fragment>', `
        #include <color_fragment>
        // Print on both sides of the outer wall in the unbroken frame.
        float angle = atan(vCup.x, vCup.z);
        vec2 uvMark = vec2(atan(sin(2. * angle), cos(2. * angle)) / 3.6, vCup.y / 0.4) + 0.5;
        vec4 logo = texture2D(mark, uvMark);
        float radius = length(vCup.xz);
        // Both glazes are uniform. The unglazed foot and the clay on a cut
        // stay distinct from the ivory bowl, even on a separated fragment.
        float inner = 1. - step(0.463, radius);
        if (vCup.y < -0.472) diffuseColor.rgb = vec3(0.44, 0.245, 0.115);
        else if (inner > 0.5 || vCup.y > 0.496) diffuseColor.rgb = vec3(0.78, 0.69, 0.55);
        float wall = (1. - inner) * step(radius, 0.505);
        float line = 1. - smoothstep(0.005, 0.005 + fwidth(vCup.y), abs(vCup.y + 0.35));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.87, 0.88), wall * line);
        diffuseColor.rgb = mix(diffuseColor.rgb, logo.rgb, wall * logo.a);
      `)
  }
}
