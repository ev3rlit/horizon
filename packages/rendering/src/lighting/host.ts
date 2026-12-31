import type { HostContext, HostModule, InputValue, ViewReport } from '../host/types'
import { unionLength } from '../device/shared/timing'
import { probeValues } from '../host/context'
import { probeMatrices } from '../features/lighting/probe-host'
import { admission, foregroundCost, submitCost } from './cache-budget'
import { subtract } from '../scene/math'
import { cache, costWindow, type Ticket } from './cache'
import { cellCenter, demand } from './cache-demand'

type Entry = { row: number; step: number; position: readonly [number, number, number] }
const limit = 16
const rowOf = (t: Ticket) => 2 * t.slot + t.writeBank
const zero = [0, 0, 0] as const
type Work = { ticket: Ticket; part: number }
type Table = Record<string, InputValue>
const table = (rows: Entry[], get: (item: Entry) => readonly number[]) =>
  rows.flatMap(get).concat(Array((limit - rows.length) * 4).fill(0))
function inputs(rows: Entry[], job: Work | undefined, spacing: number) {
  const row = job ? rowOf(job.ticket) : 0
  const center = job ? cellCenter(job.ticket.cell, spacing) : zero
  const distance = 64 * spacing * (job ? 2 ** Number(job.ticket.cell.split(':')[0]) : 1)
  const part = job?.part ?? -1
  const data: Table = {
    'lighting.staticLocal': 1,
    'lighting.empty': 0,
    'lighting.count': rows.length,
    'lighting.centers': table(rows, (r) => [...r.position, r.step]),
    'lighting.rows': table(rows, (r) => [r.row, 0, 0, 0]),
    'lighting.radius': distance,
    'lighting.index': row,
    'lighting.row': [0, row, 105, 1],
    'lighting.project': Number(part === 6),
    'probes.active': Number(part >= 0 && part < 6),
    'probes.center': center,
    'probes.centers': table(rows, (r) => [...r.position, 1]),
    'probes.least': table(rows, (r) => [...r.position.map((x) => x - r.step / 2), r.step]),
    'probes.most': table(rows, (r) => [...r.position.map((x) => x + r.step / 2), r.row]),
  }
  for (let i = 0; i < 6; i++) {
    data['probes.face' + i] = Number(part === i)
    data['probes.matrix' + i] = probeMatrices[i]
  }
  for (let i = 0; i < 3; i++) {
    const size = 32 >> i,
      corner = [2 * (32 - size), row * 32]
    data['probes.corner' + i] = corner
    data['probes.map' + i] = [...corner, size, size]
    data['lighting.filter' + i] = Number(part === 7 + i)
  }
  return data
}
const empty = inputs([], undefined, 2)
function settings(c: HostContext) {
  const features = c.plan.document.features
  const num = (id: string, key: string) =>
    Number(features.find((f) => f.id === 'lighting.' + id)!.parameters[key].value)
  return {
    spacing: num('volume', 'spacingM'),
    levels: num('volume', 'levels'),
    targetMs: num('refresh', 'targetMs'),
    maxAgeMs: num('refresh', 'maxAgeMs'),
    filter: features.some((f) => f.id === 'lighting.reflection'),
  }
}

function worldState(c: HostContext) {
  const config = settings(c)
  const pool = cache<Entry>({ capacity: limit, ...config, slotBytes: 2 * (105 + 64 * 32) * 8 })
  const main = foregroundCost()
  const state = {
    pool,
    main,
    estimator: submitCost(),
    budget: undefined as ReturnType<typeof admission> | undefined,
    maintenance: costWindow(),
    lastMain: null as number | null,
    lastRefresh: null as number | null,
    work: undefined as Work | undefined,
    pending: 0,
    stamp: '',
    storage: new Map<string, number>(),
    measured: -1,
  }
  return state
}
type State = ReturnType<typeof worldState>
type Reader = { id: string; context?: HostContext; values?: Table; state?: State; keys: string[] }
const scope = new WeakMap<object, { key: string; live: boolean }>()
export function identify(world: object, key: string, live = false) {
  scope.set(world, { key, live })
}

