import type { HostContext, HostModule, InputValue, ViewReport } from '../host/types'
import { unionLength } from '../device/shared/timing'
import { probeValues } from '../host/context'
import { probeMatrices } from '../features/lighting/probe-host'
import { admission, foregroundCost, submitCost } from './cache-budget'
import { backgroundPass, isolatedForeground } from './foreground-samples'
import { subtract } from '../scene/math'
import { cache, costWindow, type Ticket } from './cache'
import type { Device } from '../device/types'
import type { RenderWorld } from '../scene/types'
import type { RenderView } from '../host/types'
import { receiverDevice } from './receiver-page'
import { receiverView } from './receiver-read'
import type { ReceiverCell, ReceiverOptions } from './receivers'
import { unchangedLighting, type CaptureSource } from './cache-edits'
import { cellCenter, demand } from './cache-demand'

type Entry = {
  sample?: ReceiverCell
  row: number
  step: number
  position: readonly [number, number, number]
}
const limit = 16
const rowOf = (t: Ticket) => 2 * t.slot + t.writeBank
const zero = [0, 0, 0] as const
type Work = {
  ticket: Ticket
  part: number
  sample?: ReceiverCell
  valid?: () => boolean
  submitted: number
  completed: number
}
type Table = Record<string, InputValue>
const table = (rows: Entry[], get: (item: Entry) => readonly number[]) =>
  rows.flatMap(get).concat(Array((limit - rows.length) * 4).fill(0))
