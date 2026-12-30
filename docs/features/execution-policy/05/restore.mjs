// Untimed reconstruction of the boundary attested by both policies in both hosts.
import * as cpu from 'everlight-engine/cpu'
import { workers } from 'platform'
import * as ex from 'everlight-engine/execution'
import * as series from '../01/series.mjs'
import { canonical } from '../../multicore-execution/04/canonical.mjs'
import { digest, take, equal, check } from '../../multicore-execution/04/common.mjs'

const fingerprint = (state) => digest(canonical(state))
export async function restore({ settings, boundary, values }) {
  const { weights, rounds, checkpoint } = settings
  const source = series.source(weights)
  const plan = take(ex.compileExecution(source.document, source.registry))
  const local = ex.host(ex.policy(cpu.serial()), ex.adapters(series.adapter))
  const real = ex.host(
    ex.policy(cpu.limit(2)),
    workers(new URL('./worker.mjs', import.meta.url), cpu.reuse()),
    ex.adapters(series.adapter),
  )
  const job = (s) => ex.batch(plan, s.adapter, s.sessions)
  const facts = []
  let resume, final
  try {
    const start = take(await local.open(job(source)))
    for (let i = 1; i <= checkpoint; i++) {
      const reply = take(await start.advance(series.requests(source, i)))
      equal(
        values[i - 1],
        reply.rows.map((r) => r.outputs),
        'pre-restore',
      )
    }
    resume = take(await start.checkpoint())
    equal(boundary, await fingerprint(resume), 'checkpoint')
    await start.close()
    const next = series.source(weights, 2)
    for (const [id, rule] of [
      ['R', cpu.roundRobin()],
      ['B', cpu.balance()],
    ]) {
      const request = ex.request(job(next), {
        resume,
        policy: ex.policy(cpu.fixed(2), rule),
        workload: { key: 'series', weights, units: 24, expectedRounds: rounds },
      })
      const parallel = take(await real.open(request))
      const serial = take(await local.open(ex.request(job(next), { resume })))
      for (let seq = checkpoint + 1; seq <= rounds; seq++) {
        const cmd = series.requests(next, seq)
        const reply = take(await parallel.advance(cmd))
        equal(take(await serial.advance(cmd)), reply, 'serial reply')
        const outputs = reply.rows.map((x) => x.outputs)
        equal(series.expected(weights, seq), outputs, 'integer formula')
        equal(values[seq - 1], outputs, 'retained outputs')
      }
      final = take(await parallel.checkpoint())
      equal(take(await serial.checkpoint()), final, 'end')
      for (const s of final.sessions) {
        check(s.scope.generation === 2 && s.lastSeq === rounds, 'owner')
      }
      await Promise.all([parallel.close(), serial.close()])
      const { placement, learning, launched, reused, activeSlots } = parallel.decision()
      check(learning === 'resumed' && activeSlots === 2, 'resume')
      check(real.inspect().used === 0 && real.inspect().bytes === 0, 'release')
      facts.push({
        id,
        boundary,
        from: checkpoint + 1,
        to: rounds,
        placement,
        learning,
        launched,
        reused,
        activeSlots,
        restored: await fingerprint(final),
      })
    }
    equal(facts[0].restored, facts[1].restored, 'policies')
  } finally {
    await Promise.all([local.close(), real.close()])
    for (const key of ['used', 'retiring', 'bytes', 'idle', 'pending'])
      equal(0, real.inspect()[key], key)
  }
  return { facts, resume, final }
}
