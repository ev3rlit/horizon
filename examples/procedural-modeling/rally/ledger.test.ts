// All slots are under disposable simulation roots. Production measurement cannot consume them.
import assert from 'node:assert/strict'
import { mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { simulatedLedger, verifyRally, type RallySamples } from './ledger.js'
import rule from '../../../docs/features/procedural-modeling/verification/v3/design/limits.json' with { type: 'json' }

function setup() {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'rally-mock-'))
  const root = temp.path
  let build = 'baseline'
  const { measure, verify } = simulatedLedger((root) => ({
    root,
    build,
    node: 'mock',
    machine: 'test',
    os: 'test',
    cpu: 'test',
    memory: 1,
    platform: 'darwin',
    arch: 'arm64',
  }))
  return {
    dispose: () => temp.remove(),
    root,
    read: () => verify(root),
    setBuild: (v: string) => {
      build = v
    },
    reserve: (run: Parameters<typeof measure>[2]) => measure(root, build, run),
    add: (edit?: (result: RallySamples, slot: number) => void) =>
      measure(root, build, async ({ api, slot, step, dir }) => {
        step('capturing')
        const row: RallySamples = {
          device: { ...rule.device },
          adapter: api,
          warmup: 120,
          frameMs: Array(600).fill(20),
          pairs: Array.from({ length: 600 }, (_, index) => ({
            index,
            errorPx: 0.1,
            matches: 45,
            openings: true,
            level: index > 200 && index < 430 ? 1 : 0,
          })),
          steering: Array.from({ length: 30 }, (_, i) => ({
            angle: i % 2 ? 0 : 0.48,
            created: 0,
            geometryBytes: 0,
          })),
          paint: { created: 0, geometryBytes: 0 },
          edits: Array.from({ length: 30 }, (_, i) => ({
            previewMs: 100,
            fullMs: 1000,
            mm: i % 2 ? 0 : 12,
          })),
          peakVehicleBytes: rule.maxVehicleBytes,
          sharedBytes: 64,
          quality: true,
          files: ['proof.txt'],
        }
        writeFileSync(join(dir, 'proof.txt'), 'dummy evidence')
        edit?.(row, slot)
        return row
      }),
  }
}
test('Reserves under a lock before device work, pins failures and rejects simulated input during real replay', async () => {
  const t = setup()
  try {
    await assert.rejects(
      t.reserve(async ({ step }) => {
        step('probe')
        assert.equal(t.read().stopped?.step, 'probe')
        await assert.rejects(t.add(), /EEXIST/)
        throw Error('device lost')
      }),
      /device lost/,
    )
    const s = t.read()
    assert.deepEqual([s.status, s.used, s.remaining, s.stopped?.status], ['incomplete', 1, 17, 'failed'])
    await assert.rejects(t.add(), /Cannot resume/)
    assert.throws(() => verifyRally(t.root))
  } finally {
    t.dispose()
  }
})
test('Never hides a failed API or rearms a series after success', async () => {
  const t = setup()
  try {
    for (let i = 0; i < 6; ++i)
      await t.add((row, slot) => {
        if (slot % 2 === 0) row.frameMs.fill(22, 0, slot <= 4 ? 31 : 30)
      })
    const s = t.read()
    assert.equal(s.status, 'improve')
    assert.deepEqual(s.groups[0].measures[3].values, [22, 22, 20])
    await assert.rejects(t.add(), /Repeated build/)
    t.setBuild('candidate')
    for (let i = 0; i < 6; ++i) await t.add()
    assert.equal(t.read().status, 'complete')
    assert.equal(t.read().chosen, 'candidate')
    await assert.rejects(t.add(), /Cannot resume complete/)
    assert.equal(t.read().used, 12)
  } finally {
    t.dispose()
  }
})
test('The best admissible batch survives a regression, the last slot is final', async () => {
  const t = setup()
  try {
    for (const [build, delay] of [
      ['base', 25],
      ['better', 24],
      ['worse', 21],
    ] as const) {
      t.setBuild(build)
      for (let i = 0; i < 6; ++i)
        await t.add((row) => {
          row.frameMs.fill(delay)
          if (build === 'worse') for (const e of row.edits) e.previewMs = 101
        })
    }
    const s = t.read()
    assert.deepEqual([s.chosen, s.status, s.used, s.remaining], ['better', 'exhausted', 18, 0])
    await assert.rejects(t.add(), /Cannot resume exhausted/)
  } finally {
    t.dispose()
  }
})
test('Incomplete, reordered, invalid or out-of-budget evidence cannot pass by being fast', async () => {
  for (const bad of [
    (s: RallySamples) => s.frameMs.pop(),
    (s: RallySamples) => s.pairs.reverse(),
    (s: RallySamples) => s.pairs[44].matches--,
    (s: RallySamples) => (s.pairs[55].errorPx = 1.01),
    (s: RallySamples) => (s.edits[3].previewMs = 0),
    (s: RallySamples) => (s.steering[4].geometryBytes = 4),
    (s: RallySamples) => s.peakVehicleBytes++,
    (s: RallySamples) => (s.quality = false),
    (s: RallySamples) => (s.files = ['../rally07.json']),
  ]) {
    const t = setup()
    try {
      await assert.rejects(t.add(bad))
      assert.equal(t.read().stopped?.status, 'failed')
    } finally {
      t.dispose()
    }
  }
})
test('Replay detects changes to a build, an adapter, the receipt and the original capture', async () => {
  const t = setup()
  try {
    await t.add()
    t.setBuild('different')
    await assert.rejects(t.add(), /mid-batch/)
    t.setBuild('baseline')
    await t.add()
    await assert.rejects(
      t.add((s) => (s.adapter = 'other adapter')),
      /Changed graphics adapter/,
    )
    const receipt = join(t.root, 'rally07-1', 'run.json')
    const original = readFileSync(receipt, 'utf8')
    const forged = JSON.parse(original)
    forged.p95.frameMs = 2
    writeFileSync(receipt, JSON.stringify(forged))
    assert.throws(t.read, /Changed p95/)
    writeFileSync(receipt, original)
    writeFileSync(join(t.root, 'rally07-1', 'proof.txt'), 'changed')
    assert.throws(t.read, /Changed capture files/)
  } finally {
    t.dispose()
  }
})
