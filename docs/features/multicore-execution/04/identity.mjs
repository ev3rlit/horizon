import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { readFileSync, readdirSync } from 'node:fs'

// A rendering adapter can change without changing the engine JS digest.
// Keep the complete set of frozen input files separate from emitted bundles.
export const inputs = [
  'package.json',
  'tsconfig.json',
  'tsconfig.core.json',
  'packages/engine/src',
  'packages/rendering/src',
  'examples/multi-world-runtime',
]
export function inputId(root) {
  root = resolve(root)
  const hash = createHash('sha256')
  const files = inputs.flatMap((part) =>
    part.endsWith('.json')
      ? [part]
      : readdirSync(join(root, part), { recursive: true, withFileTypes: true })
          .filter((f) => f.isFile())
          .map((f) => join(f.parentPath, f.name).slice(root.length + 1)),
  )
  for (const f of files.sort())
    hash
      .update(f)
      .update('\0')
      .update(readFileSync(join(root, f)))
      .update('\0')
  return hash.digest('hex')
}
