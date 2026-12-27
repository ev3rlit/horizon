import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { analyze, paths } from '../../src/rl/records'
import { digest } from '../../src/rl/records/files'

const folder = process.env.RL_MONITORED_EXAMPLE
const file = 'editor/trainer.ndjson'
const footer = 'editor/end.json'

test(
  'P3-D reconcile a real monitor journal, reject wrong batches and preserve exact gaps',
  { skip: !folder && 'Set RL_MONITORED_EXAMPLE to a completed managed trial.' },
  async () => {
    const files = new Map<string, Uint8Array>(
      paths.filter((f) => existsSync(join(folder!, f))).map((f) => [f, readFileSync(join(folder!, f))]),
    )
    const good = await analyze(files)
    assert.deepEqual(good.issues, [])
    assert.equal(good.trainer.filter((t) => t.kind === 'Selected').length, 16)
    assert.equal(good.trainer.filter((t) => t.kind === 'Buffered').length, 16)
    assert.equal(good.trainer.filter((t) => t.kind === 'UpdateSucceeded').length, 1)
    const entries = Buffer.from(files.get(file)!).toString().trimEnd().split('\n')
    async function report(lines: string[], seal = true) {
      const copy = new Map(files)
      copy.set(file, Buffer.from(lines.join('\n') + '\n'))
      if (seal) {
        const end = JSON.parse(Buffer.from(files.get(footer)!).toString())
        end.files['trainer.ndjson'] = await digest(copy.get(file)!)
        copy.set(footer, Buffer.from(JSON.stringify(end)))
      }
      return analyze(copy)
    }
    const repeated = await report([entries[0], ...entries.toReversed()])
    assert.deepEqual(repeated.trainer, good.trainer)
    const missing = await report(
      entries.filter((_, i) => i !== 3),
      false,
    )
    assert(missing.issues.some((r) => r.file === file && r.message.includes('지문')))
    assert(missing.trainer.some((r) => r.kind === 'Gap' && r.first === 4 && r.last === 4))
    assert(!missing.trainer.some((r) => r.kind === 'RolloutClosed'))
    assert.equal(missing.counts.steps, 64)
    const wrongScope = JSON.parse(entries[0])
    wrongScope.hostId = 'another'
    const mismatched = await report([JSON.stringify(wrongScope), ...entries.slice(1)])
    assert(mismatched.issues.some((r) => r.file === file && r.message.includes('출처')))
    const wrongKey = JSON.parse(entries[1])
    wrongKey.rows[0].token.generation++
    const broken = await report([entries[0], JSON.stringify(wrongKey), ...entries.slice(2)])
    assert(!broken.trainer.some((r) => r.kind === 'Buffered' && r.rowIndex === 0))
    assert(!broken.trainer.some((r) => r.kind === 'RolloutClosed'))
    const duplicate = await report([...entries, JSON.stringify(wrongKey)])
    assert(duplicate.issues.some((r) => r.message.includes('순번 충돌')))
    assert(!duplicate.trainer.some((r) => r.kind === 'Buffered' && r.rowIndex === 0))
    const timingOnly = new Map(files)
    timingOnly.delete(file)
    const marker = 'editor/trainer-end.json'
    const stop = JSON.parse(Buffer.from(timingOnly.get(marker)!).toString())
    delete stop.lastProduced
    timingOnly.set(marker, Buffer.from(JSON.stringify(stop)))
    const end = JSON.parse(Buffer.from(timingOnly.get(footer)!).toString())
    delete end.files['trainer.ndjson']
    end.files['trainer-end.json'] = await digest(timingOnly.get(marker)!)
    timingOnly.set(footer, Buffer.from(JSON.stringify(end)))
    const baseline = await analyze(timingOnly)
    assert.deepEqual(baseline.issues, [])
    assert.equal(baseline.trainer.length, 0)
  },
)
