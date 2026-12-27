import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bounded, competingPids, exclusive } from './guard'
import { elapsedQuery, validateTime, webgpuTime } from './meter'
import { measuredFrame } from '@everlight/rendering/device'

test('competing owners and renderers start zero browsers and keep the shared lock intact', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'graphics-test-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const path = join(dir, 'lock')
  assert.deepEqual(
    competingPids('123456 node --import tsx examples/rendering/graphics/recovery/run.ts webgpu motion'),
    [123456],
  )
  const none = () => []
  let launched = 0
  const start = async () => {
    launched++
  }
  assert.deepEqual(
    competingPids(
      ' 3 /Applications/Google Chrome --headless=new\n 2 /bin/node --test tests/gpu/check.ts\n5 node server.js',
    ),
    [3, 2],
  )
  assert.deepEqual(
    competingPids(
      [
        '100 node examples/rendering/execution/measure/run.ts mock day',
        '101 node examples/rendering/execution/measure/dependencies.ts --trace',
        '102 node examples/rendering/execution/measure/run.ts gpu day',
        '103 node examples/rendering/execution/measure/capture-v3.mjs',
        '104 node examples/rendering/graphics/run.ts compare webgpu 720 taa',
        '105 node examples/rendering/graphics/run.ts cross webgl2 720 native',
        '106 node examples/rendering/graphics/run.ts capture webgpu 720',
        '107 node examples/rendering/graphics/run.ts prior webgpu 1080 taa boundedTaa',
      ].join('\n'),
    ),
    [102, 103, 106],
  )
  await assert.rejects(
    exclusive(start, path, () => [4]),
    /active/,
  )
  assert.ok(!existsSync(path))
  await exclusive(
    async () => {
      await assert.rejects(exclusive(start, path, none), /occupied/)
      assert.equal(JSON.parse(readFileSync(path, 'utf8')).pid, process.pid)
      renameSync(path, path + '.moved')
      writeFileSync(path, 'replaced')
    },
    path,
    none,
  )
  assert.equal(launched, 0)
  assert.equal(readFileSync(path, 'utf8'), 'replaced')
})

test('timeout and loss end the sequence without another attempt, even when the page never replies', async () => {
  for (const cause of ['timed out', 'Device lost', 'Page crashed']) {
    let calls = 0
    const run = async () => {
      for (let i = 0; i < 3; i++)
        await bounded(
          'frame',
          async () => {
            calls++
            if (cause === 'timed out') return new Promise(() => {})
            throw Error(cause)
          },
          10,
        )
    }
    await assert.rejects(run(), new RegExp(cause))
    assert.equal(calls, 1)
  }
})

test('GPU unions are charged to a single fresh submission, never the previous report', () => {
  const time = measuredFrame(13, ['surface', 'sky'], [1000000n, 5000000n, 3000000n, 7000000n], 10)!
  assert.equal(webgpuTime([13], time, null, 10, false, true).gpu, 6)
  assert.equal(webgpuTime([13], time, time, 10, false, true).missing, 'expired')
  assert.equal(webgpuTime([12, 13], time, null, 10, false, true).missing, 'multiple')
  assert.equal(webgpuTime([14], time, null, 10, false, true).missing, 'identity')
  assert.equal(webgpuTime([13], time, null, 10, true, true).missing, 'incomplete')
  assert.equal(webgpuTime([13], time, null, 10, false, false).missing, 'unsupported')
  assert.equal(validateTime(10.35, 10).gpu, 10.35)
  assert.equal(validateTime(10.351, 10).missing, 'range')
  assert.equal(validateTime(0, 10).missing, 'incomplete')
  assert.equal(measuredFrame(13, ['bad'], [2n, 1n], 10), null)
  assert.equal(measuredFrame(13, ['bad'], [0n, 1n], 10), null)
})

test('WebGL waits for its whole query once, rejects disjoint and frees all queries', async () => {
  let disjoint = false
  let count = 0,
    active = 0,
    polls = 0
  const gl = {
    getExtension: () => ({ TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2, QUERY_COUNTER_BITS_EXT: 3 }),
    getQuery: () => 64,
    getParameter: () => disjoint,
    createQuery: () => {
      count++
      return {}
    },
    deleteQuery: () => count--,
    beginQuery: () => {
      assert.equal(active++, 0)
    },
    endQuery: () => {
      assert.equal(active--, 1)
    },
    QUERY_RESULT_AVAILABLE: 4,
    QUERY_RESULT: 5,
    getQueryParameter: (_: unknown, code: number) => (code === 4 ? ++polls >= 2 : 6000000),
  }
  const q = elapsedQuery(gl as unknown as WebGL2RenderingContext)
  q.start()
  assert.throws(() => q.start(), /Pending/)
  q.stop()
  assert.equal((await q.read([17], 10)).gpu, 6)
  assert.equal(polls, 2)
  q.start()
  q.stop()
  disjoint = true
  assert.equal((await q.read([18], 10)).missing, 'disjoint')
  q.start()
  q.dispose()
  assert.equal(count, 0)
  assert.equal(active, 0)
})
