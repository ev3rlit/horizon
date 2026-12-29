// Recreate the *selection* only from a clean re-bake. Never label an old fit
// as the final surface, and never populate unselected stages in a development run.
import { join } from 'node:path'
import { linkSync, mkdirSync, existsSync, readFileSync, statSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { hash, lines, read } from './reference.mjs'
const root = process.argv[2]
const final = lines('frozen-graphs.jsonl').filter((r) => r.stage === 'final')
const chosen = new Map(lines('after.jsonl').map((d) => [d.id, d]))
assert.equal(final.length, 997)
assert.equal(chosen.size, 903)
const counts = {}
for (const { name, key, sha256, digest } of final) {
  assert.match(name, /^[a-zA-Z0-9_]+(?:~[a-zA-Z0-9_-]+)?$/)
  const { stage, raw } = chosen.get(name.split('~')[0])
  assert.ok(['C1', 'D', 'retained', 'optics'].includes(stage))
  const origin = join(root, 'final', name)
  const meta = read(origin + '.json')
  assert.deepEqual([meta.key, meta.sha256, meta.digest], [key, sha256, digest])
  assert.equal(hash(readFileSync(origin + '.bin')), sha256)
  if (raw && !name.includes('~')) assert.equal(raw, sha256)
  const dir = join(root, stage)
  mkdirSync(dir, { recursive: true })
  for (const suffix of ['.json', '.bin']) {
    const target = join(dir, name + suffix),
      source = origin + suffix
    if (existsSync(target)) {
      const s = statSync(source),
        t = statSync(target)
      assert.ok(
        s.ino === t.ino && s.dev === t.dev,
        'Use a fresh selection directory. ' + target + ' already exists.',
      )
    } else linkSync(source, target)
  }
  counts[stage] = (counts[stage] ?? 0) + 1
}
console.log(counts)
