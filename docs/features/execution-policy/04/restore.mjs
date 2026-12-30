// Untimed E5 replay. Bundle with --packages=external inside a 04 consumer.
// Both timed policies must first attest the same generation-1 checkpoint.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import * as cpu from 'everlight-engine/cpu'
import { workers } from 'everlight-engine/cpu/node'
import * as ex from 'everlight-engine/execution'
import * as series from '../01/series.mjs'
import { canonical } from '../../multicore-execution/04/canonical.mjs'
import { digest, take } from '../../multicore-execution/04/common.mjs'

const root = process.argv[2]
const rows = JSON.parse(readFileSync(join(root, 'manifest.json'))).rows.filter((row) => row.id === 'E5')
const fingerprint = (state) => digest(canonical(state))
const facts = []
for (const input of ['equal', 'skew']) {
  const cases = rows.filter((row) => row.input === input)
  assert.equal(cases.length, 8)
  const { weights, rounds, checkpoint } = cases[0].settings
  const receipts = cases.flatMap((row) =>
    ['A', 'B'].map((s) => {
      const file = join(root, 'data', row.key + '-' + s + '.json.gz')
      return JSON.parse(gunzipSync(readFileSync(file))).audit[0].batch
    }),
  )
  const source = series.source(weights)
  const plan = take(ex.compileExecution(source.document, source.registry))
  const local = ex.host(ex.policy(cpu.serial()), ex.adapters(series.adapter))
  const real = ex.host(
    ex.policy(cpu.limit(2)),
    workers(new URL('./node/worker.mjs', import.meta.url), cpu.reuse()),
    ex.adapters(series.adapter),
  )
  const job = (s) => ex.batch(plan, s.adapter, s.sessions)
  try {
    const start = take(await local.open(job(source)))
    for (let i = 1; i <= checkpoint; i++) take(await start.advance(series.requests(source, i)))
    const resume = take(await start.checkpoint())
    const boundary = await fingerprint(resume)
    await start.close()
    for (const receipt of receipts) assert.equal(receipt.boundary, boundary)
    const next = series.source(weights, 2)
    for (const [id, rule] of [
      ['R', cpu.roundRobin()],
      ['B', cpu.balance()],
    ]) {
      const request = ex.request(job(next), {
        resume,
        policy: ex.policy(cpu.fixed(2), rule),
        workload: { key: 'series', weights, units: 24, expectedRounds: rounds },
      })
      const parallel = take(await real.open(request))
      const serial = take(await local.open(ex.request(job(next), { resume })))
      for (let seq = checkpoint + 1; seq <= rounds; seq++) {
        const cmd = series.requests(next, seq)
        const reply = take(await parallel.advance(cmd))
        assert.deepEqual(reply, take(await serial.advance(cmd)))
        const values = reply.rows.map((x) => x.outputs)
        assert.deepEqual(values, series.expected(weights, seq))
        for (const receipt of receipts) assert.deepEqual(values, receipt.values[seq - 1])
      }
      const final = take(await parallel.checkpoint())
      assert.deepEqual(final, take(await serial.checkpoint()))
      for (const s of final.sessions) {
        assert.equal(s.scope.generation, 2)
        assert.equal(s.lastSeq, rounds)
      }
      await Promise.all([parallel.close(), serial.close()])
      const { placement, learning, launched, reused, activeSlots } = parallel.decision()
      assert.equal(learning, 'resumed')
      assert.equal(activeSlots, 2)
      assert.equal(real.inspect().used, 0)
      assert.equal(real.inspect().bytes, 0)
      facts.push({
        input,
        id,
        boundary,
        matchingArms: receipts.length,
        from: checkpoint + 1,
        to: rounds,
        placement,
        learning,
        launched,
        reused,
        activeSlots,
        restored: await fingerprint(final),
      })
    }
  } finally {
    await Promise.all([local.close(), real.close()])
    for (const key of ['used', 'retiring', 'bytes', 'idle', 'pending'])
      assert.equal(real.inspect()[key], 0)
  }
}
console.log(JSON.stringify(facts, null, 2))
