import { makeCase, drive, describe, handles, check, equal, take, ir } from './cases.mjs'
import { instrument, now } from './trace.mjs'
import { memory, resolution } from '../../multicore-execution/04/common.mjs'
import { verify } from './oracle.mjs'

const Thread = WEB ? Worker : (await import('node:worker_threads')).Worker
const logical = WEB ? navigator.hardwareConcurrency : (await import('node:os')).availableParallelism()
const environment = () => ({
  logical,
  quantumUs: resolution(),
  origin: performance.timeOrigin,
  ...(WEB
    ? { visible: !document.hidden, isolated: crossOriginIsolated, secure: isSecureContext }
    : { node: process.version, pid: process.pid }),
})
export const profile = () => ({ ir, environment: environment() })

export async function run(input, smoke = false) {
  const cfg = { ...input, logical }
  const { id, policy, settings: s } = cfg
  const context = environment()
  const compile = now(),
    app = makeCase(cfg)
  const compileMs = now() - compile
  const observer = instrument(Thread, app.inspect)
  const events = [],
    decisions = [],
    samples = [],
    results = []
  const sample = () => samples.push([now(), memory(), app.inspect().bytes])
  const snap = observer.snapshot
  let loop = 0,
    first,
    probeMs = 0
  function begin(op, kind, seq) {
    observer.start()
    return { loop, op, kind, seq, start: now() }
  }
  function end(ev) {
    ev.end = now()
    const m = observer.marks()
    if (m.length) {
      ev.marks = ev.op === 'together' || ev.kind === 'both' ? m.slice() : [m[0], m.at(-1)]
    }
    Object.assign(ev, observer.end())
    ev.balance = snap()
    events.push(ev)
  }
  const opened = {},
    live = {}
  function record(kind, session, restored = false, probe = false) {
    live[kind] = session
    const pick = (opened[kind] = {
      loop,
      kind,
      restored,
      probe,
      before: session.decision?.(),
      initial: describe(kind, session),
      balance: snap(),
    })
    decisions.push(pick)
  }
  async function open(kind, resume, probe) {
    const ev = begin(probe ? 'reclaim' : resume ? 'resume' : 'open', kind)
    const session = await app.open(kind, loop, resume, probe)
    end(ev)
    record(kind, session, !!resume, !!probe)
  }
  async function close(kind, probe = false) {
    const session = live[kind]
    const item = opened[kind]
    item.final = describe(kind, session)
    const ev = begin(probe ? 'return' : 'close', kind)
    await session.close()
    end(ev)
    item.after = session.decision?.()
    item.released = ev.balance
    delete live[kind]
  }
  sample()
  const start = now()
  app.attach()
  const setupEnd = now()
  const initial = snap()
  let closeStart, finish, final, life
  try {
    for (loop = 0; loop < (smoke ? 1 : (s.opens ?? 1)); loop++) {
      const content = { world: [], batch: [] }
      results.push(content)
      if (policy === 'together') {
        const ev = begin('together', 'both')
        const group = await app.together()
        end(ev)
        app.order.forEach((kind, i) => record(kind, group[i]))
      } else for (const kind of app.order) await open(kind)
      let targets
      if (live.world) {
        const original = [live.world.execution().owners[0].world]
        for (let i = 1; i <= 86; i++) {
          const ev = begin('prelude', 'world', i)
          const reply = take(await drive(live.world, original))
          end(ev)
          ev.commit = reply.commit
        }
        const ev = begin('split', 'world')
        take(await live.world.dispatch(app.split))
        end(ev)
        targets = handles(live.world, app.names)
        opened.world.split = describe('world', live.world)
      }
      sample()
      const total = smoke ? Math.min(s.rounds, s.checkpoint ? 61 : 2) : s.rounds
      for (let seq = 1; seq <= total; seq++) {
        const joint = !!(live.world && live.batch)
        const ev = begin('round', joint ? 'both' : app.order[0], seq)
        // Submission order within a round stays constant across all E6 order blocks.
        const call = (kind) => {
          const op =
            kind === 'world'
              ? drive(live.world, targets, seq === 1 ? app.seeds : {})
              : live.batch.advance(app.sources[loop].commands[seq - 1])
          return op.then((r) => {
            const done = now()
            ev[kind] = done
            const value = take(r)
            content[kind].push(value)
            if (kind === 'world') ev.commit = value.commit
            else ev.publication = value.publication
            if (joint) ev[kind + 'End'] = observer.marks().length - 1
          })
        }
        if (joint) {
          const w = call('world')
          ev.batchStart = observer.marks().length
          await Promise.all([w, call('batch')])
        } else await call(app.order[0])
        end(ev)
        if (!first) first = ev.end
        if (seq === s.checkpoint) {
          const mid = begin('mid', app.order[0], seq)
          const saved = await live[app.order[0]].checkpoint()
          end(mid)
          if (live.world) {
            mid.bytes = saved.data.byteLength
            content.middle = saved
            if (policy !== 'stay4') {
              await close('world')
              await open('world', saved)
              targets = handles(live.world, app.names)
            }
          } else content.half = take(saved)
        }
        if (!(seq % 16)) sample()
      }
      if (live.world) {
        const ev = begin('view', 'world')
        content.frames = take(await drive(live.world, targets, {}, true)).shown
        end(ev)
        const query = begin('observe', 'world')
        content.observed = take(await live.world.dispatch({ verb: 'observe' }))
        end(query)
        const cs = begin('save', 'world')
        content.saved = await live.world.checkpoint()
        end(cs)
        cs.bytes = content.saved.data.byteLength
      }
      if (live.batch) {
        const ev = begin('save', 'batch')
        content.snapshot = take(await live.batch.checkpoint())
        end(ev)
      }
      const [leader, follower] = app.order
      const grant = opened[leader].before?.actual
      await close(leader)
      if (follower) {
        const before = now()
        const occupied = live[follower].decision()
        equal(occupied.actual, app.inspect().used, 'remaining')
        check(grant >= 2, 'leader place')
        await open(leader, undefined, grant)
        equal(grant, live[leader].decision().actual, 'reclaim')
        equal(occupied, live[follower].decision(), 'follower changed')
        await close(leader, true)
        probeMs = now() - before
        await close(follower)
      }
      sample()
    }
  } finally {
    closeStart = now()
    for (const session of Object.values(live)) await session.close()
    await app.close()
    finish = now()
    final = snap()
    life = observer.finish()
  }
  sample()
  const usage = ({ used, retiring, pending, bytes, idle, live }) => [
    used,
    retiring,
    pending,
    bytes,
    idle,
    live,
  ]
  equal([0, 0, 0, 0, 0, 0], usage(final), 'unclean end')
  const verifyStart = now()
  const audit = await verify(cfg, app, results, smoke)
  const verifyMs = now() - verifyStart
  return {
    context,
    compileMs,
    worldHash: app.worldHash,
    rule: app.rule,
    limit: app.limit,
    lifetime: app.lifetime,
    start,
    setupEnd,
    first,
    closeStart,
    finish,
    probeMs,
    verifyMs,
    initial,
    final,
    samples,
    life,
    decisions,
    events,
    audit,
  }
}
