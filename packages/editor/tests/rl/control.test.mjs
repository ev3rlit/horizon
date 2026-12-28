// EVERLIGHT_CONTROL_SMOKE=1 node --import tsx --test packages/editor/tests/rl/control.test.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { registry } from '../../scripts/rl/runs.mjs'

const smoke = process.env.EVERLIGHT_CONTROL_SMOKE === '1'
const parent = resolve(import.meta.dirname, '../../../../artifacts/rl-editor-03')
async function until(done) {
  const deadline = Date.now() + 120000
  while (!done()) {
    assert(Date.now() < deadline, 'managed process did not reach the expected boundary')
    await wait(20)
  }
}

for (const cause of ['disconnect', 'trainer-exit']) {
  test(
    'P5-C · ' + cause + ' after buffered decisions',
    {
      skip: !smoke || (cause === 'trainer-exit' && process.platform === 'win32'),
    },
    async (t) => {
      mkdirSync(parent, { recursive: true })
      const base = mkdtempSync(join(parent, 'control-'))
      t.diagnostic(base)
      const manager = registry({ base, changed() {} })
      t.after(() => manager.close())
      const start = { commandId: 'first', op: 'start', expectedRevision: 0, preset: 'spellimals-smoke' }
      const { runId, attemptId } = manager.command(start)
      const run = manager.runs.get(runId)
      const file = (name) => join(run.folder, name)
      const read = (name) => JSON.parse(readFileSync(file(name)))
      const rows = (name) => readFileSync(file(name), 'utf8').trim().split('\n').map(JSON.parse)
      await until(() => run.buffered > 0 || !manager.busy)
      assert.equal(run.phase, 'running')
      const pause = { runId, attemptId, commandId: 'hold', op: 'pause', expectedRevision: 0 }
      assert.equal(manager.command(pause).status, 'accepted')
      await until(() => run.phase === 'paused' || !manager.busy)
      assert.equal(run.phase, 'paused')
      const receipt = manager.lookup('hold')
      assert.equal(receipt.status, 'applied')
      assert.deepEqual(manager.command(pause), receipt)
      const group = run.child.pid
      if (cause === 'disconnect') {
        const lost = Date.now()
        await run.monitor.close()
        assert.equal(manager.publicRuns(true)[0].canControl, false)
        assert.throws(
          () => manager.command({ ...pause, expectedRevision: 1, commandId: 'go', op: 'resume' }),
          /disconnected/,
        )
        await until(() => !manager.busy)
        assert(Date.now() - lost >= 30000)
        assert.equal(run.phase, 'interrupted')
        const end = read('interrupted.json')
        const tokens = rows('run/records.ndjson')
          .map((r) => r.token)
          .filter((r) => r.decision > 0)
        assert(end.buffered > 0 && end.buffered === tokens.length)
        assert.deepEqual(end.unused, tokens)
        assert.equal(end.lastSuccessfulUpdate, 0)
        assert.equal(end.reason, 'controller unavailable while paused')
        assert.deepEqual(
          read('editor/trainer-end.json').applied.map((x) => x.op),
          ['pause'],
        )
        const [opened, closed] = rows('editor/hosts.ndjson')
        assert.equal(closed.kind, 'closed')
        assert.equal(closed.session, opened.session)
        for (const key of ['rooms', 'workers', 'outstanding', 'leases', 'sessions', 'traceErrors'])
          assert.equal(closed[key], 0, key)
        t.diagnostic('unused tokens: ' + tokens.length)
      } else {
        // Only the direct training process of this specific detached test job may be signalled.
        const pid = Number(execFileSync('pgrep', ['-P', String(group)], { encoding: 'utf8' }).trim())
        assert(Number.isSafeInteger(pid) && pid > 1)
        const info = execFileSync('ps', ['-p', String(pid), '-o', 'ppid=,pgid=,command='], {
          encoding: 'utf8',
        })
        assert.deepEqual(info.trim().split(/\s+/).slice(0, 2), [String(group), String(group)])
        assert(info.includes('/train.py ') && info.includes(file('run')))
        process.kill(pid, 'SIGTERM')
        await until(() => !manager.busy)
        assert.equal(run.phase, 'failed')
        assert.equal(read('failed.json').id, runId)
      }
      assert(!existsSync(file('completed.json')))
      assert.equal(read('editor/end.json').phase, run.phase)
      assert.equal(run.child, undefined)
      if (process.platform !== 'win32') {
        await until(() => {
          try {
            process.kill(-group, 0)
            return false
          } catch (err) {
            assert.equal(err.code, 'ESRCH')
            return true
          }
        })
      }
      assert.equal(manager.command(start).runId, runId)
      assert.deepEqual(readdirSync(join(base, 'jobs')), [runId])
      assert(!manager.busy)
    },
  )
}
