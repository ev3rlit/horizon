// 03 instrumentation smoke. No warmup, pairing or performance decision.
import assert from 'node:assert/strict'
import { arch, platform, cpus } from 'node:os'
import { nodeCpuPool } from 'everlight-engine/cpu/node'
import { asWorldPool } from 'everlight-engine/worlds'
import { ResidentLaboratory } from '../../examples/multi-world-runtime/lab/resident.ts'
import { Laboratory } from '../../examples/multi-world-runtime/lab/laboratory.ts'

const root = nodeCpuPool(4, new URL('./village-worker.ts', import.meta.url))
const pool = asWorldPool(root)
const evidence = {
  stage: '03',
  purpose: 'instrumentation smoke only',
  pairs04: 0,
  host: { node: process.version, platform: platform(), arch: arch(), cpu: cpus()[0].model },
  seed: 731,
  hz: 4,
  split: 86,
  villages: 100,
  workers: 4,
  samples: [],
}
let live, resumed
const sync = new Laboratory(evidence.split)
function same(lab) {
  assert.equal(lab.worlds.length, evidence.villages)
  for (const [i, b] of lab.worlds.entries()) {
    const expected = sync.worlds[i]
    assert.deepEqual(b.state, expected.state, 'state ' + i)
    assert.deepEqual(b.log, expected.log, 'history ' + i)
    assert.equal(b.tick, expected.tick)
  }
}
try {
  const start = performance.now()
  live = await ResidentLaboratory.open({ mode: 'parallel', pool }, evidence.split)
  const opened = performance.now()
  await live.advance(evidence.split)
  evidence.openMs = opened - start
  evidence.toSplitMs = performance.now() - opened
  sync.advance(evidence.split)
  const info = live.session.execution()
  assert.equal(info.selected, 'resident')
  evidence.distribution = Array.from(
    { length: 4 },
    (_, slot) => info.owners.filter((o) => o.slot === slot).length,
  )
  assert(evidence.distribution.every((n) => n > 0))
  await live.advance(12)
  sync.advance(12)
  for (const tick of [99, 100]) {
    const before = live.session.execution().lastPublished
    const first = performance.now()
    await live.advance()
    const elapsedMs = performance.now() - first
    const { lastPublished, bytes } = live.session.execution()
    assert(lastPublished > before)
    assert.equal(live.tick, tick)
    evidence.samples.push({ tick, elapsedMs, lastPublished, managedBytes: bytes, root: root.inspect() })
    sync.advance()
    same(live)
  }
  const saved = await live.checkpoint()
  evidence.checkpointBytes = saved.resume.data.byteLength
  await live.close()
  resumed = await ResidentLaboratory.restore(saved, { mode: 'serial' })
  same(resumed)
  await resumed.advance()
  sync.advance()
  same(resumed)
  evidence.matchedThrough = resumed.tick
} finally {
  await resumed?.close()
  await live?.close()
  sync.close()
  await pool.close()
  await root.close()
}
evidence.closed = root.inspect()
assert.deepEqual(evidence.closed, { used: 0, retiring: 0, pending: 0, bytes: 0 })
console.log(JSON.stringify(evidence, null, 2))
