import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { bridge } from '../../../../desktop/rl-bridge.cjs'
import { serve } from '../../scripts/rl/server.mjs'
import { connect } from '../../src/rl/client/index.ts'

const source =
  process.env.RL_EXAMPLE || resolve(import.meta.dirname, '../../../../artifacts/spellimals-learning/03')
test(
  'One desktop manager session serves all consumers without granting control to a CLI attachment',
  {
    skip: !existsSync(join(source, 'run/records.ndjson')) && 'Set RL_EXAMPLE to a completed smoke run.',
    timeout: 45000,
  },
  async (t) => {
    const base = await mkdtemp(join(tmpdir(), 'editor-rl-bridge-'))
    t.after(() => rm(base, { recursive: true, force: true }))
    const service = await serve({ base, attach: [source] })
    let receive, status
    const host = bridge(
      () => assert.fail('no folder should open'),
      (data) => receive?.(data),
      new URL(service.origin).port,
    )
    const requests = []
    const client = connect(
      (state) => {
        status = state
      },
      {
        subscribe(next) {
          receive = next
          return () => {
            receive = undefined
          }
        },
        run(command) {
          requests.push(command)
          return host.run(command)
        },
      },
    )
    t.after(async () => {
      client.close()
      host.dispose()
      await service.close()
    })
    const until = async (ready) => {
      const deadline = Date.now() + 18000
      while (!ready()) {
        assert(Date.now() < deadline, status?.error ?? 'manager response timed out')
        await wait(30)
      }
    }
    await until(() => status?.connected && status.runs[0]?.version)
    assert.equal(status.owner, false)
    assert.deepEqual(status.presets, [{ id: 'spellimals-smoke', title: 'Spellimals · CPU · 시드 71' }])
    await client.claim(service.code)
    assert.equal(status.owner, true)
    const run = status.runs[0]
    assert.equal(run.canControl, false)
    await assert.rejects(client.command(run, 'stop'))
    assert(!requests.some((r) => r.path === '/commands'))
    const reports = new Map()
    const off = Array.from({ length: 14 }, (_, i) => client.select(run, (r) => reports.set(i, r)))
    await until(() => reports.size === 14)
    assert.equal(requests.filter((r) => r.kind === 'stream').length, 1)
    assert.equal(requests.filter((r) => r.path === '/session').length, 1)
    const paths = requests.map((r) => r.path).filter((p) => p?.includes('/report?'))
    assert(paths.length > 0)
    assert.equal(new Set(paths).size, paths.length)
    const row = reports.get(0).timeline[0]
    assert(row.key)
    const details = await Promise.all(
      Array.from(reports.values(), (r) => r.detail(row.key, new AbortController().signal)),
    )
    assert.equal(requests.filter((r) => r.path?.includes('/detail?')).length, 1)
    assert(details.every((d) => d.key === row.key && d.event.action === row.event.action))
    assert.equal(row.event.point.ticks, details[0].event.point.ticks)
    const terminal = reports
      .get(0)
      .timeline.find((r) => ['victory', 'defeat', 'draw'].includes(r.event.point.reason))
    assert(terminal?.event.point.ticks)
    const full = await reports.get(0).detail(terminal.key, new AbortController().signal)
    assert.equal(terminal.event.point.reason, full.event.point.reason)
    assert.equal(terminal.event.point.ticks, full.event.point.ticks)
    off.forEach((unsubscribe) => unsubscribe())
    await assert.rejects(reports.get(0).detail(row.key, new AbortController().signal))
    client.close()
    assert.equal(receive, undefined)
    assert.equal(requests.filter((r) => r.kind === 'disconnect').length, 1)
  },
)