/** Session-scoped host. State lives on the renderer's world and view, never on a document. */
export function host() {
  let serial = 0,
    latest: Reader | undefined
  const readers = new Set<Reader>()
  let completion = Promise.resolve()
  function prepare(c: HostContext) {
    const state = c.state('world', () => worldState(c))
    const { pool } = state
    const reader = c.state<Reader>('view', () => ({ id: String(++serial), keys: [] }))
    if (reader.context?.frame === c.frame && reader.context.plan === c.plan && reader.values)
      return reader.values
    if (reader.state !== state) {
      reader.state?.pool.release(reader.id)
      reader.state = state
      readers.add(reader)
    }
    latest = reader
    const now = performance.now()
    const cfg = settings(c)
    // A retained ticket cannot outlive its physical backing. Generation zero
    // denotes an allocation about to happen on the first submitted frame.
    let replaced = false
    for (const id of [
      'lighting.atlas',
      'lighting.faces',
      'probes.cube',
      'probes.maps',
      'lighting.hitAtlas',
    ]) {
      const generation = c.generation(id)
      const previous = state.storage.get(id)
      if (previous !== undefined && previous !== 0 && generation !== previous) replaced = true
      if (generation === null) state.storage.delete(id)
      else state.storage.set(id, generation)
    }
    if (replaced) {
      state.work = undefined
      pool.lose(now)
    }
    const binding = scope.get(c.world)
    const version = binding?.key ?? String(c.world.revision)
    const stamp = JSON.stringify([
      version,
      cfg,
      c.plan.document.features.some((f) => f.id === 'lighting.layers'),
    ])
    if (stamp !== state.stamp) {
      state.work = undefined
      pool.invalidate(undefined, now, stamp)
      state.stamp = stamp
    }
    const position = c.camera.position
    const keys = demand(
      c.camera,
      c.world,
      cfg.spacing,
      cfg.levels,
      limit,
      c.renderSize[0] / c.renderSize[1],
    )
    reader.keys = keys
    pool.demand(reader.id, keys, now)
    pool.commit(now)
    const cells = keys
      .flatMap((key) => {
        const value = pool.lookup(key)
        return value ? [{ ...value, position: subtract(value.position, position) }] : []
      })
      .sort((a, b) => a.step - b.step)
    const cost = state.main.sample()
    const budget = admission({
      ...cost,
      pending: state.pending,
      targetMs: cfg.targetMs,
      jobMs: state.estimator.estimate(state.work?.part ?? 0),
    })
    state.budget = budget
    const { allowed } = budget
    if (allowed && !state.work) {
      const cell = pool.next(now)
      const ticket = cell && pool.request(cell)
      if (ticket) state.work = { ticket, part: 0 }
    }
    const job = allowed && state.work && state.work.part >= 0 ? state.work : undefined
    const values = inputs(cells, job, cfg.spacing)
    values['lighting.staticLocal'] = binding?.live ? 0 : 1
    const center = subtract(values['probes.center'] as Entry['position'], position)
    values['probes.center'] = center
    values['probes.planes'] = [0, 1, 2].flatMap((k) =>
      [1, -1].flatMap((sign) => [
        ...[0, 1, 2].map((i) => (i === k ? sign : 0)),
        Number(values['lighting.radius']) - sign * center[k],
      ]),
    )
    reader.context = c
    reader.values = values
    c.measure('lighting.cells', cells.length)
    c.measure('lighting.admitted', job ? 1 : 0)
    c.measure('lighting.timerSamples', state.main.count())
    c.measure('lighting.singleStep', cost.timer ? 0 : 1)
    c.afterSubmit(() => {
      if (job) state.main.submitted()
      state.pending++
      const start = performance.now()
      const pins = keys.flatMap((k) => {
        const entry = pool.inspect(k)
        const release = entry && pool.pin(entry.ticket)
        return release ? [release] : []
      })
      const sent = job?.ticket
      const part = job?.part
      const final = part === (cfg.filter ? 9 : 6)
      if (job && sent && part !== undefined && job === state.work) {
        if (part < 6 && !pool.face(sent, part)) state.work = undefined
        else job.part = final ? -1 : part + 1
      }
      const release = sent && pool.pin(sent)
      completion = c.device
        .idle()
        .then(
          () => {
            state.main.complete(performance.now() - start)
            if (sent && final && job === state.work) {
              pool.complete(sent, {
                position: cellCenter(sent.cell, cfg.spacing),
                row: rowOf(sent),
                step: cfg.spacing * 2 ** Number(sent.cell.split(':')[0]),
              })
              state.work = undefined
            }
          },
          () => {
            pool.lose()
            state.work = undefined
          },
        )
        .finally(() => {
          state.pending--
          release?.()
          for (const done of pins) done()
        })
    })
    return values
  }
  function releaseReader(reader: Reader) {
    reader.state?.pool.release(reader.id)
    readers.delete(reader)
    reader.context = undefined
    reader.values = undefined
    reader.state = undefined
    if (latest === reader) latest = undefined
  }
  const module: HostModule = {
    id: 'lighting.host',
    releaseView: (value) => releaseReader(value as Reader),
    input(id, ctx) {
      if (!Object.hasOwn(empty, id) && id !== 'probes.planes') return
      if (!ctx.plan.document.features.some((f) => f.id === 'lighting.volume')) return
      if (probeValues in ctx) return id === 'probes.planes' ? Array(24).fill(0) : empty[id]
      return prepare(ctx)[id]
    },
  }
  return {
    module,
    done: () => completion,
    observe(report: ViewReport) {
      const state = latest?.state
      const sample = report.timing?.submission ?? report.timing?.frame
      if (
        state &&
        report.timing &&
        sample !== undefined &&
        sample !== state.measured &&
        report.timing.gpu !== null &&
        Number.isFinite(report.timing.gpu) &&
        report.timing.gpu >= 0
      ) {
        state.measured = sample
        const background = (label: string) =>
          /^(probes\.|lighting\.(filter|partial|reduce|publish|hitPartial|hitReduce|hitPublish))/.test(
            label,
          )
        const measured = report.timing.passes.filter((p) => p.milliseconds !== null)
        const jobs = measured.filter((p) => background(p.label))
        state.estimator.advance()
        const foreground = measured.filter((p) => !background(p.label))
        state.lastMain = foreground.length ? unionLength(foreground) : null
        state.lastRefresh = jobs.length ? unionLength(jobs) : null
        if (state.lastRefresh !== null) {
          state.maintenance.observe(state.lastRefresh)
          const face = jobs.find((p) => p.label.startsWith('probes.face'))
          const filter = jobs.find((p) => p.label.startsWith('lighting.filter'))
          state.estimator.observe(
            face ? Number(face.label.slice(-1)) : filter ? 7 + Number(filter.label.slice(-1)) : 6,
            state.lastRefresh,
          )
        }
        state.main.observe(state.lastMain, report.timing.gpu)
      }
    },
    inspect() {
      const state = latest?.state
      return state
        ? {
            ...state.pool.stats(performance.now()),
            budget: state.budget,
            step: state.work?.part,
            mainGpuMs: state.lastMain,
            refreshGpuMs: state.lastRefresh,
            refreshP95: state.maintenance.p95(),
            mainP95: state.main.p95(),
            delayMs: state.main.delay(),
            cells: latest!.keys.flatMap((cell) => {
              const v = state.pool.inspect(cell)
              return v ? [{ cell, ticket: v.ticket, value: v.value, observedAtMs: v.observedAtMs }] : []
            }),
          }
        : undefined
    },
    dispose() {
      for (const reader of readers) releaseReader(reader)
      readers.clear()
      latest = undefined
    },
  }
}
