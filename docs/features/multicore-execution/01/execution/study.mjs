import { now, us, check, equal, pairOrder, compare, stats } from '../common.mjs'
import { pool } from '../pool.mjs'
import { session, sessions } from './terrain.mjs'
import { audit, pending, sameFields, send } from './audit.mjs'
import { open } from '../village.mjs'

const partition = (slot, slots, total, n) => ({ start: (slot * total) / slots, size: total / slots, n })
const flatten = (replies) => replies.flatMap((r) => r.body)

// For E6, the same owner selects inputs, joins both rasters and commits in both arms.
function split(team, n) {
  const owner = session(0, n, !!team)
  return {
    async round(seq) {
      const start = now()
      let report = owner.start(seq),
        replies = [],
        sent,
        received
      if (team) {
        const ticket = pending(report)
        const jobs = team.lanes.map((lane, i) =>
          send(lane, seq, n, team.lanes.length === 1 ? ['hills', 'rock'] : [i ? 'rock' : 'hills']),
        )
        sent = now()
        replies = await Promise.all(jobs)
        received = now()
        const fields = Object.assign({}, ...replies.map((r) => r.body))
        check(fields.hills.byteLength + fields.rock.byteLength === 8 * n * n, 'transfer size')
        report = owner.finish(ticket, fields)
      }
      const values = [owner.value(report, seq)]
      const done = now()
      return {
        start,
        done,
        values,
        replies,
        prepare: team ? us(sent - start) : 0,
        finish: team ? us(done - received) : 0,
      }
    },
    inspect: () => [owner.inspect()],
    snapshot: () => ({ terrain: [owner.snapshot()], village: [] }),
    close: () => owner.close(),
  }
}

// E5 and E7 run the entire session, including commit, where the session lives.
async function resident(team, n, mixed, concurrent) {
  const count = team?.lanes.length ?? 1
  const width = concurrent ? 2 : count
  const terrainIndex = (i) => (concurrent ? i - 2 : i)
  if (team)
    await team.all((i) => ({
      op: 'open',
      terrain: terrainIndex(i) >= 0 ? partition(terrainIndex(i), width, 4, n) : null,
      village: mixed && i < width ? partition(i, width, 12) : null,
    }))
  const local = team ? null : sessions(partition(0, 1, 4, n))
  const worlds = !team && mixed ? open({ start: 0, size: 12 }) : null
  const lanes = team?.lanes ?? []
  const village = lanes.slice(0, width)
  const terrain = lanes.slice(-width)
  const call = (lanes, op, seq) => Promise.all(lanes.map((l) => l.call({ op, seq })))
  return {
    async round(seq) {
      const start = now()
      let worldDone,
        worldReplies = []
      const advance = async () => {
        if (worlds) check(worlds.next({ from: 85 + seq }).tick === 86 + seq, 'world tick')
        else {
          worldReplies = await call(village, 'village', seq)
          check(
            worldReplies.every((r) => r.body === 86 + seq),
            'world tick',
          )
        }
        worldDone = now()
      }
      const advancing = mixed ? advance() : null
      if (mixed && !concurrent) await advancing
      const replies = team ? await call(terrain, 'terrain', seq) : []
      const values = team ? flatten(replies) : local.next(seq)
      const terrainDone = now()
      if (concurrent) await advancing
      const done = now()
      return {
        start,
        done,
        values,
        replies: [...worldReplies, ...replies],
        world: mixed ? us(worldDone - start) : undefined,
        terrain: us(terrainDone - start),
      }
    },
    async inspect() {
      return team ? flatten(await team.all({ op: 'inspect' })) : local.inspect()
    },
    async snapshot() {
      if (!team) return { terrain: local.snapshot(), village: worlds?.read() ?? [] }
      const replies = await team.all({ op: 'snapshot' })
      return {
        terrain: replies.flatMap((r) => r.body.terrain),
        village: replies.flatMap((r) => r.body.village),
      }
    },
    async close() {
      if (team) await team.all({ op: 'close' })
      local?.close()
      worlds?.close()
    },
  }
}
function prepare(test, n, team, key) {
  const use = test === 'E7' || key === 'b' ? team : null
  return test === 'E6' ? split(use, n) : resident(use, n, test === 'E7', test === 'E7' && key === 'b')
}

