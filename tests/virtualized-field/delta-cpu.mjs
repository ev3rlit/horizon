// node --import tsx tests/virtualized-field/delta-cpu.mjs [output.json]
import { writeFileSync, readFileSync } from 'node:fs'
import { cpus } from 'node:os'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as observation from 'everlight-engine/observation'
import { cases, edge, n, fixture } from './delta.mjs'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const digest = (value) => 'sha256:' + hash(JSON.stringify(value))
function take(r) {
  assert.ok(r.ok)
  return r.value
}
const paths = [
  'tests/virtualized-field/delta.mjs',
  'tests/virtualized-field/delta-cpu.mjs',
  'packages/engine/src/observation/index.ts',
  'packages/engine/src/observation/revisions.ts',
  'packages/engine/src/field/tiles.ts',
  'packages/rendering/src/representation/field.ts',
  'packages/rendering/src/representation/tile-medium.ts',
]
const report = {
  node: process.version,
  cpu: cpus()[0].model,
  at: new Date().toISOString(),
  inputs: Object.fromEntries(paths.map((p) => [p, hash(readFileSync(p))])),
  samples: [],
}
for (let run = 0; run <= 5; run++) {
  const f = fixture()
  let previous
  for (const [number, test] of cases.entries()) {
    const { input, changed } = f.change(test)
    const start = performance.now()
    const frame = f.advance(input)
    const actual = frame.medium.image(edge, edge)
    const elapsed = performance.now() - start
    const { grid, read, medium } = frame
    const work = grid.work,
      optics = medium.work()
    assert.equal(work.cells, changed)
    assert.equal(work.inspected, input.values.length)
    assert.equal(optics.evaluated, changed)
    assert.equal(optics.copiedBytes, 0)
    assert.equal(optics.full, ['initial', 'evicted', 'fork'].includes(test.kind))
    assert.equal(grid.pages.length, 64)
    assert.deepEqual(actual, f.image(edge, edge))
    const hashes = []
    let sum = 0
    for (const [i, page] of grid.pages.entries()) {
      const [x, y, z] = page.index,
        key = page.index.join(',')
      assert.equal(take(observation.page(read, 'dust', key)), page)
      const values = []
      for (let j = 0; j < 512; j++) {
        const offset =
          8 * x +
          (j % 8) +
          edge * (8 * y + (Math.floor(j / 8) % 8) + edge * (8 * z + Math.floor(j / 64)))
        values.push(f.values[offset])
        sum += f.values[offset]
      }
      assert.deepEqual(page.values, values)
      hashes.push(digest({ index: page.index, values }))
      if (previous && !optics.full && !work.changed.some((change) => change.key === key))
        assert.equal(previous.pages[i], page)
    }
    assert.equal(grid.reference.digest, digest(hashes))
    assert.equal(take(grid.summary(2, [0, 0, 0])).sum, sum)
    assert.equal(take(grid.summary(2, [0, 0, 0])).count, n)
    if (!changed) assert.deepEqual([work.allocated, work.retained, work.summaries], [0, 0, 0])
    const row = {
      ...test,
      changed,
      pages: work.changed.length,
      summaries: work.summaries,
      inputBytes: input.values.byteLength,
      allocatedPageBytes: work.allocated * 8,
      retainedPageBytes: work.retained * 8,
      pinCopyBytes: 0,
      opticalCells: optics.evaluated,
      opticalCopyBytes: optics.copiedBytes,
      opticalAllocationBytes: optics.allocatedBytes,
      full: optics.full,
      digest: grid.reference.digest,
      output: hash(actual),
    }
    if (run === 0) report.samples.push({ ...row, ms: [] })
    else {
      const { ms, ...expected } = report.samples[number]
      assert.deepEqual(row, expected)
      ms.push(elapsed)
    }
    frame.release()
    assert.equal(observation.page(read, 'dust', '0,0,0').ok, false)
    previous = grid
  }
}
writeFileSync(
  process.argv[2] ?? 'artifacts/virtualized-field/delta-cpu.json',
  JSON.stringify(report, null, 2) + '\n',
)
console.log(report.samples.length, 'inputs x 5 complete. At 100% changed:', report.samples[7].ms)
