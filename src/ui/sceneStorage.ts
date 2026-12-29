import type { SceneState } from '../simulation/sceneState'

type Preview = { name: string; image: string }

// Browse thumbnails without reading every physics snapshot. Both stores commit together.
function storage<T>(mode: IDBTransactionMode, request: (scenes: IDBObjectStore, previews: IDBObjectStore) => () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('press-lab', 2)
    open.onupgradeneeded = () => {
      const db = open.result
      if (!db.objectStoreNames.contains('scenes')) db.createObjectStore('scenes')
      db.createObjectStore('previews', { keyPath: 'name' })
    }
    open.onblocked = () => reject(new Error('Storage blocked'))
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['scenes', 'previews'], mode)
      try {
        const result = request(tx.objectStore('scenes'), tx.objectStore('previews'))
        tx.oncomplete = () => resolve(result())
        tx.onabort = () => reject(tx.error)
      } catch (error) {
        tx.abort()
        reject(error)
      } finally {
        db.close()
      }
    }
  })
}

export function listScenes() {
  return storage('readonly', (scenes, previews) => {
    const keys = scenes.getAllKeys()
    const images: IDBRequest<Preview[]> = previews.getAll()
    return () => {
      const byName = new Map(images.result.map(item => [item.name, item.image]))
      return new Map(keys.result.map(key => [String(key), byName.get(String(key))]))
    }
  })
}

export function readScene(name: string) {
  return storage('readonly', scenes => {
    const scene: IDBRequest<SceneState> = scenes.get(name)
    return () => scene.result
  })
}

export function writeScene(name: string, scene: SceneState, image: string) {
  return storage('readwrite', (scenes, previews) => {
    scenes.put(scene, name)
    previews.put({ name, image })
    return () => undefined
  })
}

export function deleteScene(name: string) {
  return storage('readwrite', (scenes, previews) => {
    scenes.delete(name)
    previews.delete(name)
    return () => undefined
  })
}