async function proof(test, n, team, length) {
  const serial = await prepare(test, n, null, 'a')
  const arms = test === 'E7' ? ['a', 'b'] : ['b']
  try {
    for (const key of arms) {
      const candidate = await prepare(test, n, team, key)
      const ref = key === arms[0] ? serial : await prepare(test, n, null, 'a')
      try {
        for (let seq = 1; seq <= length; seq++) {
          const tag = [test, n, key, seq].join('.')
          const expected = await ref.round(seq)
          const actual = await candidate.round(seq)
          equal(expected.values, actual.values, tag)
          sameFields(await ref.inspect(), await candidate.inspect(), tag)
          if (test === 'E7') equal(await ref.snapshot(), await candidate.snapshot(), tag + '.owners')
        }
        equal(await ref.snapshot(), await candidate.snapshot(), test + '.snapshot')
      } finally {
        await candidate.close()
        if (ref !== serial) await ref.close()
      }
    }
  } finally {
    await serial.close()
  }
  return {
    turns: length * arms.length * (test === 'E6' ? 1 : 4),
    villageTicks: test === 'E7' ? length * arms.length * 12 : 0,
  }
}

async function run(test, n, team, key, opts) {
  const warm = opts.smoke ? 2 : 20,
    samples = opts.smoke ? 4 : 100
  const begin = now()
  const owner = await prepare(test, n, team, key)
  const setup = us(now() - begin)
  const elapsed = [],
    spans = [],
    world = [],
    terrain = [],
    prepareUs = [],
    finishUs = [],
    outputs = []
  let first
  try {
    for (let seq = 1; seq <= warm + samples; seq++) {
      const x = await owner.round(seq)
      const dt = us(x.done - x.start)
      if (seq === 1) first = dt
      check(
        x.values.length === (test === 'E6' ? 1 : 4) &&
          x.values.every(([id, turn], i) => i === id && turn === seq),
        'lost or duplicated session',
      )
      outputs.push(x.values)
      if (seq <= warm) continue
      elapsed.push(dt)
      if (test === 'E7') {
        world.push(x.world)
        terrain.push(x.terrain)
      }
      if (test === 'E6' && key === 'b') {
        prepareUs.push(x.prepare)
        finishUs.push(x.finish)
      }
      const origin = performance.timeOrigin + x.start
      spans.push(x.replies.map((r) => [r.slot, us(r.begin - origin), us(r.end - origin)]))
    }
    const final = await owner.snapshot()
    check(
      final.terrain.length === (test === 'E6' ? 1 : 4) &&
        final.village.length === (test === 'E7' ? 12 : 0),
      'snapshot count',
    )
    return {
      final,
      raw: {
        setup,
        first,
        elapsed,
        spans,
        world,
        terrain,
        prepareUs,
        finishUs,
        outputs,
        stats: stats(elapsed),
      },
    }
  } finally {
    await owner.close()
  }
}

async function measure(opts, record, test, n, count) {
  const start = now()
  const team = pool(count)
  let result
  try {
    const threads = (await team.all({ op: 'ready' })).map((r) => r.thread)
    check(new Set(threads).size === count, 'worker identity')
    const cold = us(now() - start)
    const checked = await proof(test, n, team, opts.smoke ? 2 : 12)
    const rows = []
    for (let i = 0; i < opts.pairs; i++) {
      const runs = {}
      const order = pairOrder(i)
      for (const key of order) runs[key] = await run(test, n, team, key, opts)
      equal(runs.a.raw.outputs, runs.b.raw.outputs, test + '.values.' + i)
      equal(runs.a.final, runs.b.final, test + '.final.' + i)
      rows.push({ order: order.join(''), a: runs.a.raw, b: runs.b.raw })
    }
    const pendingJobs = team.lanes.filter((lane) => lane.busy).length
    check(!pendingJobs, 'unfinished requests')
    result = { test, n, count, threads, cold, checked, pendingJobs, ...compare(rows, test === 'E5') }
  } finally {
    const stop = now()
    await team.close()
    if (result) result.close = us(now() - stop)
  }
  await record(result)
}

export async function study(opts, record) {
  const team = pool(2)
  let cases
  try {
    cases = await audit(team.lanes)
    cases.pendingJobs = team.lanes.filter((lane) => lane.busy).length
    check(!cases.pendingJobs, 'unfinished audit')
  } finally {
    await team.close()
  }
  await record({ test: 'E8', cases })
  for (const n of opts.smoke ? [8] : [8, 32])
    for (const count of [1, 2, 4]) await measure(opts, record, 'E5', n, count)
  for (const n of opts.smoke ? [16] : [4, 16, 32, 64])
    for (const count of [1, 2]) await measure(opts, record, 'E6', n, count)
  for (const n of opts.smoke ? [16] : [16, 32]) await measure(opts, record, 'E7', n, 4)
}
if (WEB) globalThis.study = study
