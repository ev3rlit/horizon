import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { withGpuLock, within } from '../tools/gpu-guard'

test('GPU isolation refuses a lock or running browser without launching or removing a replacement lock', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'everlight-guard-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const path = join(folder, 'trial.lock')
  let opened = 0
  const open = async () => ++opened
  const options = { path, processes: () => '' }
  await withGpuLock(async () => {
    await assert.rejects(withGpuLock(open, options), new RegExp('pid.*' + process.pid))
    assert.ok(existsSync(path))
  }, options)
  for (const line of [
    '999999 chrome --headless',
    '999999 /bin/node --import tsx tools/render.ts',
    '999999 node tests/gpu/sky.test.ts',
  ]) {
    await assert.rejects(withGpuLock(open, { path, processes: () => line }), /pid 999999/)
    assert.ok(!existsSync(path))
  }
  assert.equal(opened, 0)
  await withGpuLock(async () => {
    renameSync(path, path + '.old')
    writeFileSync(path, 'replacement')
  }, options)
  assert.equal(readFileSync(path, 'utf8'), 'replacement')
})

test('Timeout, loss or stalled browser ends the session without retries or subsequent requests', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'everlight-timeout-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const path = join(folder, 'trial.lock')
  for (const failure of ['timeout', 'lost', 'stalled']) {
    let started = 0,
      next = 0
    await assert.rejects(
      withGpuLock(
        async () => {
          await within('probe', 5, async () => {
            started++
            if (failure === 'timeout') return new Promise<never>(() => {})
            throw Error(failure)
          })
          next++
        },
        { path, processes: () => '' },
      ),
      failure === 'timeout' ? /exceeded/ : new RegExp(failure),
    )
    assert.deepEqual([started, next, existsSync(path)], [1, 0, false])
  }
})
