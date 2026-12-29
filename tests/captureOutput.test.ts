import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { captureFolder, publishCapture } from '../scripts/captureOutput.mjs'

it.each(['', '.', '..', '../other', 'a/b', '/tmp'])('rejects capture folder %j', name => {
  expect(() => captureFolder('runs', name)).toThrow('plain folder name')
})

it('only replaces a capture after the complete run succeeds', async () => {
  const root = mkdtempSync(join(tmpdir(), 'press-capture-'))
  try {
    const write = (value: string) => (folder: string) => writeFileSync(join(folder, 'ticks.json'), value)
    const read = () => readFileSync(join(root, 'now', 'ticks.json'), 'utf8')
    await publishCapture(root, 'now', write('old'))
    await expect(publishCapture(root, 'now', async folder => {
      write('partial')(folder)
      throw new Error('failed screenshot')
    })).rejects.toThrow('failed screenshot')
    expect(read()).toBe('old')
    await publishCapture(root, 'now', write('complete'))
    expect(read()).toBe('complete')
    expect(readdirSync(root)).toEqual(['now'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
