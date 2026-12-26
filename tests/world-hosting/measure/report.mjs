import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import plan from './plan.json' with { type: 'json' }

export function percentile(xs, fraction) {
  assert.ok(xs.length > 0 && xs.every((x) => Number.isFinite(x) && x >= 0))
  return xs.toSorted((a, b) => a - b)[Math.ceil(xs.length * fraction) - 1]
}
export function spread(xs) {
  assert.equal(xs.length, plan.repeats)
  const min = Math.min(...xs),
    max = Math.max(...xs)
  const average = mean(xs)
  // Population variance describes just the five observed runs. It is not a confidence interval.
  const variance = mean(xs.map((x) => (x - average) ** 2))
  return { median: percentile(xs, 0.5), min, max, range: max - min, variance }
}
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const mean = (xs) => sum(xs) / xs.length

// Workload order is authoritative. Sharing rows at axis intersections avoids
// measuring a baseline twice or increasing any axis after its first failure.
export function eligible(group, index, earlier) {
  if (group !== 'h5' || !index) return true
  const parent = [null, 0, 1, 1, 3, 3][index]
  return earlier[parent]?.pass === true
}

export function summarize(group, index, rows) {
  const shape = plan.groups[group]
  const args = shape.cases[index]
  const metrics = {},
    missed = []
  const stat = (name, read, limit, minimum = false) => {
    const data = spread(rows.map(read))
    metrics[name] = data
    if (limit !== undefined && (minimum ? data.median < limit : data.median > limit)) missed.push(name)
  }
  assert.equal(rows.length, plan.repeats)
  const { rounds } = shape
  const ref = rows[0].verified ?? rows[0].expected
  assert.ok(ref)
  for (const r of rows) assert.deepEqual(r.verified ?? r.expected, ref)
  if (group === 'h3') {
    for (const r of rows) {
      assert.deepEqual([r.delay, r.length], args)
      assert.equal(r.samples.length, rounds)
      assert.deepEqual(r.verified, {
        orders: [1, 1],
        stock: 6,
        cash: 12,
        items: 2,
        delivered: 2,
        unconfirmed: 0,
      })
    }
    for (const field of [
      'candidateMs',
      'serializeMs',
      'storeMs',
      'recoveryMs',
      'stepMs',
      'injectedMs',
      'bytes',
    ]) {
      stat(
        field,
        (r) =>
          percentile(
            r.samples.map((s) => s[field]),
            0.95,
          ),
        ['stepMs', 'injectedMs', 'bytes'].includes(field) ? undefined : shape.stageBudgetMs,
      )
    }
  } else if (group === 'h4') {
    for (const r of rows) {
      assert.deepEqual([r.interval, r.clients], args)
      assert.equal(r.samples.length, rounds * 4)
      assert.equal(r.remaining, 0)
      assert.equal(r.subscriptions, r.clients)
      assert.equal(r.bytes.length, r.clients)
      assert.deepEqual(r.verified, { positions: [3, 5, 2, 0], corrections: rounds, orders: rounds * 4 })
    }
    stat('p95Ms', (r) => percentile(r.samples, 0.95), shape.commandP95Ms)
    for (let i = 0; i < args[1]; i++)
      stat(
        'peer' + i + 'Bytes',
        (r) => (r.bytes[i].sent + r.bytes[i].received) / r.samples.length,
        shape.bytesPerPeerCommand,
      )
    for (const field of ['peakPending', 'peakRequests', 'subscriptions']) stat(field, (r) => r[field])
  } else if (group === 'h5') {
    const modes = ['direct', 'server', 'workers']
    for (const r of rows) {
      const w = r.workload
      assert.deepEqual([w.rooms, w.clients, w.workers], args)
      assert.deepEqual([w.seed, w.warmups, w.rounds], [plan.seed, shape.warmups, rounds])
      assert.deepEqual(
        r.results.map((x) => x.mode),
        modes,
      )
      for (const x of r.results) {
        const t = x.inputToViewMs.raw
        assert.equal(t.length, w.rooms * rounds * 2)
        for (const q of [50, 95, 99]) assert.equal(x.inputToViewMs['p' + q], percentile(t, q / 100))
        assert.equal(x.misses, t.filter((ms) => ms > shape.deadlineMs).length)
        assert.equal(x.refused, 0)
        if (x.mode !== 'direct') assert.ok(x.httpBodyBytes > 0)
      }
    }
    for (const [i, name] of modes.entries()) {
      for (const q of [50, 95, 99])
        stat(
          name + '.p' + q,
          (r) => r.results[i].inputToViewMs['p' + q],
          q === 95 ? shape.p95Ms : undefined,
        )
      stat(
        name + '.missRate',
        (r) => r.results[i].misses / r.results[i].inputToViewMs.raw.length,
        shape.maxMissRate,
      )
      for (const k of ['cpuMs', 'rssMiB', 'httpBodyBytes', 'workerJsonBytes', 'peakOutstanding'])
        stat(name + '.' + k, (r) => r.results[i][k])
    }
  } else {
    assert.equal(group, 'h6')
    for (const r of rows) {
      assert.deepEqual([r.environments, r.batch], args)
      assert.equal(r.samples.length * r.batch, rounds * 4)
      assert.deepEqual(r.verified, { ticks: rounds * 37, decisions: rounds * 4, worlds: 0, leases: 0 })
      for (const s of r.samples) {
        assert.ok(s.gameMs <= s.hostMs && s.toFirstLeaseMs <= s.hostMs)
        assert.ok(s.sent > 0 && s.received > 0)
        assert.ok(
          Math.abs(s.elapsedNs / 1e6 - s.transportMs - s.hostMs - (s.encodeNs + s.decodeNs) / 1e6) <
            0.00001,
        )
      }
    }
    stat(
      'decisionsPerSecond',
      (r) => (r.verified.decisions * 1e9) / sum(r.samples.map((s) => s.elapsedNs)),
      shape.decisionsPerSecond,
      true,
    )
    stat('pythonCodecMs', (r) => mean(r.samples.map((x) => (x.encodeNs + x.decodeNs) / 1e6)))
    stat('roundTripMs', (r) => mean(r.samples.map((x) => x.elapsedNs / 1e6)))
    stat('bodyBytes', (r) => mean(r.samples.map((x) => x.sent + x.received)))
    for (const field of ['transportMs', 'toFirstLeaseMs', 'hostMs', 'gameMs'])
      stat(field, (r) => mean(r.samples.map((x) => x[field])))
    stat('pythonMiB', (r) => r.pythonMiB)
  }
  const peakMiB = Math.max(
    ...rows.flatMap((r) => (group === 'h5' ? r.results.map((x) => x.rssMiB) : [r.rssMiB])),
  )
  assert.ok(Number.isFinite(peakMiB) && peakMiB > 0)
  if (peakMiB > plan.rssMiB) missed.push('peakMiB')
  return { args, pass: !missed.length, missed, peakMiB, metrics }
}

export function readRows(dir, group) {
  return readFileSync(join(dir, group + '.jsonl'), 'utf8')
    .trimEnd()
    .split('\n')
    .map((row) => JSON.parse(row))
}

export function report(dir, group) {
  const rows = readRows(dir, group),
    summaries = []
  for (const index of plan.groups[group].cases.keys()) {
    if (!eligible(group, index, summaries)) continue
    const series = rows.splice(0, plan.repeats)
    for (const [i, r] of series.entries()) assert.deepEqual([r.index, r.repeat], [index, i + 1])
    summaries[index] = summarize(
      group,
      index,
      series.map((r) => r.data),
    )
  }
  assert.equal(rows.length, 0)
  return summaries
}

if (import.meta.main) {
  const [dir = 'docs/measurements/world-hosting/04', ...selected] = process.argv.slice(2)
  const groups = selected.length ? selected : Object.keys(plan.groups)
  console.log(JSON.stringify(Object.fromEntries(groups.map((g) => [g, report(dir, g)])), null, 2))
}
