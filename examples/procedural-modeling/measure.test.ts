import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRecordingDevice } from '../../packages/rendering/src/backend'
import { createRenderer } from '../../packages/rendering/src/host'
import {
  acquireLock,
  checkEdit,
  nextAttempt,
  p95,
  readDisplay,
  summary,
  within,
} from './measure-evidence'
import { camera, crateSequence, documentB01, size, widths } from './measure-scene'

// Mock only the compositor samples. No adapter, browser or real GPU is opened here.
function image(revision: number, width: number) {
  const data = new Uint8Array(640 * 360 * 4)
  const white = (x: number) => {
    data[(180 * 640 + x) * 4] = 255
  }
  for (let i = 0; i < 7; i++) if (((revision << 2) | 2) & (1 << i)) white(i * 8 + 4)
  for (const center of [231, 409]) {
    const radius = width === 10 ? 73 : 58
    for (let x = center - radius; x <= center + radius; x++) white(x)
  }
  return { data, width: 640, height: 360 }
}

test('the stamp and geometry must independently match the current edit', () => {
  for (const [revision, width] of widths.entries())
    assert.deepEqual(readDisplay(image(revision, width)), { displayed: revision, width })
  const step = crateSequence()
  assert.throws(() => step(1))
  step(0)
  const { geometry } = step(1)
  assert.throws(() => checkEdit(1, geometry, readDisplay(image(1, 10))))
  assert.throws(() => checkEdit(1, geometry, readDisplay(image(3, 8))))
  const blank = image(0, 10)
  blank.data.fill(0)
  assert.throws(() => readDisplay(blank), /stamp/)
})

for (const compute of [false, true])
  test(
    (compute ? 'WebGPU' : 'WebGL2') + ' records all 30 edits with stable cap and updated display inputs',
    async () => {
      const device = createRecordingDevice({ compute })
      const renderer = createRenderer({ device })
      try {
        const frames = Array.from(widths.keys(), crateSequence())
        const view = await renderer.view({
          id: 'B01',
          world: frames[0].world,
          document: documentB01,
          size,
          camera,
          jitter: false,
        })
        for (const [revision, { world, geometry }] of frames.entries()) {
          checkEdit(revision, geometry, readDisplay(image(revision, widths[revision])))
          assert.equal(geometry.port.y, 2.5)
          assert.equal(geometry.starboard.y, 2)
          assert.equal(geometry.starboard.volume, 24 * widths[revision])
          assert.ok(
            Math.abs(geometry.port.volume - (revision % 2 ? 209.322666667 : 262.362666667)) < 1e-4,
          )
          device.clear()
          if (revision) await view.update({ world })
          view.render({ time: revision / 60, delta: 1 / 60 })
          const commands = device.commands
          assert.ok(commands.some((c) => c.kind === 'present'))
          assert.ok(commands.some((c) => c.kind === 'submit'))
          const bindings = commands.flatMap((c) =>
            c.kind === 'compute'
              ? [...c.bindings]
              : c.kind === 'raster'
                ? c.batches.flatMap((b) => b.bindings)
                : [],
          )
          assert.ok(bindings.some((b) => b.kind === 'uniform' && b.values?.revision?.[0] === revision))
        }
      } finally {
        renderer.dispose()
      }
      assert.deepEqual(device.live, [])
    },
  )

test('trials stop after interruption, the per-API cap, or the timeout without retrying', async () => {
  const previous = [45, 42, 74].map((p95) => ({
    api: 'webgl2' as const,
    status: 'complete' as const,
    p95,
  }))
  assert.equal(nextAttempt('webgpu', previous), 'webgpu-1')
  assert.throws(() => nextAttempt('webgl2', previous))
  assert.throws(() => nextAttempt('webgpu', [...previous, { api: 'webgpu', status: 'failed' }]))
  assert.throws(() => nextAttempt('webgpu', [...previous, { api: 'webgpu', status: 'running' }]))
  assert.deepEqual(summary(previous)[0], {
    api: 'webgl2',
    runs: [45, 42, 74],
    min: 42,
    median: 45,
    max: 74,
  })
  assert.equal(p95(Array.from({ length: 30 }, (_, i) => 30 - i)), 29)
  assert.throws(() => p95([1, 2]))
  let attempts = 0
  await assert.rejects(
    within('frame', 2, () => {
      attempts++
      return new Promise(() => {})
    }),
    /exceeded/,
  )
  assert.equal(attempts, 1)
})

test('contending or replaced locks keep the original owner intact', () => {
  const folder = mkdtempSync(join(process.cwd(), '.b01-lock-'))
  const path = join(folder, 'device.lock')
  try {
    const release = acquireLock(path, { pid: 1 })
    assert.throws(() => acquireLock(path, { pid: 2 }), { code: 'EEXIST' })
    assert.equal(readFileSync(path, 'utf8'), '{"pid":1}')
    release()
    assert.equal(existsSync(path), false)
    const previous = acquireLock(path, { pid: 3 })
    unlinkSync(path)
    writeFileSync(path, 'replacement')
    previous()
    assert.equal(readFileSync(path, 'utf8'), 'replacement')
  } finally {
    if (existsSync(path)) unlinkSync(path)
    rmdirSync(folder)
  }
})
