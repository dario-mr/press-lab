import { MeshPhysicalMaterial } from 'three'
import type { WorkpieceDefinition } from '../objects/workpieceDefinitions'
import { surfaceNoise } from './surfaceNoise'

// Sample the cold center in the original cube, so the frost on either side
// of a split matches. The intact cube looks down the refracted view ray.
const iceSurface = /* glsl */ `
  uniform float iceWidth;
  varying vec3 icePosition;
  varying vec3 iceRay;
  ${surfaceNoise}

  // Project a sparse field of spherical air pockets onto the view ray.
  // The light and dark halves keep them visible against the polished bed.
  float bubbles(vec3 p, vec3 ray) {
    float light = 0.0;
    for (int i=0; i<10; i++) {
      vec3 cell = floor(p + ray*(float(i)-4.5));
      vec3 seed = vec3(gritHash(cell), gritHash(cell+7.0), gritHash(cell+38.0));
      vec3 center = cell + 0.22 + 0.56*seed;
      vec3 delta = p-center;
      vec3 q = delta - dot(delta,ray)*ray;
      float radius = 0.038 + 0.14 * pow(seed.x, 6.0);
      float d = length(q)/radius;
      float strength = (1.0-smoothstep(3.2,5.6,length(center))) * step(0.52,seed.z);
      float shine = band(d-0.8,0.42) * (0.25 + 1.4*smoothstep(-0.2,0.7,q.y/radius));
      light += strength * (shine - 0.49*(1.0-smoothstep(0.85,1.3,d)));
    }
    return light;
  }
`

export class IceMaterial extends MeshPhysicalMaterial {
  constructor(definition: WorkpieceDefinition, surface: 'intact' | 'skin' | 'cut' = 'intact') {
    const cut = surface === 'cut'
    const whole = surface === 'intact'
    const width = definition.dimensions.width
    super({
      color: cut ? '#86b1c7' : '#a9cbdb', roughness: cut ? .17 : .07, ior: 1.31,
      transmission: whole ? .88 : cut ? .73 : .8, thickness: width * (whole ? .94 : .29),
      clearcoat: cut ? .45 : .64, clearcoatRoughness: .12, emissive: '#ffc74d', emissiveIntensity: 0,
    })
    this.customProgramCacheKey = () => 'ice-' + surface
    this.onBeforeCompile = shader => {
      shader.uniforms.iceWidth = { value: width }
      shader.vertexShader = /* glsl */ `
        attribute vec3 restPosition;
        varying vec3 icePosition;
        varying vec3 iceRay;
        ${shader.vertexShader}`.replace('#include <begin_vertex>', `
          #include <begin_vertex>
          icePosition = restPosition;
          vec3 direction = normalize((modelViewMatrix * vec4(position,1.0)).xyz * mat3(modelViewMatrix));
          iceRay = refract(direction, normal, 1.0/1.31);
        `)
      shader.fragmentShader = iceSurface + shader.fragmentShader.replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec3 uvw = icePosition/iceWidth;
        ${cut ? `
          // The fracture cells have square bounds. Trim the caps to the
          // radius of the Blender surface at its softened corners.
          if (length(max(abs(uvw)-0.414,0.0)) > 0.093) discard;
        ` : ''}
        float ripple = grain(uvw*9.0) + 0.24*grain(uvw*28.0);
        ${cut ? 'ripple += 0.07*grain(uvw*96.0);' : ''}
        vec2 slope = vec2(dFdx(ripple),dFdy(ripple))/max(0.0001, fwidth(length(vViewPosition)) + length(fwidth(uvw)));
        normal = normalize(normal + vec3(slope,0.0)*${cut ? 0.029 : 0.014});
      `).replace('#include <transmission_fragment>', `
        #include <transmission_fragment>
        vec3 p = icePosition/iceWidth;
        vec3 ray = normalize(iceRay);
        vec3 core = ${whole ? 'p - ray * dot(p,ray)' : 'p'};
        float haze = 1.0 - smoothstep(0.025,0.36,length(core) + (grain(core*10.0)-0.5)*0.16);
        float air = ${whole ? 'bubbles(core*13.0, ray)' : '0.0'};
        float glint = air*(1.0-smoothstep(0.18,0.5,length(core)));
        float angle = 1.0 - abs(dot(normal,normalize(vViewPosition)));
        float frost = grain(core*32.0) + 0.5*grain(core*82.0);
        totalDiffuse *= mix(vec3(.79,.89,.98),vec3(.17,.37,.58),smoothstep(.04,.65,angle));
        ${cut ? `
          totalDiffuse *= 0.83 + frost*0.19;
          haze = max(haze, smoothstep(0.71,1.27,frost)*0.20);
        ` : ''}
        totalDiffuse = mix(totalDiffuse, vec3(.8,.92,1.0), (0.44 + 0.4*frost)*haze);
        totalDiffuse = max(vec3(0.0),totalDiffuse + vec3(.8,.93,1.0)*glint);
        #ifdef USE_TRANSMISSION
          material.transmissionAlpha = max(material.transmissionAlpha,0.7);
        #endif
      `)
    }
  }
}
