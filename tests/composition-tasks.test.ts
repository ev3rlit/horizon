import test from 'node:test'
import assert from 'node:assert/strict'
import { open, rm, mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  task,
  timeout,
  backoff,
  retry,
  request,
  runTask,
  using,
  finalize,
  taskSchema,
  type TaskContext,
} from '../packages/engine/src/tasks'
import { ok, err, issue, type Result } from '../packages/engine/src/result'
import { milliseconds, seconds } from '../packages/engine/src/chrono'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}
function code(result: Result<unknown>) {
  if (result.ok) assert.fail('expected a failure')
  return result.error.code
}
const busy = () => err(issue('store.busy', { phase: 'effect' }))
const again = task(
  'slot.save',
  request('save.slot.1'),
  timeout(seconds(1)),
  retry(3, 'store.busy'),
  backoff(milliseconds(1)),
)

test('An opened file is closed once on success, failure, cancellation and timeout, before returning', async () => {
  const path = new URL('../examples/studio/worlds/01-boreal.json', import.meta.url)
  for (const mode of ['success', 'failure', 'cancel', 'timeout']) {
    const controller = new AbortController()
    const releases: string[] = [],
      handles: number[] = []
    const run = using(
      () => open(path, 'r'),
      async (file, ctx) => {
        handles.push(file.fd)
        if (mode === 'failure') throw new Error('broken')
        if (mode === 'cancel') controller.abort()
        if (mode === 'timeout' || mode === 'cancel') await delay(5000, 0, { signal: ctx.signal })
        return ok(
          JSON.parse(await file.readFile({ encoding: 'utf8', signal: ctx.signal })).name as string,
        )
      },
      async (file) => {
        await file.close()
        assert.equal(file.fd, -1)
        releases.push('file')
      },
    )
    const result = await runTask(
      task('world.open', timeout(milliseconds(mode === 'timeout' ? 250 : 2000))),
      {
        mode: 'read',
        run: finalize(run, () => {
          releases.push('done')
        }),
      },
      { signal: controller.signal },
    )
    assert.equal(handles.length, 1)
    assert.deepEqual(releases, ['file', 'done'])
    if (mode === 'success') assert.deepEqual(result, ok('Boreal Reach'))
    else
      assert.equal(
        code(result),
        { failure: 'task.failed', cancel: 'task.cancelled', timeout: 'task.timeout' }[mode],
      )
  }
})
test('A lost acknowledgement retries the same request. A non-idempotent writer is never retried', async (t) => {
  const path = await mkdtemp(join(tmpdir(), 'everlight-requests-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  const ids: string[] = [],
    closed: number[] = []
  const run = using(
    (ctx: TaskContext) => ctx.attempt,
    async (n, ctx) => {
      const key = ctx.requestId!
      ids.push(key)
      const item = join(path, key)
      try {
        await writeFile(item, 'saved once ' + n, { flag: 'wx' })
        return busy()
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
        return ok(await readFile(item, 'utf8'))
      }
    },
    (n) => {
      closed.push(n)
    },
  )
  assert.equal(code(await runTask(again, { mode: 'write', run })), 'task.unsafeRetry')
  assert.equal(
    code(
      await runTask(task('save', timeout(seconds(2)), retry(3, 'store.busy')), {
        mode: 'idempotentWrite',
        run,
      }),
    ),
    'task.requestRequired',
  )
  assert.deepEqual(ids, [])
  const result = await runTask(taskSchema.parse(JSON.parse(JSON.stringify(again))), {
    mode: 'idempotentWrite',
    run,
  })
  assert.deepEqual(result, ok('saved once 1'))
  assert.deepEqual(ids, ['save.slot.1', 'save.slot.1'])
  assert.deepEqual(closed, [1, 2])
})
test('Only the allowed transient failures retry, within the total deadline and outside resource cleanup', async () => {
  let tries = 0
  const run = async () => {
    tries++
    return busy()
  }
  assert.equal(code(await runTask(again, { mode: 'read', run })), 'store.busy')
  assert.equal(tries, 3)
  for (const kind of ['rejection', 'cancelled', 'invariant'] as const) {
    const result = await runTask(again, {
      mode: 'read',
      run: () => {
        tries++
        return err(issue('store.busy', { kind }))
      },
    })
    assert.equal(code(result), 'store.busy')
  }
  assert.equal(tries, 6)
  const unavailable = await runTask(again, {
    mode: 'read',
    run: () => {
      tries++
      return err(issue('store.offline'))
    },
  })
  assert.equal(code(unavailable), 'store.offline')
  assert.equal(tries, 7)
  const result = await runTask(again, {
    mode: 'read',
    run: finalize(run, () => {
      throw Error('close failed')
    }),
  })
  if (result.ok) assert.fail()
  assert.equal(result.error.code, 'task.release')
  assert.equal(result.error.cause?.code, 'store.busy')
  assert.equal(tries, 8)
  const timed = await runTask(
    task('open', retry(3, 'store.busy'), timeout(milliseconds(15)), backoff(seconds(0.2))),
    { mode: 'read', run },
  )
  assert.equal(code(timed), 'task.timeout')
  assert.equal(tries, 9)
  const controller = new AbortController()
  controller.abort()
  assert.equal(
    code(await runTask(again, { mode: 'read', run }, { signal: controller.signal })),
    'task.cancelled',
  )
  assert.equal(tries, 9)
})
test('Cancellation while opening releases even a late acquired resource and never starts the body', async () => {
  const signal = new AbortController()
  const started = deferred<void>()
  const ready = deferred<number>()
  const released = deferred<void>()
  let calls = 0
  const promise = runTask(
    again,
    {
      mode: 'read',
      run: using(
        () => {
          started.resolve()
          return ready.promise
        },
        () => {
          calls++
          return ok(1)
        },
        () => {
          calls += 10
          released.resolve()
        },
      ),
    },
    { signal: signal.signal },
  )
  await started.promise
  signal.abort()
  assert.equal(code(await promise), 'task.cancelled')
  ready.resolve(5)
  await released.promise
  assert.equal(calls, 10)
})
