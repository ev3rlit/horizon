// Compare two independent stage roots. Never rewrite the observation that differs.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { hash, read } from './reference.mjs'
const [original, fresh, before, after, ...retries] = process.argv.slice(2)
const ledgers =
  'source.jsonl parameters.jsonl before/bands.jsonl adjustments.jsonl ablation.jsonl response.jsonl after.jsonl seeds.jsonl report.json seed-report.json scorecard.tsv peer.jsonl optics.json optical-observations.jsonl'.split(
    ' ',
  )
const names = (dir, suffix = '') =>
  readdirSync(dir)
    .filter((n) => n.endsWith(suffix))
    .sort()
const digests = (files) => files.map((p) => hash(readFileSync(p)))
const evidence = Object.fromEntries(
  ledgers.map((name) => {
    const [first, replay, retry] = digests([
      new URL(name, import.meta.url),
      join(before, name),
      join(after, name),
    ])
    return [name, { first, replay, retry }]
  }),
)
const stages = {}
for (const d of ['A', 'structure', 'C1', 'D', 'retained', 'optics']) {
  const files = names(join(original, d), '.bin')
  assert.deepEqual(files, names(join(fresh, d), '.bin'))
  const changed = []
  for (const file of files) {
    const paths = [original, fresh].map((p) => join(p, d, file))
    assert.notEqual(statSync(paths[0]).ino, statSync(paths[1]).ino)
    const [a, b] = paths.map((p) => read(p.slice(0, -4) + '.json'))
    assert.deepEqual(digests(paths), [a.sha256, a.sha256])
    if (a.digest !== b.digest || a.key !== b.key) {
      const newer = read(join(original, 'optics', file.slice(0, -4) + '.json'))
      assert.equal(newer.digest, b.digest)
      assert.equal(newer.key, b.key)
      changed.push(file.slice(0, -4))
    }
    assert.deepEqual({ ...a, key: b.key, digest: b.digest }, b)
  }
  stages[d] = { planes: files.length, opticalDefinitionChanged: changed }
}
const scores = { files: 0, digestOnly: [] }
for (const d of names(join(original, 'score'))) {
  const dir = join('score', d)
  const files = names(join(original, dir))
  assert.deepEqual(files, names(join(fresh, dir)))
  for (const f of files) {
    const [a, b] = [original, fresh].map((p) => read(join(p, dir, f)))
    scores.files++
    if (a.digest !== b.digest) {
      assert.equal(b.digest, read(join(original, 'optics', f)).digest)
      scores.digestOnly.push([d, f.slice(0, -5)])
    }
    assert.deepEqual({ ...a, digest: b.digest }, { ...b, digest: b.digest })
  }
}
const files = names(join(original, 'seeds'), '.json')
assert.deepEqual(files, names(join(fresh, 'seeds'), '.json'))
assert.deepEqual(files, names(join(original, 'solve'), '.json'))
assert.deepEqual(files, names(join(fresh, 'solve'), '.json'))
let n = 0
const exceptions = []
for (const f of files) {
  const [a, b] = [original, fresh].map((p) => read(join(p, 'seeds', f)))
  assert.deepEqual(read(join(original, 'solve', f)), read(join(fresh, 'solve', f)))
  assert.equal(a.key, b.key)
  assert.equal(a.samples.length, b.samples.length)
  for (const [i, x] of a.samples.entries()) {
    const y = b.samples[i]
    n++
    assert.deepEqual({ ...x, morph: y.morph }, y)
    if (JSON.stringify(x.morph) === JSON.stringify(y.morph)) continue
    const paths = [original, fresh, ...retries].map((p) => join(p, 'seeds', f))
    const ledgers = [
      new URL('seeds.jsonl', import.meta.url),
      join(before, 'seeds.jsonl'),
      join(after, 'seeds.jsonl'),
    ]
    const primary = ledgers.map(
      (p) =>
        readFileSync(p, 'utf8')
          .trim()
          .split('\n')
          .map((s) => JSON.parse(s))
          .find((r) => r.id === a.id).samples[i].primary,
    )
    exceptions.push({
      id: a.id,
      key: a.key,
      seed: x.seed,
      emss: x.emss,
      scores: x.scores,
      reasons: x.reasons,
      status: x.status,
      sha256: digests(paths),
      primary,
      delta: Object.fromEntries(
        Object.entries(x.morph)
          .filter(([key, val]) => JSON.stringify(val) !== JSON.stringify(y.morph[key]))
          .map(([key, val]) => [key, [val, y.morph[key]]]),
      ),
    })
  }
}
const result = {
  scope:
    'Stage replay against the original observations. Preserve both the first replay and the fresh single-material checks. A retry never overrides a failed comparison.',
  stages,
  scores,
  solved: files.length,
  seeds: n,
  exceptions,
  ledgers: evidence,
}
console.log(JSON.stringify(result, null, 2))
