// One fresh Node process per condition. No pilot, retries, or overwrites.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolution } from '../common.mjs'
import {
  plan,
  work,
  tasks,
  calibration,
  get,
  registered,
  budget,
  blocked,
  quantile,
  stable,
  clockResult,
  build,
} from './study.mjs'
import { checkClock, checkMeta, checkPair, checkReport, original } from './evidence.mjs'
import { metadata, stamp, reserve, save } from './environment.mjs'
import { diagnose } from './probe.mjs'
import { sample, quiet } from './window.mjs'
import { pageForMeter, sampleClock } from './chrome.mjs'
import { summarize } from '../metrics.mjs'

const [phase, id] = process.argv.slice(2)
const t = tasks.find((task) => task.phase === phase && task.id === id)
assert(t, 'collect.mjs P0|P1|P2 <exact case>')
const unlock = reserve(t.name)
try {
  const clock = get(calibration)
  checkClock(clock)
  const records = registered()
  const ledger = budget(records).find((row) => row.id === t.id)
  for (const k of tasks) {
    const prev = records[k.id + '@' + k.phase]
    if (prev?.complete) checkReport(k, prev)
  }
  if (existsSync(t.file)) {
    checkReport(t, get(t.file))
    console.log(t.name, 'already complete')
  } else {
    const gates = blocked(t, records, clock)
    if (gates.length) console.log(t.name, 'withheld by', gates.join(','))
    else {
      if (phase !== 'P0')
        assert(
          tasks.filter((k) => k.same).every((k) => records[k.id + '@P0']?.complete),
          'P0 must finish first',
        )
      assert(ledger.total + 5 <= plan.cap)
      original(t)
      const meta = metadata(t.bundle, [
        'collect.mjs',
        'probe.mjs',
        'evidence.mjs',
        'chrome.mjs',
        'window.mjs',
      ])
      const opts = { ...t.cfg, build: build.source, host: meta.node, platform: t.host, pilot: false }
      if (t.host === 'node') {
        const mod = await import(pathToFileURL(join(work, t.bundle, 'main.mjs')))
        meta.context = { resolutionUs: resolution() }
        checkMeta(meta, t.bundle)
        meta.window = await sample()
        if (quiet(meta.window)) await measure(meta, await mod.setup(opts))
        else {
          console.log('No pairs started: busy before setup', JSON.stringify(meta.window))
          process.exitCode = 75
        }
      } else {
        await pageForMeter(async (page, version, check) => {
          meta.chrome = version
          checkMeta(meta, t.bundle)
          const tick = await sampleClock(page)
          assert(clockResult({ ...tick, complete: true }))
          meta.context = { ...tick, resolutionUs: Math.min(...tick.consecutive.filter((x) => x > 0)) }
          await page.evaluate(
            async (o) => {
              globalThis.runArm = await (await import('/main.mjs')).setup(o)
            },
            { ...opts, host: version },
          )
          await measure(meta, (order) => page.evaluate((o) => globalThis.runArm(o), order), check)
        })
      }
    }
  }
} finally {
  unlock()
}

async function measure(meta, run, check = () => {}) {
  const r = { meta, phase: t.phase, mode: t.same ? 'AA' : 'AB', cfg: t.cfg, pairs: [] }
  assert(!existsSync(t.file))
  console.log(t.name, 'opened', JSON.stringify(meta.window ?? {}))
  for (const [i, order] of plan.order.entries()) {
    const point = stamp()
    assert.equal(point.power, meta.power)
    r.pending = { number: i + 1, order, point }
    save(t.file, r)
    try {
      const pair = t.same ? await diagnose(run, order, t) : await run(order)
      if (pair.audit) {
        r.audit ??= pair.audit
        delete pair.audit
      }
      check()
      const observed = JSON.parse(
        JSON.stringify({ ...r.pending, ...pair, stopped: stamp(), remaining: 0 }),
      )
      r.pairs.push(observed)
      delete r.pending
      checkPair(t, observed, i, meta.power)
      if (i + 1 === plan.order.length) {
        r.complete = true
        checkReport(t, r)
      }
      save(t.file, r)
      console.log(t.name, i + 1, order, ...['A', 'B'].map((k) => quantile(observed[k].elapsed, 0.95)))
    } catch (e) {
      delete r.complete
      r.error = { message: e.message, at: new Date().toISOString() }
      save(t.file, r)
      throw e
    }
  }
  console.log(t.name, JSON.stringify(t.same ? stable(r.pairs) : summarize(r).status))
}
