/** Resume only completed sweeps, keyed by immutable declaration. A new graph requires fresh raw device data. */
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { lines, hash } from './reference.mjs'
import { extras, targets } from '../design.mjs'
const [original, work] = process.argv.slice(2)
const runner = fileURLToPath(new URL('../devices.mts', import.meta.url))
const current = original === '--current'
const prior = current
  ? []
  : readFileSync(original, 'utf8')
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
const changed = [
  ...new Set(
    [...lines('response.jsonl').filter((s) => s.adopted), ...lines('retained.jsonl')].map((s) => s.id),
  ),
]
const expected = targets
  .map((t) => t[0])
  .concat(extras.map((t) => t[1]))
  .sort()
const rev = hash(
  readFileSync(new URL('../../../../../examples/rendering/materials/catalog/data.ts', import.meta.url)),
)
const results = []
if (!current) assert.equal(prior.length, expected.length * 2)
mkdirSync(work, { recursive: true })
for (const backend of ['webgpu', 'webgl2']) {
  function verify(rows, ids, precision) {
    assert.deepEqual(rows.map((r) => r.id).sort(), [...ids].sort())
    assert.ok(
      rows.every(
        (r) => r.backend === backend && r.precision === precision && r.errors.every(Number.isFinite),
      ),
    )
  }
  function measure(ids, precision) {
    if (!ids.length) return []
    const batch = join(
      work,
      backend +
        '-' +
        (precision ?? 'half') +
        '-' +
        hash(rev + JSON.stringify(ids)).slice(0, 16) +
        '.jsonl',
    )
    const args = [
      '--import',
      'tsx',
      runner,
      '--backend=' + backend,
      ...(precision ? ['--full'] : []),
      ...ids,
    ]
    const raw = existsSync(batch)
      ? readFileSync(batch, 'utf8')
      : execFileSync(process.execPath, args, {
          encoding: 'utf8',
          maxBuffer: 16 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'inherit'],
        })
    const list = raw
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
    verify(list, ids, precision)
    if (!existsSync(batch)) {
      writeFileSync(batch + '.partial', raw)
      renameSync(batch + '.partial', batch)
    }
    console.log({ backend, precision, count: ids.length })
    return list
  }
  const first = current ? measure(expected) : prior.filter((r) => r.backend === backend)
  verify(first, expected)
  const replacement = new Map((current ? [] : measure(changed)).map((r) => [r.id, r]))
  const corrected = first.map((x) => replacement.get(x.id) ?? x)
  const full = measure(
    corrected.filter((x) => x.errors[3] >= 1e-5).map((x) => x.id),
    'full',
  )
  const last = new Map(corrected.concat(full).map((r) => [r.id, r]))
  const errors = [...last.values()].filter((x) =>
    x.errors.some((e, i) => e < 0 || e >= (i === 3 ? 1e-5 : 0.002)),
  )
  if (errors.length) {
    console.error(errors.slice(0, 5))
    throw Error(backend + ' disagrees for ' + errors.length)
  }
  results.push(...corrected, ...full)
}
writeFileSync(
  new URL('../device-observations.jsonl', import.meta.url),
  results.map((r) => JSON.stringify(r) + '\n').join(''),
)
console.log({ rev, measurements: results.length })
