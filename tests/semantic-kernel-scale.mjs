// Integration probe. Build core and the CLI first. Runs explicitly outside
// the parallel unit suite so a large model has a predictable heap budget.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  add,
  compileGame,
  component,
  derive,
  entity,
  game,
  ref,
  restoreGame,
} from 'everlight-engine/composition'

// A population can even outgrow the tree budget of one row. Assembling
// the big fragment again must not pass its rows as call arguments.
function manyRows() {
  const count = 250_001
  const fragment = game(Array.from({ length: count }, (_, i) => entity('Row' + i)))
  const sim = compileGame(game(fragment)).create()
  assert.equal(sim.handle('Row250000').generation, 1)
  assert.equal(sim.snapshot().generations.length, count)
  sim.dispose()
  console.log({ emptyRows: count })
}
manyRows()
const count = 100_000
const cli = fileURLToPath(new URL('../artifacts/cli/dist/everlight.mjs', import.meta.url))
const doc = game(
  Array.from({ length: count }, (_, i) =>
    entity('Node' + i, component('x', i), component('y', 1), derive('sum', add(ref('x'), ref('y')))),
  ),
)
const out = mkdtempSync(join(tmpdir(), 'everlight-population-'))
try {
  const text = JSON.stringify(doc)
  const size = Buffer.byteLength(text)
  assert.ok(size > 4 * 1024 * 1024)
  writeFileSync(join(out, 'stations.json'), text)
  function validate(stdin, limit) {
    const env = { ...process.env }
    delete env.EVERLIGHT_MAX_INPUT_BYTES
    if (limit !== undefined) env.EVERLIGHT_MAX_INPUT_BYTES = String(limit)
    const result = spawnSync(
      process.execPath,
      [
        '--max-old-space-size=8192',
        cli,
        'validate',
        'game',
        ...(stdin ? ['--stdin'] : ['--file', 'stations.json']),
        '--json',
      ],
      {
        env,
        cwd: out,
        encoding: 'utf8',
        ...(stdin && { input: text }),
      },
    )
    assert.ifError(result.error)
    assert.equal(result.signal, null, result.stderr)
    const report = JSON.parse(result.stdout || result.stderr)
    if (limit === size) {
      assert.equal(result.status, 0, JSON.stringify(report))
      assert.equal(report.value.entities, count)
    } else {
      assert.notEqual(result.status, 0)
      assert.equal(report.error.code, 'input.limit', JSON.stringify(report))
    }
  }
  validate(false)
  validate(false, size)
  validate(true, size)
  console.log({ cliEntities: count, utf8Bytes: size })
} finally {
  rmSync(out, { recursive: true, force: true })
}

const sim = compileGame(doc).create()
const saved = JSON.parse(JSON.stringify(sim.snapshot()))
assert.equal(saved.generations.length, count)
assert.equal(saved.base.length, 3 * count)
const last = 'Node' + (count - 1)
const handle = sim.handle(last)
sim.dispose()
const restored = restoreGame(saved)
assert.equal(restored.read(ref(last, 'sum')), count)
assert.deepEqual(restored.handle(last), handle)
restored.dispose()
console.log({ restored: count, slots: saved.base.length })