function inputs(
  rows: Entry[],
  job: Work | undefined,
  spacing: number,
  position: Entry['position'] = zero,
  slots?: readonly number[],
) {
  const row = job ? rowOf(job.ticket) : 0
  const center = job?.sample?.position ?? (job ? cellCenter(job.ticket.cell, spacing) : zero)
  const distance =
    64 * (job?.sample?.step ?? spacing * (job ? 2 ** Number(job.ticket.cell.split(':')[0]) : 1))
  const part = job?.part ?? -1
  const data: Table = {
    'lighting.collect': 0,
    'lighting.phase': 0,
    'lighting.cursor': new Float32Array(256),
    'lighting.captureLights': 0,
    'lighting.staticLocal': 1,
    'lighting.empty': 0,
    'lighting.count': rows.length,
    'lighting.centers': table(rows, (r) => [...r.position, r.step]),
    'lighting.rows': table(rows, (r) => [
      r.row,
      r.sample ? (slots?.[r.sample.instance] ?? -1) + 1 : 0,
      r.sample?.mask ?? 0,
      r.sample ? rows.findIndex((s) => s.sample?.patch === r.sample?.patch) + 1 : 0,
    ]),
    'lighting.normals': table(rows, (r) => [...(r.sample?.normal ?? zero), r.sample?.offset ?? 0]),
    'lighting.tangents': table(rows, (r) => [...(r.sample?.u ?? zero), 0]),
    'lighting.charts': table(rows, (r) => [
      ...subtract(r.sample?.origin ?? position, position),
      spacing,
    ]),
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
  const parameter = (role: string, id: string) =>
    features.find((f) => f.id === 'lighting.' + role)?.parameters[id]?.value
  return {
    virtual: features.some((f) => f.id === 'lighting.receivers'),
    history: features.some((f) => f.id === 'lighting.history'),
    maxErrorM: Number(parameter('receivers', 'maxErrorM') ?? 0.005),
    priority: (parameter('refresh', 'priority') ?? 'ordered') as ReceiverOptions['priority'],
    placement: (parameter('volume', 'placement') ?? 'grid') as ReceiverOptions['placement'],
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
    budget: undefined as (ReturnType<typeof admission> & { basis?: 'foreground-only' }) | undefined,
    maintenance: costWindow(),
    lastMain: null as number | null,
    lastRefresh: null as number | null,
    work: undefined as Work | undefined,
    pending: 0,
    stamp: '',
    layout: '',
    source: undefined as CaptureSource | undefined,
    storage: new Map<string, number>(),
    measured: -1,
    completed: 0,
    candidates: new Map<string, ReceiverCell>(),
    finished: undefined as Work | undefined,
  }
  return state
}
type State = ReturnType<typeof worldState>
type Reader = {
  receivers?: ReturnType<typeof receiverView>
  isolation?: { stamp: string; samples: ReturnType<typeof isolatedForeground> }
  layout?: string
  id: string
  context?: HostContext
  values?: Table
  state?: State
  keys: string[]
}
const scope = new WeakMap<
  object,
  { key: string; live: boolean; stableCount?: number; source?: CaptureSource }
>()
export function identify(
  world: object,
  key: string,
  live = false,
  stableCount?: number,
  source?: CaptureSource,
) {
  scope.set(world, { key, live, stableCount, source })
}

/** Session-scoped host. State lives on the renderer's world and view, never on a document. */
export function host() {
  let serial = 0,
    latest: Reader | undefined
  const readers = new Set<Reader>()
  const devices = new Map<Device, ReturnType<typeof receiverDevice>>()
  const boundaries = new WeakMap<Device, number>()
  function deviceFor(target: Device) {
    let current = devices.get(target)
    if (!current) {
      current = receiverDevice(target)
      devices.set(target, current)
      void target.lost.then(() => devices.delete(target))
    }
    return current
  }
  let completion = Promise.resolve()
  function prepare(c: HostContext) {
    const state = c.state('world', () => worldState(c))
    const { pool } = state
    const reader = c.state<Reader>('view', () => ({ id: String(++serial), keys: [] }))
    if (
      reader.state === state &&
      reader.context?.frame === c.frame &&
      reader.context.plan === c.plan &&
      reader.values
    )
      return reader.values
    if (reader.state !== state) {
      if (reader.state) releaseReader(reader)
      reader.isolation = undefined
      reader.keys = []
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
    const layout = JSON.stringify([
      cfg.virtual ? [cfg.spacing, cfg.levels, cfg.filter, cfg.placement, cfg.maxErrorM] : cfg,
      c.plan.document.features.some((f) => f.id === 'lighting.layers'),
    ])
    const stamp = JSON.stringify([version, layout])
    if (stamp !== state.stamp || replaced) {
      state.finished = undefined
      state.work = undefined
      state.candidates.clear()
      const before = state.source,
        after = binding?.source
      pool.invalidate(
        undefined,
        now,
        stamp,
        !replaced && cfg.virtual && before && after && state.layout === layout
          ? (entry) => unchangedLighting(before, after, entry)
          : undefined,
      )
      state.source = after
      state.layout = layout
      state.stamp = stamp
    }
    const position = c.camera.position
    const device = cfg.virtual ? deviceFor(c.device) : undefined
    if (reader.layout !== layout) {
      reader.receivers?.close()
      reader.receivers = undefined
      reader.keys = []
      reader.layout = layout
    }
    const pinned = reader.keys.filter(
      (k) => !!pool.lookup(k) || k === state.work?.ticket.cell || k === state.finished?.ticket.cell,
    )
    const remaining = (key: string) => {
      const first = state.work?.ticket.cell === key ? state.work.part : 0
      let total = 0
      for (let i = Math.max(0, first); i <= (cfg.filter ? 9 : 6); i++)
        total += state.estimator.estimate(i)
      return total
    }
    const observed = device
      ? (reader.receivers ??= receiverView()).read(
          c,
          device,
          { ...cfg, limit, cost: remaining },
          cfg.history,
          pinned,
          [state.work, state.finished].flatMap((job) => (job ? [job.ticket.cell] : [])),
        )
      : undefined
    const keys = observed
      ? observed.cells.map((row) => row.key)
      : demand(c.camera, c.world, cfg.spacing, cfg.levels, limit, c.renderSize[0] / c.renderSize[1])
    reader.keys = keys
    pool.demand(reader.id, keys, now)
    if (observed) {
      for (const row of observed.cells) state.candidates.set(row.key, row)
      const used = new Set([...readers].flatMap((r) => (r.state === state ? r.keys : [])))
      for (const key of state.candidates.keys()) if (!used.has(key)) state.candidates.delete(key)
      if (state.work && (!used.has(state.work.ticket.cell) || !state.work.valid?.())) {
        pool.cancel(state.work.ticket)
        state.work = undefined
      }
    }
    if (state.finished?.valid && !state.finished.valid()) pool.cancel(state.finished.ticket)
    const published = pool.commit(now)
    if (state.finished && published.includes(state.finished.ticket)) state.finished = undefined
    const cells = keys
      .flatMap((key) => {
        const value = pool.lookup(key)
        return value ? [{ ...value, position: subtract(value.position, position) }] : []
      })
      .sort((a, b) => a.step - b.step)
    // Keep the control population local to its projection, plan and output
    // extent. The actual allowance and the queue are still shared by the device.
    if (!observed) reader.isolation = undefined
    else if (
      replaced ||
      reader.isolation?.stamp !== stamp ||
      reader.context?.device !== c.device ||
      reader.context.plan.hash !== c.plan.hash ||
      reader.context.renderSize[0] !== c.renderSize[0] ||
      reader.context.renderSize[1] !== c.renderSize[1]
    )
      reader.isolation = { stamp, samples: isolatedForeground() }
    const baseline = state.main.sample()
    const isolation = reader.isolation?.samples
    const isolated = isolation?.count() === 60 && state.lastMain === null
    const cost = isolated
      ? { timer: true, mainMs: isolation.take(state.main.delay() !== undefined) }
      : baseline
    const offer = admission({
      ...cost,
      pending: state.pending,
      targetMs: cfg.targetMs,
      jobMs: state.estimator.estimate(state.work?.part ?? 0),
    })
    const budget = isolated
      ? {
          ...(offer.reason === 'ready' ? { ...offer, allowed: 1 } : offer),
          basis: 'foreground-only' as const,
        }
      : offer
    state.budget = budget
    const boundary = c.display?.sequence ?? c.frame
    // A blocked fallback keeps foreground light from leaking. It is not a
    // measured zero and must never become a reusable, supported capture.
    const strict = c.plan.document.features.some(
      (f) => f.id === 'shadow.local' && f.parameters.missing?.value === 'blocked',
    )
    const stableCount =
      binding?.stableCount ??
      c.world.lights.length - Number(c.world.lights.some((light) => light.kind === 'directional'))
    const supported = !strict || Number(c.input('shadow.local.supportedPrefix')) >= stableCount
    if (strict) c.measure('lighting.capture.shadowMissing', Number(!supported))
    const allowed =
      supported &&
      budget.allowed &&
      (!device || (observed?.stats.ready && boundaries.get(c.device) !== boundary))
    if (allowed && !state.work) {
      const cell = pool.next(now)
      const ticket = cell && pool.request(cell)
      if (ticket)
        state.work = {
          ticket,
          part: 0,
          submitted: 0,
          completed: 0,
          sample: state.candidates.get(ticket.cell),
          valid: observed?.proof?.valid,
        }
    }
    const job = allowed && state.work && state.work.part >= 0 ? state.work : undefined
    // Spend the shared allowance once. Several faces of one cube can use
    // the same culling list. The dependent reduction and filters follow it.
    const steps: number[] = []
    const end = cfg.filter ? 9 : 6
    if (job) {
      if (device) boundaries.set(c.device, boundary)
      let remaining = budget.availableMs
      for (let part = job.part; part <= end; part++) {
        const price = state.estimator.estimate(part)
        if (price > remaining || ((!observed || !cost.timer || isolated) && steps.length)) break
        steps.push(part)
        remaining -= price
      }
    }
    const values = inputs(cells, job, cfg.spacing, position, observed?.proof?.slots)
    for (const part of steps) {
      if (part < 6) values['probes.face' + part] = 1
      else if (part === 6) values['lighting.project'] = 1
      else values['lighting.filter' + (part - 7)] = 1
    }
    values['lighting.phase'] = observed?.phase ?? 0
    if (observed) values['lighting.cursor'] = observed.cursor
    values['lighting.collect'] = Number(!!observed?.collect)
    values['lighting.captureLights'] = stableCount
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
    c.measure('lighting.admitted', steps.length)
    c.measure('lighting.timerSamples', state.main.count())
    c.measure('lighting.singleStep', cost.timer && !isolated ? 0 : 1)
    c.afterSubmit((ran) => {
      const finish = observed?.page?.submit()
      if (job) state.main.submitted()
      state.pending++
      const start = performance.now()
      const pins = keys.flatMap((k) => {
        const entry = pool.inspect(k)
        const release = entry && pool.pin(entry.ticket)
        return release ? [release] : []
      })
      const sent = job?.ticket
      const release = sent && pool.pin(sent)
      const mask = steps.reduce((bits, part) => bits | (1 << part), 0)
      if (job && sent && job === state.work) {
        for (const part of steps) {
          const passes =
            part < 6
              ? ['probes.face' + part]
              : part > 6
                ? ['lighting.filter' + (part - 7)]
                : [
                    'lighting.partial',
                    'lighting.reduce',
                    'lighting.publish',
                    ...(c.plan.document.features.some((f) => f.id === 'lighting.layers')
                      ? ['lighting.hitPartial', 'lighting.hitPublish']
                      : []),
                  ]
          if (
            (observed && (!ran || !passes.every(ran))) ||
            part !== job.part ||
            (part < 6 && !pool.face(sent, part))
          ) {
            pool.cancel(sent)
            state.work = undefined
            break
          }
          job.submitted |= 1 << part
          job.part = part === end ? -1 : part + 1
        }
      }
      completion = c.device
        .idle()
        .then(
          () => {
            state.main.complete(performance.now() - start)
            if (sent && job && job === state.work) {
              job.completed |= mask
              const full = cfg.filter ? 1023 : 127
              if (job.valid && !job.valid()) {
                pool.cancel(sent)
                state.work = undefined
              } else if (job.completed === full && job.submitted === full) {
                if (
                  pool.complete(sent, {
                    position: job.sample?.position ?? cellCenter(sent.cell, cfg.spacing),
                    row: rowOf(sent),
                    step: job.sample?.step ?? cfg.spacing * 2 ** Number(sent.cell.split(':')[0]),
                    ...(job.sample && { sample: job.sample }),
                  })
                ) {
                  state.completed++
                  state.finished = job
                }
                state.work = undefined
              }
            }
          },
          () => {
            pool.lose()
            state.work = undefined
          },
        )
        .finally(() => {
          finish?.()
          state.pending--
          release?.()
          for (const done of pins) done()
        })
    })
    return values
  }
  function releaseReader(reader: Reader) {
    reader.state?.pool.release(reader.id)
    reader.receivers?.close()
    readers.delete(reader)
    const context = reader.context
    if (
      context &&
      ![...readers].some(
        (r) => r.context?.device === context.device && r.context.world.id === context.world.id,
      )
    )
      devices.get(context.device)?.release(context.world.id)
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
    residency: (device: Device) => deviceFor(device).owner,
    begin(device: Device, sequence: number) {
      deviceFor(device).owner.begin(sequence)
    },
    select(device: Device, world: RenderWorld, sequence: number, views: readonly RenderView[]) {
      return deviceFor(device).select(world, sequence, views)
    },
    done: () => completion,
    observe(report: ViewReport) {
      const state = latest?.state
      latest?.isolation?.samples.observe(report)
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
        const measured = report.timing.passes.filter((p) => p.milliseconds !== null)
        const jobs = measured.filter((p) => backgroundPass(p.label))
        state.estimator.advance()
        // A diagnostic replay is not the foreground. Keep its extra cost
        // in the raw report, outside the live scheduling profile.
        const foreground = measured.filter(
          (p) =>
            !backgroundPass(p.label) && !(latest?.receivers && p.label.startsWith('lighting.layer')),
        )
        state.lastMain = foreground.length ? unionLength(foreground) : null
        state.lastRefresh = jobs.length ? unionLength(jobs) : null
        if (state.lastRefresh !== null) {
          state.maintenance.observe(state.lastRefresh)
          for (let part = 0; part < 10; part++) {
            const matching = jobs.filter((p) =>
              part < 6
                ? p.label === 'probes.face' + part
                : part === 6
                  ? /^lighting\.(partial|reduce|publish|hit)/.test(p.label)
                  : p.label === 'lighting.filter' + (part - 7),
            )
            if (matching.length) state.estimator.observe(part, unionLength(matching))
          }
        }
        state.main.observe(state.lastMain, report.timing.gpu)
      }
    },
    inspect() {
      const state = latest?.state
      return state
        ? {
            ...state.pool.stats(performance.now()),
            ...(latest?.receivers && {
              virtual: { ...latest.receivers.stats, completed: state.completed },
            }),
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
      for (const device of devices.values()) device.dispose()
      devices.clear()
      latest = undefined
    },
  }
}
