// A closed graph for this study. No host function is sent across a worker boundary.
import { frequency } from 'everlight-engine/composition'
import { compileExecution } from 'everlight-engine/execution'
import { issue, ok } from 'everlight-engine/result'
import { fields } from '../../../../../packages/rendering/src/features/field/fields.ts'
import { gridOf } from '../../../../../packages/rendering/src/features/field/raster.ts'
import { rasterizeField } from '../../../../../packages/rendering/src/features/field/evaluate.ts'
import { check } from '../common.mjs'

export function take(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}

export function plan({ dependency = false, view = false } = {}) {
  const work = {}
  const unit = (id, inputs, clock = 'author') => {
    work[id] = {
      inputs: Object.fromEntries(inputs.map((k) => [k, 'field'])),
      outputs: inputs.length === 2 || clock === 'view' ? {} : { value: 'field' },
      writes: [id],
      effects: id === 'combine' ? ['publish'] : [],
      executor: 'cpu',
    }
    return {
      kind: 'unit',
      id,
      work: id,
      clock,
      when: frequency(1),
      reads: Object.fromEntries(
        inputs.map((child) => [child, { mode: 'same', from: { child, port: 'value' } }]),
      ),
    }
  }
  const children = [
    unit('hills', []),
    unit('rock', dependency ? ['hills'] : []),
    unit('combine', ['hills', 'rock']),
  ]
  if (view) children.push(unit('screen', [], 'view'))
  const root = { kind: 'group', id: 'terrain', pause: 'inherit', inputs: {}, outputs: {}, children }
  return take(
    compileExecution(
      { version: 1, root, sources: {}, maps: {} },
      { work, contracts: { field: 'value' } },
    ),
  )
}

const base = plan()
const committed = { status: 'committed', warnings: [] }
export const request = (scope, seq, clock = 'author') => ({
  scope,
  clock,
  seq,
  through: seq * 1_000_000,
  inputs: [],
  cuts: {},
})
export const stamp = ({ scope, clock, path, at, run }) => ({
  scope,
  clock,
  at,
  revision: run,
  source: [...path, 'value'],
})
export const ready = (ticket) => ({ status: 'ready', outputs: [stamp(ticket)] })

export function raster({ id, seq, n }, name, offset = 0) {
  const first = name === 'hills'
  check(first || name === 'rock', 'unknown field')
  const size = first ? 960 : 360
  const seed = 10000 * id + 2 * seq + (first ? 0 : 1) + offset
  const span = 8 * (n - 1)
  const grid = gridOf({ size: [span, span], spacing: 8 })
  return rasterizeField(fields.fbm({ size, octaves: 5, seed }), grid).data
}
function combine(hills, rock) {
  let sum = 0,
    low = Infinity,
    high = -Infinity
  for (let i = 0; i < hills.length; i++) {
    const h = 60 * hills[i] + 22 * rock[i]
    sum += h
    low = Math.min(low, h)
    high = Math.max(high, h)
  }
  return [sum, low, high]
}

// The independent graph suspends once. The dependency counterexample suspends again for rock.
export function session(id, n, remote = false, graph = base) {
  const scope = { id: 'terrain' + id, generation: 1 }
  let staged,
    outstanding,
    published,
    effects = 0,
    drops = 0
  function suspend(ticket) {
    check(!outstanding, 'overlapping tickets')
    outstanding = ticket
    return { status: 'pending' }
  }
  const live = take(
    graph.open({
      scope,
      sources: {},
      initial: {},
      authorize: (_, w) => ok({ [w.writes[0]]: w.writes[0] }),
      prepare(job) {
        const { work, reads, ticket, seq } = job
        if (work === 'hills') {
          staged = { seq }
          if (remote) return suspend(ticket)
          staged.hills = raster({ id, seq, n }, work)
        } else if (work === 'rock') {
          if (reads.hills) {
            check(reads.hills.at === ticket.at && staged.hills, 'read before first field')
            staged.offset = staged.hills[0] > 0 ? 101 : 103
            if (remote) return suspend(ticket)
          }
          if (staged.failure) return { status: 'failed', error: issue('study.rock'), retry: true }
          if (!remote) staged.rock = raster({ id, seq, n }, work, staged.offset)
          check(staged.rock?.length === n * n, 'missing second field')
        } else {
          check(
            work === 'combine' &&
              reads.hills.at === ticket.at &&
              reads.rock.at === ticket.at &&
              reads.hills.revision === seq &&
              reads.rock.revision === seq,
            'wrong input revision',
          )
          staged.value = combine(staged.hills, staged.rock)
          return { status: 'ready', outputs: [] }
        }
        return ready(ticket)
      },
      commit(turn) {
        const order = turn.map((x) => x.work).join(',')
        check(order === 'hills,rock,combine' || order === 'hills', 'commit order')
        if (staged.value) effects++
        published = staged.value ? { ...staged, turn } : { seq: staged.seq, hills: staged.hills, turn }
        staged = undefined
        return committed
      },
      discard() {
        outstanding = undefined
        staged = undefined
        drops++
      },
    }),
  )
  const start = (seq) => take(live.advance(request(scope, seq)))
  function finish(ticket, fields, stop = false) {
    check(
      staged && outstanding === ticket && ticket.at === staged.seq * 1_000_000,
      'unexpected completion',
    )
    outstanding = undefined
    Object.assign(staged, fields)
    return take(live.complete({ ticket, result: { ...ready(ticket), ...(stop && { stop: true }) } }))
  }
  function value(report, seq) {
    check(
      report.notices.length === 1 &&
        report.notices[0].receipt.status === 'committed' &&
        !report.pending.length &&
        !report.waiting.length &&
        !report.stopped &&
        published?.seq === seq &&
        effects === seq &&
        published.value.every(Number.isFinite),
      'turn ' + seq,
    )
    return [id, seq, ...published.value]
  }
  return {
    live,
    start,
    finish,
    value,
    offset: () => staged.offset,
    inspect: () => ({ published, effects, drops }),
    snapshot: () => take(live.snapshot()),
    close: () => live.dispose(),
  }
}

export function sessions({ start, size, n }) {
  const group = Array.from({ length: size }, (_, i) => session(start + i, n))
  return {
    next: (seq) => group.map((s) => s.value(s.start(seq), seq)),
    inspect: () => group.map((s) => s.inspect()),
    snapshot: () => group.map((s) => s.snapshot()),
    close: () => group.forEach((s) => s.close()),
  }
}
