import { makeCase, drive, handles, describe, take, check } from '../04/cases.mjs'
import { instrument, now } from '../bun/observer.mjs'
import { availableParallelism } from 'node:os'
import { createHash } from 'node:crypto'
const digest = (value) => createHash('sha256').update(value).digest('hex')

function validateRow(row, owner, seq, paths) {
  const { id, generation } = row.scope
  check(id === owner && generation === 1, 'owner')
  let n = 0
  for (const notice of row.report.notices) {
    check(notice.receipt.status === 'committed', 'receipt')
    for (const { ticket } of notice.turn) {
      check(
        ticket.run === seq &&
          ticket.at === seq * 1_000_000 &&
          ticket.attempt === 1 &&
          ticket.scope.id === owner &&
          ticket.scope.generation === 1 &&
          ticket.path.length === 2 &&
          ticket.path[0] === paths[0] &&
          ticket.path[1] === paths[++n],
        'ticket',
      )
    }
  }
  check(n === 3, 'turn count')
}
export async function run(trial) {
  const { settings: s, width, policy, warm, ticks, prelude, id } = trial
  const world = id === 'E2',
    terrain = id === 'E3'
  const role = world ? 'world' : 'batch'
  const size = world ? s.villages : s.owners
  const count = ticks + warm
  const hostInfo = {
    logical: availableParallelism(),
    runtimeVersion: process.versions.bun ?? process.versions.node,
  }
  const times = {}
  const allocations = {}
  const samples = []
  const mark = () => Math.round(now() * 1e6)
  const duration = new Float64Array(count)
  const offset = new Float64Array(count)
  const publicNumbers = new Uint32Array(count)
  const paths = terrain ? ['terrain', 'hills', 'rock', 'combine'] : ['series', 'left', 'right', 'total']
  const output = world ? { log: Array(count) } : { values: new Float64Array(count * size * 3) }
  const started = mark()
  const app = makeCase({ ...trial, logical: hostInfo.logical })
  const compiled = mark()
  const observer = instrument(null, app.inspect)
  const sample = (phase, seq = 0) => {
    const balance = observer.snapshot()
    samples.push({ phase, seq, ns: mark(), rss: process.memoryUsage().rss, ...balance })
    return balance
  }
  const clean = (m, expected) => {
    check(m.live === expected && m.idle === expected, 'idle workers')
    for (const key of ['used', 'bytes', 'pending', 'retiring']) check(m[key] === 0, key)
  }
  const actual = policy === 'S' ? 0 : width
  let live, prime, targets, checksum
  times.start = started
  times.compiled = compiled
  const cmd = app.sources[0]?.commands
  const owners = app.sources[0]?.input.sessions.map((row) => row.scope.id)
  try {
    times.attach = mark()
    app.attach()
    times.attached = mark()
    clean(sample('initial'), 0)
    // An empty, fixed installation parks threads without taking an adaptive sample.
    // Serial uses the same plan and lifecycle but never allocates a thread.
    times.cold = mark()
    prime = await app.open(role, 0, undefined, actual || undefined)
    times.coldReady = mark()
    allocations.prime = prime.decision()
    check(allocations.prime.actual === actual && allocations.prime.launched === actual, 'cold width')
    sample('prime')
    times.park = mark()
    await prime.close()
    times.parked = mark()
    allocations.parked = prime.decision()
    clean(sample('parked'), actual)
    times.open = mark()
    live = await app.open(role, 0)
    times.ready = mark()
    allocations.open = live.decision()
    check(
      allocations.open.launched === 0 &&
        allocations.open.reused === actual &&
        allocations.open.actual === actual,
      'prewarm',
    )
    sample('ready')
    if (world) {
      const origin = [live.execution().owners[0].world]
      times.prelude = mark()
      for (let i = 0; i < prelude; i++)
        check(take(await drive(live, origin)).commit === i + 2, 'prelude')
      times.fork = mark()
      take(await live.dispatch(app.split))
      times.forked = mark()
      targets = handles(live, app.names)
      allocations.fork = describe('world', live)
    }
    const empty = {}
    const begin = mark()
    times.origin = begin
    for (let i = 0; i < count; i++) {
      const seq = i + 1
      const start = mark()
      const result = world
        ? await drive(live, targets, i === 0 ? app.seeds : empty)
        : await live.advance(cmd[i])
      const end = mark()
      duration[i] = end - start
      offset[i] = start - begin
      const value = take(result)
      check(value.rows.length === size, 'row count')
      if (world) {
        check(value.commit === prelude + 2 + seq, 'commit')
        publicNumbers[i] = value.commit
        for (let j = 0; j < size; j++) {
          const row = value.rows[j]
          check(
            row.world.id === app.names[j] &&
              row.world.generation === j + 2 &&
              row.status === 'running' &&
              row.steps === prelude + seq,
            'world',
          )
        }
        output.log[i] = value.records
      } else {
        check(value.publication === seq, 'publication')
        publicNumbers[i] = seq
        for (let j = 0; j < size; j++) {
          const row = value.rows[j]
          validateRow(row, owners[j], seq, paths)
          const triple = terrain ? row.outputs[0] : row.outputs
          check(triple.length === 3 && (!terrain || row.outputs.length === 1), 'summary')
          for (let k = 0; k < 3; k++) {
            const x = triple[k]
            check(Number.isFinite(x), 'finite')
            output.values[(i * size + j) * 3 + k] = x
          }
        }
      }
      if (seq === warm || (seq > warm && (seq - warm) % 1000 === 0) || seq === count) {
        const balance = sample(seq === warm ? 'warm' : 'run', seq)
        check(balance.used === actual && balance.live === actual && balance.idle === 0, 'steady balance')
      }
    }
    times.last = begin + offset[count - 1] + duration[count - 1]
    allocations.final = live.decision()
    check(
      allocations.final.activeSlots === actual && allocations.final.reused === actual,
      'active width',
    )
    times.save = mark()
    if (world) {
      output.frames = take(await drive(live, targets, empty, true)).shown
      const snapshot = await live.checkpoint()
      checksum = { bytes: snapshot.data.byteLength, sha: digest(snapshot.data) }
    } else {
      output.snapshot = take(await live.checkpoint())
      for (const item of output.snapshot.sessions) check(item.lastSeq === count, 'saved progress')
    }
    times.saved = mark()
    times.close = mark()
    await live.close()
    times.closed = mark()
    allocations.closed = live.decision()
    clean(sample('closed'), actual)
  } finally {
    try {
      await live?.close()
      await prime?.close()
    } finally {
      times.shutdown = mark()
      await app.close()
      times.ended = mark()
    }
  }
  clean(sample('end'), 0)
  const life = observer.finish()
  check(life.created === actual && life.ended === actual, 'worker counts')
  if (!world) output.values = Array.from(output.values)
  return {
    hostInfo,
    times,
    allocations,
    samples,
    life,
    duration: Array.from(duration),
    offset: Array.from(offset),
    publicNumbers: Array.from(publicNumbers),
    checksum,
    output,
  }
}
