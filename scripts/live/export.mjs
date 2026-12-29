import { randomUUID, createHash } from 'node:crypto'
import { lstat, mkdir, link, readFile, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { encodeLiveSource } from 'everlight-engine/live'
import { liveModels } from '../../packages/editor/src/live/models.ts'
const digest = (text) => createHash('sha256').update(text).digest('hex')

/** Named, create-only outputs. Never weaken compare-and-swap to an unchecked rename. */
export function exportSlots(
  directory = '.everlight-exports',
  names = ['training-rule', 'arena', 'training', ...liveModels, 'paired', 'save'],
) {
  const root = resolve(directory)
  return {
    names,
    async write(owner, params, canCommit = () => {}) {
      const { slot, format, expected, baseRevision: revision } = params
      if (!names.includes(slot) || !/^[a-zA-Z0-9_-]+$/.test(slot)) throw Error('live.slot')
      const { text, ...description } = encodeLiveSource(owner, params)
      await mkdir(root, { mode: 0o700 }).catch((error) => {
        if (error.code !== 'EEXIST') throw error
      })
      const stat = await lstat(root)
      if (
        !stat.isDirectory() ||
        stat.isSymbolicLink() ||
        stat.mode & 0o077 ||
        (process.getuid && stat.uid !== process.getuid())
      )
        throw Error('live.path')
      const path = join(root, slot + '.' + format),
        temp = join(root, '.' + randomUUID())
      if (expected !== null) {
        const current = await lstat(path).catch((error) => {
          if (error.code !== 'ENOENT') throw error
        })
        if (!current?.isFile() || digest(await readFile(path)) !== expected) throw Error('live.conflict')
        throw Error('live.atomicWriteUnsupported')
      }
      await writeFile(temp, text, { flag: 'wx', mode: 0o600 })
      try {
        if ((await readFile(temp, 'utf8')) !== text) throw Error('live.verify')
        canCommit()
        await link(temp, path).catch((error) => {
          throw error.code === 'EEXIST' ? Error('live.conflict') : error
        })
        return {
          slot,
          format,
          revision,
          digest: digest(text),
          file: slot + '.' + format,
          ...description,
        }
      } finally {
        await unlink(temp)
      }
    },
  }
}
