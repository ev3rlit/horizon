/** Deterministic, data-only ledger. Keep the original UTF-8 text for hash checks.
 * Archives are never extracted or executed. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { sha } from '../radiance-continuous-ledger'

type File = { name: string; hash: string; text: string }
export function archive(source: string, names: readonly string[]) {
  const entries: File[] = source.endsWith('.json.gz')
    ? JSON.parse(gunzipSync(readFileSync(source), { maxOutputLength: 128 * 1024 ** 2 }).toString())
    : names.map((name) => {
        const text = readFileSync(join(source, name), 'utf8')
        return { name, text, hash: sha(text) }
      })
  const files = new Map(
    entries.map(({ name, hash, text }) => {
      assert.equal(sha(text), hash, name)
      return [name, text]
    }),
  )
  assert.equal(files.size, entries.length, 'Duplicate entry')
  assert.deepEqual([...files.keys()].sort(), [...names].sort(), 'Incomplete or mixed series')
  return {
    get(name: string) {
      const text = files.get(name)
      assert(text, name)
      return text
    },
    save(destination?: string) {
      if (!destination) return
      assert(destination.endsWith('.json.gz'))
      writeFileSync(destination, gzipSync(JSON.stringify(entries), { level: 9 }), { flag: 'wx' })
    },
  }
}
export const passes = [1, 2, 3]
export const apis = ['webgpu', 'webgl2'] as const
export const sizes = [1000, 10000, 100000, 110000, 1000000, 10000000]
export function checkGroup(group: readonly { session: string; trial: number }[]) {
  assert.deepEqual(group.map((g) => g.trial).sort(), passes)
  assert.equal(new Set(group.map((g) => g.session)).size, passes.length)
}
