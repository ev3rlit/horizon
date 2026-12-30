import { z } from 'zod'
import * as cpu from 'everlight-engine/cpu'
import * as platform from 'platform'
import * as execution from 'everlight-engine/execution'
import { runtime, world, clock, entity, component, parallel } from 'everlight-engine'
import { seriesAdapter, seriesSource } from './series.ts'
import { terrainAdapter, terrainExecution } from './terrain.mjs'

function equal(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b))
    throw Error(JSON.stringify({ actual: a, expected: b }).slice(0, 700))
}
function take(r) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
const fixed = execution.policy(cpu.fixed(2))
const ids = ['A', 'B', 'C', 'D']
const owners = ids.map((id, i) => ({ scope: { id, generation: 1 }, config: i + 1 }))
const source = seriesSource(owners)
const job = (s) =>
  execution.batch(take(execution.compileExecution(s.document, s.registry)), s.adapter, s.sessions)
const series = job(source)
const entry = new URL('./worker.mjs', import.meta.url)
function command(owners, seq, clock = 'sample') {
  return owners.map(({ scope }) => ({ scope, seq, clock, through: seq * 1000000, inputs: [], cuts: {} }))
}
async function shutdown(host) {
  await host.close()
  const { used, pending, retiring, idle, bytes } = host.inspect()
  equal([used, pending, retiring, idle, bytes], [0, 0, 0, 0, 0])
  equal((await host.open(series)).error.code, 'policy.closed')
}

export async function lifetime(reuse) {
  const h = execution.host(
    fixed,
    platform.workers(entry, reuse ? cpu.reuse() : cpu.fresh()),
    execution.adapters(seriesAdapter()),
  )
  let launched = 0,
    reused = 0
  try {
    const serial = take(await h.open(series, execution.policy(cpu.serial())))
    const reference = []
    for (let i = 1; i <= 16; i++) reference.push(take(await serial.advance(command(owners, i))))
    const expected = take(await serial.checkpoint())
    await serial.close()
    for (let n = 0; n < 16; n++) {
      const live = take(await h.open(series))
      for (let i = 1; i <= 16; i++) equal(take(await live.advance(command(owners, i))), reference[i - 1])
      equal(take(await live.checkpoint()), expected)
      await live.close()
      const d = live.decision()
      equal([d.actual, d.activeSlots], [2, 2])
      launched += d.launched
      reused += d.reused
      const { used, pending, retiring, idle, bytes } = h.inspect()
      equal([used, pending, retiring, idle, bytes], [0, 0, 0, reuse ? 2 : 0, 0])
    }
    equal([launched, reused], reuse ? [2, 30] : [32, 0])
    return { launched, reused, rounds: 256 }
  } finally {
    await shutdown(h)
  }
}

export async function withoutWorker() {
  const host = execution.host(undefined, platform.workers(entry), execution.adapters(seriesAdapter()))
  try {
    const local = take(await host.open(series))
    equal(local.decision().actual, 0)
    const output = take(await local.advance(command(owners, 1)))
    equal(output.publication, 1)
    await local.close()
    const rejected = await host.open(series, fixed)
    equal(rejected.error.code, 'policy.capacity')
    return { actual: 0, publication: output.publication, fixed: rejected.error.code }
  } finally {
    await shutdown(host)
  }
}

