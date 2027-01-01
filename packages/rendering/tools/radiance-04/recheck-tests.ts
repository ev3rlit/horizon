/** Single regression pass after the two correctness fixes. Keep its coverage
 * distinct from the independent 04A/04B performance and film cohorts. */
import assert from 'node:assert/strict'
import { archive, passes } from './archive'

const [source, output] = process.argv.slice(2)
const reference = archive(
  'docs/features/virtualized-radiance/04/quality-b.json.gz',
  passes.flatMap((i) => [`cpu-${i}.tap`, `gpu-${i}.tap`, `film-${i}.json`]),
)
const raw = archive(source, ['cpu.tap', 'gpu.tap'])
function names(text: string) {
  const lines = text.split('\n')
  const matched = lines.filter((s) => /^\s*ok \d+ - /.test(s)).map((s) => s.replace(/^\s*ok \d+ - /, ''))
  // TAP also emits an ok line for each enclosing suite.
  const suites = lines.filter((s) => s.trim() === "type: 'suite'").length
  const counts = {
    suites,
    tests: matched.length - suites,
    pass: matched.length - suites,
    fail: 0,
    cancelled: 0,
    skipped: 0,
    todo: 0,
  }
  for (const [name, value] of Object.entries(counts)) {
    const prefix = '# ' + name + ' '
    assert.deepEqual(
      lines.filter((s) => s.startsWith(prefix)),
      [prefix + value],
    )
  }
  return matched.sort()
}
const cpu = names(raw.get('cpu.tap'))
const gpu = names(raw.get('gpu.tap'))
const reentrant = cpu.filter(
  (s) => s.startsWith('T09: ') && s.endsWith('invalidates the entire pending batch'),
)
assert.equal(reentrant.length, 6)
assert.deepEqual(
  cpu.filter((s) => !reentrant.includes(s)),
  names(reference.get('cpu-1.tap')),
)
const previous = names(reference.get('gpu-1.tap'))
assert.equal(gpu.length, 12)
assert.equal(gpu.filter((s) => s.startsWith('Only permanent WebGL 2 owners')).length, 1)
assert.equal(gpu.filter((s) => previous.includes(s)).length, 11)
for (const api of ['webgpu', 'webgl2']) {
  assert.equal(gpu.filter((s) => s.includes(api)).length, 4)
}
raw.save(output)
console.log(JSON.stringify({ cpu: cpu.length, reentrant, gpu }, null, 2))
