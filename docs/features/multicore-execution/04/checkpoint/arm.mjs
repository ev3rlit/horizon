// Reuse the original fixture, reference loop, decision comparator and measurement port.
import { asWorldPool } from 'everlight-engine/worlds'
import { runtime } from 'everlight-engine'
import { villageDriver } from 'lab/driver.ts'
import { canonical } from '../canonical.mjs'
import { now, us, equal, check, take, digest, resolution } from '../common.mjs'
import { referenceVillages, openVillages, confirm, plan } from '../world.mjs'
import { transport } from '../transport.mjs'

export function reference() {
  return referenceVillages(100, 120)
}

const cpu = () => (WEB ? null : process.threadCpuUsage())
const delta = (start) => {
  if (WEB) return null
  const { user, system } = process.threadCpuUsage(start)
  return user + system
}
const cfg = {
  n: 100,
  kind: 'worldProfile',
  workers: 4,
  host: WEB ? navigator.userAgent : process.version,
}
export async function arm(expected) {
  const clock = resolution()
  const start = now()
  const port = transport(4)
  let lab
  try {
    lab = await openVillages(cfg, 'B', port)
    const open = us(now() - start)
    port.reset()
    const timing = [],
      history = [],
      commits = [],
      ticks = []
    for (let seq = 1; seq <= 120; ++seq) {
      const thread = cpu()
      const begin = now()
      const reply = await lab.advance(seq)
      const end = now()
      const hostCpu = delta(thread)
      const trace = port.sweep(begin, end)
      confirm(reply, expected, seq, 100)
      history.push(reply.records)
      commits.push(reply.commit)
      ticks.push(reply.rows[0].steps)
      if (seq > 20) timing.push({ elapsed: us(end - begin), hostCpu, ...trace })
    }
    const frames = await lab.details()
    const observed = take(await lab.session.dispatch({ verb: 'observe' }))
    equal(expected.final, frames, 'final villages')
    port.reset()
    const begin = now()
    const saved = await lab.session.checkpoint()
    const end = now()
    const save = { elapsed: us(end - begin), ...port.sweep(begin, end) }
    const { placement } = lab
    const closing = now()
    await lab.close()
    lab = undefined
    const stopped = await port.close()
    const close = us(now() - closing)
    const final = canonical({ history, frames, observed })
    const hash = await digest(final)
    return {
      saved,
      final,
      record: {
        clock,
        open,
        timing,
        commits,
        ticks,
        save,
        bytes: saved.data.byteLength,
        placement,
        stopped,
        close,
        hash,
      },
    }
  } finally {
    await lab?.close()
    await port.close()
  }
}

// Force four workers on resume, since auto deliberately excludes a resume record.
export async function resume(saved, expected) {
  const port = transport(4)
  const pool = asWorldPool(port.root, 4)
  let live
  try {
    const begin = now()
    live = await runtime.runAsync(plan, { driver: villageDriver, pool, mode: 'parallel', resume: saved })
    const end = now()
    const info = live.execution()
    equal('resident', info.selected, 'reopened')
    check(new Set(info.owners.map((o) => o.slot)).size === 4, 'resume owners')
    const targets = info.owners.map((o) => o.world)
    const detail = async (advance) =>
      take(
        await live.drive({
          targets: advance ? targets : [],
          inputs: {},
          projection: { name: 'detail', targets },
        }),
      )
    equal(expected.final, (await detail(false)).shown, 'resumed')
    const next = await detail(true)
    equal(100, next.rows.length, 'resumed step')
    check(
      next.rows.every((r) => r.steps === 207),
      'continued tick',
    )
    return { elapsed: us(end - begin), commit: info.lastPublished, continued: next }
  } finally {
    await live?.close()
    await pool.close()
    await port.close()
  }
}