export async function integration() {
  const project = runtime.define(
    world.define('Clock', clock.manual(1), entity.define('Gauge', component('total', 0))),
    ids.map((id) => world.instance(id, 'Clock')),
    execution.policy(cpu.limit(4)),
  )
  const plan = runtime.compile(project)
  const step = {
    verb: 'execute',
    operation: parallel(...ids.map((name) => world.step(world.ref(name)))),
  }
  const sync = runtime.run(plan)
  const custom = cpu.register(
    'app.work',
    1,
    z.strictObject({ grain: z.int().positive() }),
    ({ available, units }, { grain }) => Math.min(available, Math.ceil(units / grain)),
  )
  const h = execution.host(
    project,
    platform.workers(entry, cpu.reuse()),
    execution.adapters(seriesAdapter(), seriesAdapter(true), terrainAdapter),
    custom,
  )
  const summary = {}
  try {
    const t = terrainExecution(owners.map(({ scope }, id) => ({ scope, config: { id, n: 32 } })))
    const terrain = job(t)
    const control = take(await h.open(terrain, execution.policy(cpu.serial())))
    const terrainResult = take(await control.advance(command(t.sessions, 1, 'author')))
    await control.close()
    const firstWorld = take(await h.open(plan))
    const laterTerrain = take(await h.open(terrain))
    summary.sequential = [firstWorld.decision().actual, laterTerrain.decision().actual]
    equal(summary.sequential, [4, 0])
    equal(take(await laterTerrain.advance(command(t.sessions, 1, 'author'))), terrainResult)
    await Promise.all([firstWorld.close(), laterTerrain.close()])
    const [a, b] = take(await h.openTogether([execution.request(plan), execution.request(terrain)]))
    summary.together = [a.decision().actual, b.decision().actual]
    equal(summary.together, [2, 2])
    const [m, r] = await Promise.all([a.dispatch(step), b.advance(command(t.sessions, 1, 'author'))])
    equal(take(m), take(runtime.dispatch(sync, step)))
    equal(take(r), terrainResult)
    summary.terrain = terrainResult.rows.length
    const saved = await a.checkpoint()
    await Promise.all([a.close(), b.close()])
    const resume = take(
      await h.open(execution.request(plan, { policy: fixed, world: { resume: saved } })),
    )
    equal(take(await resume.dispatch(step)), take(runtime.dispatch(sync, step)))
    await resume.close()
    const local = take(await h.open(execution.withPolicy(plan, execution.policy(cpu.serial()))))
    equal(local.decision().actual, 0)
    await local.close()
    const widths = []
    for (let i = 0; i < 3; i++) {
      const s = take(await h.open(series))
      widths.push(s.decision().actual)
      equal(take(await s.advance(command(owners, 1))).publication, 1)
      await s.close()
      equal(s.decision().learning, 'observed')
    }
    equal(widths, [4, 0, 2])
    summary.adaptive = widths
    const user = take(
      await h.open(
        execution.request(series, {
          policy: execution.policy(cpu.algorithm('app.work', 1, { grain: 1024 })),
          workload: { key: 'custom', units: 2500 },
        }),
      ),
    )
    equal(user.decision().actual, 3)
    summary.custom = user.decision().actual
    await user.close()
    // The worker omits the dependent series adapter. No group may leak or
    // publish partially, and only an automatic request may retry locally.
    const bad = job(seriesSource(owners, seriesAdapter(true)))
    const fail = await h.openTogether([
      execution.request(plan),
      execution.request(bad, { policy: fixed }),
    ])
    equal(fail.ok, false)
    equal(h.inspect().used, 0)
    const [x, y] = take(await h.openTogether([execution.request(plan), execution.request(bad)]))
    equal([x.decision().actual, y.decision().actual], [0, 0])
    summary.rollback = fail.error.code
    summary.fallback = y.decision().fallback
    equal(summary.fallback, 'installation')
    await Promise.all([x.close(), y.close()])
    const cancelled = take(await h.open(series, fixed))
    const abort = new AbortController()
    const pending = cancelled.advance(command(owners, 1), { signal: abort.signal })
    abort.abort()
    equal((await pending).ok, false)
    equal(cancelled.execution().lastPublished, 0)
    await cancelled.close()
    const again = take(await h.open(series, fixed))
    equal(take(await again.advance(command(owners, 1))).publication, 1)
    await again.close()
    summary.afterCancel = again.decision().actual
    const before = [{ scope: { id: 'Recover', generation: 1 }, config: 7 }, owners[1]]
    const after = before.map(({ scope, config }) => ({ scope: { ...scope, generation: 2 }, config }))
    const first = job(seriesSource(before))
    const lost = take(await h.open(first, fixed))
    take(await lost.advance(command(before, 1)))
    const checkpoint = take(await lost.checkpoint())
    const failure = await lost.advance(command(before, 2))
    equal(failure.error.code, 'execution.workerLost')
    equal(lost.execution().lastPublished, 1)
    equal(h.inspect().used, 0)
    await lost.close()
    const second = job(seriesSource(after))
    const recovered = take(
      await h.open(execution.request(second, { resume: checkpoint, policy: fixed })),
    )
    const replay = take(
      await h.open(
        execution.request(second, { resume: checkpoint, policy: execution.policy(cpu.serial()) }),
      ),
    )
    const output = take(await recovered.advance(command(after, 2)))
    equal(output, take(await replay.advance(command(after, 2))))
    equal(take(await recovered.checkpoint()), take(await replay.checkpoint()))
    await Promise.all([recovered.close(), replay.close()])
    summary.recovery = {
      fault: failure.error.code,
      lastPublished: 1,
      resumedSeq: 2,
      matchingRows: output.rows.length,
    }
    return summary
  } finally {
    runtime.close(sync)
    await shutdown(h)
  }
}
