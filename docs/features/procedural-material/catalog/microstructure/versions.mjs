// The 04A inverse is relative to the first 04B release. Recover that exact
// intermediate from the current authoring sources before applying it. Both
// ends are pinned, and no checkout file is replaced.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { hash } from '../improvement/reference.mjs'

const rows = readFileSync(new URL('./previous.recipe.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .filter(Boolean)
  .map((s) => JSON.parse(s))
// The source bytes stay fixed. Resolve the archived paths at their current location.
const revisions = new Map(
  rows.map((r) => [
    resolve(r.file.replace(/^examples\/rendering\/materials\//, 'libraries/materials/')),
    r,
  ]),
)
assert.equal(rows.length, revisions.size)

export function previousSource(path) {
  const bytes = readFileSync(path)
  const recipe = revisions.get(resolve(path))
  if (!recipe) return bytes
  assert.equal(hash(bytes), recipe.source, 'Changed authoring source ' + path)
  const lines = bytes.toString('utf8').match(/[^\n]*\n|[^\n]+$/g)
  for (const [offset, length, text] of recipe.replacements.toReversed())
    lines.splice(offset, length, text)
  const old = Buffer.from(lines.join(''))
  assert.equal(hash(old), recipe.historical, 'Wrong previous revision ' + path)
  return old
}

// Keep the published scoring bundle identical even when the authoring code
// included through the public barrel changes. This only applies to offline
// observers. Browser graphs always run on the actual renderer under test.
export const frozenObserver = {
  name: '04-scoring-sources',
  setup(api) {
    api.onLoad({ filter: /\.ts$/ }, ({ path }) => {
      if (revisions.has(path)) return { loader: 'ts', contents: previousSource(path) }
    })
  },
}
