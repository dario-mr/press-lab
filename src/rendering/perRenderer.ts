import type { WebGLRenderer } from 'three'

/** Material compile hooks and frame draws must use the same resources for a given WebGL context. */
export function perRenderer<T extends object>(create: (renderer: WebGLRenderer) => T) {
  const instances = new WeakMap<WebGLRenderer, T>()
  return (renderer: WebGLRenderer) => {
    let instance = instances.get(renderer)
    if (!instance) {
      instance = create(renderer)
      instances.set(renderer, instance)
    }
    return instance
  }
}
