import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/**
 * @param {string} root
 * @param {string} name
 */
export function captureFolder(root, name) {
  if (!/^[\w-]+$/.test(name)) throw new Error(`"${name}" is not a plain folder name`)
  return join(root, name)
}

// Finish every picture and the report before replacing a previous run. Only remove
// directories created by this invocation, even if publishing or rollback fails.
/**
 * @param {string} root
 * @param {string} name
 * @param {(folder: string) => void | Promise<void>} write
 */
export async function publishCapture(root, name, write) {
  const destination = captureFolder(root, name)
  mkdirSync(root, { recursive: true })
  const temporary = mkdtempSync(join(root, '.capture-'))
  const next = join(temporary, 'next')
  const previous = join(temporary, 'previous')
  try {
    mkdirSync(next)
    await write(next)
    if (existsSync(destination)) renameSync(destination, previous)
    try {
      renameSync(next, destination)
    } catch (error) {
      if (existsSync(previous)) renameSync(previous, destination)
      throw error
    }
    rmSync(previous, { recursive: true, force: true })
  } finally {
    if (!existsSync(previous)) rmSync(temporary, { recursive: true, force: true })
  }
}
