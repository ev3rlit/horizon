import { relative, isAbsolute, resolve, sep } from 'node:path'
import { createReadStream, realpathSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
export function fileAt(root, name) {
  const path = realpathSync(resolve(root, name))
  const rel = relative(realpathSync(root), path)
  assert.ok(
    rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel),
    'Expected a local evidence file',
  )
  return path
}
export async function fileHash(root, file) {
  const hash = createHash('sha256')
  for await (const part of createReadStream(fileAt(root, file))) hash.update(part)
  return hash.digest('hex')
}
