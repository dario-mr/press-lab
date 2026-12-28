import { MeshPhysicalMaterial } from 'three'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { surfaceNoise } from './surfaceNoise'

// Keep depth writes for overlapping shards. Transmission samples the opaque
// workshop, with a shorter optical path through a single detached wall.
export function bottleGlass(definition: WorkpieceDefinition, part: 'whole' | 'wall' | 'edge', clear = false) {
  const { width, height } = definition.dimensions
  const whole = part === 'whole'
  const edge = part === 'edge'
  const glass = new MeshPhysicalMaterial({
    color: definition.appearance!.color, roughness: edge ? .14 : definition.appearance!.roughness,
    ior: 1.515, transmission: edge ? .85 : .91, thickness: width * (whole ? .21 : .064),
    emissive: '#ffc74d', emissiveIntensity: 0,
  })
  glass.customProgramCacheKey = () => 'bottle-' + part
  glass.onBeforeCompile = shader => {
    shader.uniforms.bottleSize = { value: [width, height, width] }
    // How fast the glass swallows light, and the colour of a fresh edge.
    shader.uniforms.tint = { value: clear ? [0.2, 0.11, 0.14] : [2.4, 0.97, 1.3] }
    shader.uniforms.fresh = { value: clear ? [0.8, 0.95, 0.94] : [0.44, 0.88, 0.77] }
    shader.vertexShader = /* glsl */ `
      attribute vec3 restPosition;
      uniform vec3 bottleSize;
      varying vec3 bottlePoint;
      varying vec3 bottleView;
      ${shader.vertexShader}`.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        bottlePoint = restPosition / bottleSize;
        bottleView = ((modelViewMatrix * vec4(position,1.0)).xyz * mat3(modelViewMatrix)) / bottleSize;
      `)
    shader.fragmentShader = /* glsl */ `
      varying vec3 bottlePoint;
      varying vec3 bottleView;
      uniform vec3 tint;
      uniform vec3 fresh;
      ${surfaceNoise}
      ${shader.fragmentShader}`.replace('#include <normal_fragment_maps>', /* glsl */ `
        #include <normal_fragment_maps>
        vec3 p = bottlePoint;
        float heel = 1.0 - smoothstep(-0.455, -0.415, p.y);
        float crown = smoothstep(0.39, 0.425, p.y);
        float wave = grain(p * vec3(24.0, 32.0, 24.0));
        float flutes = cos(96.0 * atan(p.x,p.z)) * band(p.y+0.45,0.023);
        float ripple = wave + 0.6 * flutes;
        vec2 slope = vec2(dFdx(ripple), dFdy(ripple)) / max(length(fwidth(p)), 0.0001);
        normal = normalize(normal + vec3(slope,0.0) * ${edge ? '0.009' : '0.0015'});
      `).replace('#include <transmission_fragment>', /* glsl */ `
        #include <transmission_fragment>
        vec3 eye = normalize(vViewPosition);
        float grazing = 1.0 - abs(dot(normal, eye));
        float path = 1.5 * grazing + 1.7 * heel + 0.72 * crown;
        totalDiffuse *= exp(-path * tint);
        ${whole ? `
          // The transmission buffer excludes this bottle. Project the back
          // of the standing ring along the local view ray through the cavity.
          float drop = p.y + 0.456;
          float radius = length(p.xz + bottleView.xz * drop / max(-bottleView.y, 0.0001));
          float base = smoothstep(0.0,0.02,drop) * step(bottleView.y,-0.0001);
          totalDiffuse *= 1.0 - base * (0.32 * (1.0-smoothstep(0.42,0.48,radius)) + 0.45 * band(radius-0.44,0.062));
          totalSpecular += vec3(0.028,0.091,0.056) * base * band(radius-0.393,0.025) * (0.25 + wave);
        ` : ''}
        ${edge ? `
          float glint = smoothstep(0.56,0.92,wave);
          totalSpecular += fresh * (0.028 + 0.92 * glint + 0.47 * grazing);
        ` : ''}
      `)
  }
  return glass
}
