import { check, now, us, stats } from './common.mjs'
import { overlaps } from './pool.mjs'
let nextToken = 0
export async function install(team, mode, n, ops, echo = false) {
  const width = team.lanes.length,
    token = ++nextToken
  const shared = mode === 'shared'
  const transfer = mode === 'transfer'
  const size = echo || ops ? n : 2 * n
  const specs = team.lanes.map((_, i) => {
    const start = Math.floor((i * size) / width),
      len = Math.floor(((i + 1) * size) / width) - start
    const total = !echo && ops ? 2 * len : len
    const spec = { mode, n, ops, token, start, len, total, install: true }
    if (shared)
      Object.assign(spec, {
        input: new Float64Array(new SharedArrayBuffer(len * 8)),
        output: new Float64Array(new SharedArrayBuffer(total * 8)),
        flag: new Int32Array(new SharedArrayBuffer(8)),
      })
    return spec
  })
  const requestStart = now()
  await team.all((i) => specs[i])
  const prep = us(now() - requestStart)
  const scratch = specs.map((s) => s.input ?? new Float64Array(s.len))
  let tick = 0
  const trace = { overlap: 0, work: [], intervals: [], threads: [], send: [], join: [], reverse: 0 }
  async function run(input, out, record) {
    const seq = ++tick
    const t = now()
    const jobs = team.lanes.map((lane, i) => {
      const s = specs[i],
        src = scratch[i]
      src.set(input.subarray(s.start, s.start + s.len))
      if (shared) Atomics.store(s.flag, 0, seq)
      const task = lane.call(
        { tick: seq, echo, token, src: shared ? undefined : src },
        transfer ? [src.buffer] : [],
      )
      if (transfer) check(!src.byteLength, 'buffer still attached')
      return task
    })
    const sent = now()
    const replies = await Promise.all(jobs)
    const received = now()
    if (record && seq % 2 === 0 && width > 1) {
      replies.reverse()
      trace.reverse++
    }
    for (const { body: r, slot } of replies) {
      const local = slot - (team.offset ?? 0)
      const s = specs[local]
      check(
        r.slot === slot && r.start === s.start && r.len === s.len && r.tick === seq && r.token === token,
        'invalid reply',
      )
      if (shared) check(Atomics.load(s.flag, 1) === seq, 'unpublished')
      const data = shared ? s.output : r.dest
      check(data.length === s.total, 'output size')
      out.set(data.subarray(0, s.len), s.start)
      if (s.total > s.len) out.set(data.subarray(s.len), n + s.start)
      if (transfer) scratch[local] = r.src
    }
    if (record) {
      const done = now()
      trace.overlap += Number(overlaps(replies))
      trace.work.push(replies.map((r) => r.work))
      trace.send.push(us(sent - t))
      trace.join.push(us(done - received))
      if (trace.intervals.length < 3 || (trace.overlap === 1 && overlaps(replies))) {
        trace.intervals.push(replies.map((r) => [r.begin, r.end]))
        trace.threads = replies.map((r) => r.thread)
      }
    }
  }
  return { run, prep, trace }
}
export async function communication(team, mode, bytes, opts) {
  const count = team.lanes.length,
    n = bytes / 8,
    rows = []
  const input = Float64Array.from({ length: n }, (_, i) => i + 1)
  const dst = new Float64Array(n)
  for (let i = 0; i < opts.pairs; i++) {
    const job = await install(team, mode, n, 0, true)
    const times = []
    const warm = opts.smoke ? 2 : 50
    const samples = opts.smoke ? 5 : 500
    let first
    for (let j = 0; j < samples + warm; j++) {
      const t = now()
      await job.run(input, dst, false)
      const dt = us(now() - t)
      if (j === 0) first = dt
      if (j >= warm) times.push(dt)
    }
    for (let k = 0; k < n; k++) check(dst[k] === k + 1, 'roundtrip')
    rows.push({ first, prep: job.prep, stats: stats(times), times })
  }
  return { test: 'E1', variant: mode, n: bytes, count, rows }
}
