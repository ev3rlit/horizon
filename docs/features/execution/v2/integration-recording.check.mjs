// Recheck the fixed 03 recording-device runs. Wall clocks and UUIDs vary per invocation.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const expected = JSON.parse(readFileSync(new URL('./measurements/recording.json', import.meta.url)))
const roots = process.argv.slice(2)
assert(roots.length, 'integration-recording.check.mjs <directory with 11 mock runs> [...]')
assert.equal(Object.keys(expected).length, 11)
for (const dir of roots) {
  const seen = new Set()
  for (const [file, hash] of Object.entries(expected)) {
    const { kind, name, config, tape, compute, warmup, runs } = JSON.parse(readFileSync(join(dir, file)))
    assert.equal(runs.length, 2)
    const ids = new Set()
    const traces = runs.map(({ commands, sequence }, index) => {
      assert.equal(sequence.length, 31)
      return {
        commands,
        sequence: sequence.map(
          ({ simulationMs, submitMs, idleMs, readbackMs, individual, ...frame }) => ({
            ...frame,
            individual: individual.map(({ run, ...entry }) => {
              assert(run && !seen.has(run))
              ids.add(run)
              assert.equal(entry.generation, index + 1)
              return entry
            }),
          }),
        ),
      }
    })
    assert.equal(ids.size, 1)
    seen.add([...ids][0])
    const stable = { kind, name, config, tape, compute, warmup, traces }
    assert.equal(createHash('sha256').update(JSON.stringify(stable)).digest('hex'), hash, file)
  }
  console.log(dir, seen.size, 'recordings match')
}
