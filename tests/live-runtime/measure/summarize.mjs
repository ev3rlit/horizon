// Independent replay of the arithmetic and of all input / receipt invariants.
// A later series may replace an affected path only as a complete set of six.
import { readFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { root, shot, percentile } from './common.mjs'
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const series = process.argv.slice(2)
if (!series.length) series.push('baseline')
const transports = ['cli', 'http', 'ws', 'unix', 'stdio']
const graphics = ['webgpu', 'webgl2']
const methods = [...transports, 'A', 'B', ...graphics]
const metric = (values) => {
  assert(values.length && values.every(Number.isFinite))
  const ordered = values.toSorted((a, b) => a - b)
  const i = Math.floor(ordered.length / 2)
  return {
    min: ordered[0],
    median: shot((ordered[i] + ordered[ordered.length - i - 1]) / 2),
    max: ordered.at(-1),
  }
}
const select = (name, n, tag) => root + '/' + tag + '/' + name + '-' + n + '.json'
const summary = {}
const within = (a, b) => assert(Math.abs(a - b) < 0.002)
for (const name of methods) {
  const tag = series.findLast((t) => existsSync(select(name, 1, t)))
  if (!tag && process.env.LIVE_PARTIAL === '1') continue
  assert(tag, 'Missing path ' + name)
  const canvas = graphics.includes(name),
    functions = ['A', 'B'].includes(name)
  const runs = [],
    all = [],
    structural = [],
    latency = [],
    host = [],
    caller = [],
    gaps = []
  const seen = new Set()
  for (let n = 1; n <= 6; n++) {
    const record = read(select(name, n, tag))
    const { rows, residual } = record
    assert(Object.values(residual).every((x) => x === 0))
    assert.equal(record.n ?? record.iteration, n)
    assert.equal(rows.length, canvas ? 35 : functions ? 3 : 30)
    assert.equal(record.seed, canvas ? 42 : 71)
    if (canvas) {
      assert.equal(record.api, name)
      assert.equal(record.clock.hz, 60)
      assert(record.clock.visible && record.clock.focus && !record.visibility.length)
      assert(!/Swiftshader|software|llvmpipe/i.test(record.adapter))
      assert.equal(record.released.length, 1)
      assert.equal(record.released[0].memory.handles, 0)
      assert(Object.values(record.released[0].memory.live).every((v) => v === 0))
      assert.equal(record.film.count > 35, true)
      assert.equal(new Set(rows.map((r) => r.frame)).size, 35)
      assert.equal(new Set(rows.map((r) => r.edit.link)).size, 35)
      assert.equal(new Set(rows.map((r) => r.ack.link)).size, 1)
      assert.equal(new Set(rows.map((r) => r.digest)).size, 35)
      for (const [index, r] of rows.entries()) {
        assert.equal(
          r.input,
          [
            'chassis',
            'cab',
            'body',
            ...Array.from({ length: 30 }, (_, k) => 2070 - 10 * k),
            'finish',
            'bars',
          ][index],
        )
        assert.deepEqual([r.revision, r.inputVersion, r.device], [index, index + 1, 1])
        assert.deepEqual(
          [r.groups, r.placements],
          [
            [5, 67],
            [11, 104],
            [16, 122],
          ][index] ?? (index < 33 ? [16, 122] : index === 33 ? [26, 198] : [27, 200]),
        )
        assert.equal(r.bed, index < 3 ? 2080 : index >= 33 ? 1780 : r.input)
        assert.deepEqual([r.edit.transport, r.ack.transport], ['http', 'ws'])
        assert(r.start <= r.edit.received)
        within(r.display, r.ack.committed - r.edit.received)
        assert(r.edit.order + 1 === r.ack.order)
        assert(
          r.edit.received <= r.edit.accepted &&
            r.edit.accepted <= r.edit.committed &&
            r.edit.committed <= r.ack.received &&
            r.ack.received <= r.ack.committed,
        )
        const t = r.times
        assert(
          t.prepare <= t.prepared &&
            t.prepared <= t.submitted &&
            t.submitted <= t.device &&
            t.device <= t.visible,
        )
        const isStructure = typeof r.input === 'string'
        const value = {
          run: n,
          input: r.input,
          ms: r.display,
          host: r.edit.host,
          mirror: shot(t.prepared - t.prepare),
          render: shot(t.visible - t.prepared),
        }
        if (isStructure) structural.push(value)
        else all.push(value)
      }
      const inputs = rows.slice(3, 33)
      const p95 = percentile(inputs.map((r) => r.display))
      // The parent that spawns the CLI also hosts the session. Pair the timestamps
      // per request before computing a percentile. Browser clocks are independent.
      const launchToDisplay = shot(percentile(inputs.map((r) => r.ack.committed - r.start)))
      const launchToReceipt = shot(percentile(inputs.map((r) => r.edit.received - r.start)))
      const costs = rows.filter((r) => typeof r.input === 'string').map((r) => r.display)
      latency.push(p95)
      runs.push({
        n,
        p95,
        launchToDisplay,
        launchToReceipt,
        deviceReady: record.deviceReady,
        costs,
        frames: record.film.count,
        passed: p95 <= 250 && Math.max(...costs) <= 1000,
      })
      continue
    }
    assert.equal(record.hz, 60)
    assert.equal(record.name, name)
    assert.deepEqual(
      rows.map((r) => r.n),
      rows.map((_, i) => i + 1),
    )
    for (const [i, r] of rows.entries()) {
      assert.equal(r.order, i + 1)
      assert(r.tick > 0 && r.tick > (rows[i - 1]?.tick ?? 0))
      assert(
        r.received <= r.accepted &&
          r.accepted <= r.queued &&
          r.queued <= r.running &&
          r.running <= r.committed,
      )
      within(r.host, r.committed - r.received)
      assert.equal(r.transport, functions || name === 'cli' ? 'http' : name)
      if (functions || name === 'cli') {
        assert(!seen.has(r.pid))
        seen.add(r.pid)
      }
    }
    assert.equal(new Set(rows.map((r) => r.link)).size, record.connections)
    if (functions) {
      assert.equal(record.connections, 3)
      assert.deepEqual(
        rows.map((r) => [r.hp, r.power, r.revision]),
        [
          [80, 160, 0],
          [80, 240, 1],
          [50, 150, 1],
        ],
      )
      assert.deepEqual(record.control, { hp: 60, power: 120 })
      assert.equal(record.callers.length, 2)
      const ms = rows[1].host
      host.push(ms)
      runs.push({ n, ms, passed: ms <= 250 })
      continue
    }
    assert.equal(record.before.subscriptions, 0)
    assert.equal(name === 'cli' ? record.connections === 30 : record.connections < 30, true)
    assert.deepEqual(record.final, [70, 30, 31])
    assert.deepEqual(
      record.updates,
      rows.map((r, i) => [i + 1, 99 - i]),
    )
    for (const [i, r] of rows.entries()) {
      assert.equal(r.hp, 99 - i)
      assert.equal(r.revision, 0)
      all.push({ run: n, input: r.hp, ms: r.elapsed, host: r.host })
    }
    const h = percentile(rows.map((r) => r.host)),
      c = percentile(rows.map((r) => r.elapsed))
    host.push(h)
    caller.push(c)
    runs.push({
      n,
      hostP95: h,
      callerP95: c,
      connections: record.connections,
      passed: h <= 50 && (name !== 'cli' || c <= 500),
    })
    gaps.push(record)
  }
  const biggest = (a, field = 'ms') => a.reduce((high, row) => (row[field] > high[field] ? row : high))
  const stats = functions
    ? { host: metric(host) }
    : canvas
      ? {
          p95: metric(latency),
          launchToDisplay: metric(runs.map((r) => r.launchToDisplay)),
          launchToReceipt: metric(runs.map((r) => r.launchToReceipt)),
          deviceReady: metric(runs.map((r) => r.deviceReady)),
          worst: biggest(all),
          structureMax: metric(runs.map((r) => Math.max(...r.costs))),
          slowStructure: biggest(structural),
          over: structural.filter((v) => v.ms > 1000).length,
          stages: Object.fromEntries(
            ['chassis', 'cab', 'body', 'finish', 'bars'].map((key) => [
              key,
              metric(structural.filter((r) => r.input === key).map((r) => r.ms)),
            ]),
          ),
        }
      : {
          host: metric(host),
          caller: metric(caller),
          worst: biggest(all),
          slowHost: biggest(all, 'host'),
          resources: Object.fromEntries(
            [
              'hostSetup',
              'connect',
              'authenticated',
              'subscribe',
              'unsubscribe',
              'close',
              'clientExit',
              'hostRelease',
            ].map((k) => [k, metric(gaps.map((run) => run[k]))]),
          ),
        }
  summary[name] = { tag, passed: runs.filter((r) => r.passed).length, ...stats, runs }
}
console.log(JSON.stringify(summary, null, 2))
