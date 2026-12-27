/** One request clock per independent view. Candidates borrow a pinned projection until settlement. @module */
import { performanceAt } from './director.js'
import {
  cursor,
  rescale,
  advance,
  skip,
  observationAt,
  validRate,
  type Rate,
  type Cursor,
  type Occurrence,
  type Value,
} from '../sequence/index.js'
import type { ExecutionPlan, ExecutionSnapshot, Scope, Ticket } from '../execution/index.js'
import { digest, snapshot as copy } from './data.js'
import {
  authorized,
  pin,
  type Grant,
  type Observation,
  type ObservationQuery,
} from '../observation/index.js'
import { samplePorts, type Location, type Plan } from './plan.js'
import { ok, fail, type Result } from './result.js'

export type Usage = 'play' | 'watch' | 'preview' | 'master' | 'set'
export type OpenOptions = Readonly<{
  scope: Scope
  view: string
  producerRate: Rate
  use: Usage
  source: string
  grant: Grant
  contracts: Record<string, { contract: string; version: number }>
  effects?: readonly ('game.submit' | 'file.publish' | 'display' | 'listen')[]
}>
export type Request = Readonly<{
  seq: number
  frame: number
  intent: 'advance' | 'seek' | 'inspect' | 'resume'
  observation: ObservationQuery
}>
export type Trace = Readonly<{
  view: string
  seq: number
  frame: number
  section: string
  rig: string
  path: readonly (string | number)[]
  sourceDigest: string
  planDigest: string
  inputDigest: string
  revision: number
  tick: number
  generation: number
  frameOfReference: string
  originRevision: number
  producerClock: string
  intent: Request['intent']
  submission?: number
}>
/** Whether a previously accepted sample still belongs to the same spatial and temporal basis. */
export function sameReference(trace: Trace, observation: Observation) {
  return (
    trace.generation === observation.generation &&
    ((observation.source !== 'take' && observation.source !== 'stage') ||
      trace.revision === observation.revision) &&
    trace.frameOfReference === observation.frameOfReference &&
    trace.originRevision === observation.originRevision &&
    trace.producerClock === observation.producerClock
  )
}
export type Candidate = Readonly<{
  trace: Trace
  assets: readonly string[]
  performances: readonly NonNullable<ReturnType<typeof performanceAt>>[]
  choices: Plan['scene']['decisions']
  selection: Location
  ticket: Ticket
  observation: Observation
  cursors: readonly Cursor[]
  markers: readonly Occurrence[]
  channels: Readonly<Record<string, Value>>
  ports: Readonly<Record<string, number>>
}>
export type Checkpoint = Readonly<{
  schema: 'cinematic.checkpoint.1'
  planDigest: string
  binding: string
  execution: ExecutionSnapshot
  serial: number
  cursors: readonly Cursor[]
  previous: Record<string, number>
  state: unknown
  trace: Trace | null
  checksum: string
}>
export type Session = Readonly<{
  prepare(request: Request): Result<Candidate>
  commit(candidate: Candidate, submission: number, state?: unknown): Result<Trace>
  discard(candidate: Candidate, retry?: boolean): Result<void>
  inspect(): Trace | null
  state(): unknown
  pause(paused: boolean): Result<void>
  snapshot(): Result<Checkpoint>
  replace(plan: Plan, options: OpenOptions): Result<Session>
  dispose(): void
}>
const allowed: Record<Usage, string[]> = {
  play: ['display', 'listen', 'game.submit'],
  watch: ['display', 'listen'],
  preview: ['display', 'listen'],
  master: ['file.publish'],
  set: ['file.publish'],
}
const sources = { play: 'live', watch: 'public', preview: 'take', master: 'take', set: 'stage' } as const
/** Validate capabilities before creating a clock. Disposing a session never disposes the borrowed game. */
export function openSession(
  plan: Plan,
  execution: ExecutionPlan,
  options: OpenOptions,
  saved?: Checkpoint,
): Result<Session> {
  const { grant, use, view, source } = options
  const policy = plan.scene.uses[use]
  if (
    !policy ||
    policy.read !== source ||
    !view ||
    !authorized(grant) ||
    options.effects?.some((e) => !allowed[use].includes(e))
  )
    return fail('authority', ['uses', use])
  for (const [id, role] of Object.entries(plan.scene.roles)) {
    const actual = options.contracts[id]
    if (actual?.contract !== role.contract || actual.version !== role.version)
      return fail('version', ['roles', id])
    if (!grant.fields.includes(id)) return fail('authority', ['roles', id])
  }
  if (!validRate(options.producerRate)) return fail('clock')
  const rate = copy(options.producerRate)
  const scope = copy(options.scope)
  const effects = copy(options.effects ?? [])
  const binding = digest({
    rate,
    use,
    source,
    view,
    grant: grant.id,
    owner: grant.scope,
    generation: grant.generation,
    fields: grant.fields,
    span: grant.span,
    effects,
  })
  if (saved) {
    try {
      saved = copy(saved)
      const { checksum, ...data } = saved
      if (
        checksum !== digest(data) ||
        saved.schema !== 'cinematic.checkpoint.1' ||
        saved.binding !== binding ||
        plan.digest !== saved.planDigest
      )
        return fail('checkpoint')
    } catch {
      return fail('checkpoint')
    }
  }
  let closed = false,
    paused = false,
    active: Candidate | undefined,
    retry: { seq: number; key: string } | undefined
  let trace = saved?.trace ?? null,
    previous = saved?.previous ?? {},
    state: unknown = saved?.state ?? null
  let serial = saved?.serial ?? -1
  let cursors =
    saved?.cursors ?? plan.tracks.map((_, i) => cursor(digest([binding, scope, plan.digest, i])))
  const opened = execution.open(
    {
      scope,
      sources: {},
      initial: {},
      authorize: () => ok({}),
      prepare: () => ({ status: 'pending' }),
      commit: () => ({ status: 'committed', warnings: [] }),
      discard() {},
    },
    saved?.execution,
  )
  if (!opened.ok) return opened
  const runner = opened.value
  function release() {
    active?.observation.release()
    active = undefined
  }
  function settle(candidate: Candidate, again = false): Result<void> {
    if (closed || candidate !== active) return fail('stale')
    const done = runner.complete({
      ticket: candidate.ticket,
      result: again
        ? { status: 'failed', error: fail('prepare').error, retry: true }
        : { status: 'ready', outputs: [] },
    })
    if (!done.ok) return done
    retry = again ? { seq: candidate.trace.seq, key: candidate.trace.inputDigest } : undefined
    if (!again) serial = candidate.trace.seq
    release()
    return ok(undefined)
  }
  const session: Session = {
    prepare(req) {
      if (closed || paused || active) return fail(closed ? 'stale' : paused ? 'paused' : 'pending')
      const { seq, frame, intent, observation: q } = req
      if (!Number.isSafeInteger(seq) || seq < 0 || seq <= serial)
        return fail(seq === serial ? 'conflict' : 'stale')
      if (!['advance', 'seek', 'inspect', 'resume'].includes(intent) || q.source !== sources[use])
        return fail('authority')
      const found = plan.inspect(frame)
      if (!found.ok) return found
      if (frame === plan.scene.end.at && policy.exit !== 'handoff') return fail('range')
      const clock = observationAt(
        frame,
        plan.scene.clock.rate,
        rate,
        q.committedThrough,
        use === 'play' || use === 'watch' ? 'live' : 'recorded',
        plan.scene.clock.origin,
      )
      if (!clock.ok) return clock
      if (q.at > clock.value.through) return fail('future', ['observation', 'at'])
      if (q.at < clock.value.through) return fail('stale', ['observation', 'at'])
      const observed = pin(q, grant)
      if (!observed.ok) return observed
      const o = observed.value
      const { section, rig, path } = found.value
      const reject = (code: string) => {
        o.release()
        return fail(code)
      }
      if (!o.permittedFields.includes(rig.target)) return reject('authority')
      const channels: Record<string, Value> = Object.create(null)
      const turns: Cursor[] = [],
        markers: Occurrence[] = []
      for (const [index, program] of plan.tracks.entries()) {
        const values = (intent === 'advance' ? advance : skip)(program, cursors[index], {
          frame,
          rate: plan.scene.clock.rate,
          endpoint: frame === plan.scene.end.at,
        })
        if (!values.ok) {
          o.release()
          return values
        }
        turns.push(values.value.cursor)
        for (const marker of values.value.markers)
          markers.push({
            ...marker,
            actionable: marker.actionable && use === 'play' && effects.includes('game.submit'),
          })
        for (const [port, value] of Object.entries(values.value.values)) {
          if (Object.hasOwn(o.values, port)) return reject('writer')
          channels[port] = value
        }
      }
      const numeric = Object.fromEntries(
        Object.entries({ ...o.values, ...channels }).filter(
          (row): row is [string, number] => typeof row[1] === 'number',
        ),
      )
      // Delayed edges belong to one visit. A new seek must never inherit a value from the future.
      const continued =
        trace &&
        (intent === 'advance' || intent === 'resume') &&
        frame >= trace.frame &&
        sameReference(trace, o)
      const ports = samplePorts(plan, numeric, continued ? previous : {})
      if (!ports.ok) {
        o.release()
        return ports
      }
      let sample: number
      try {
        sample = rescale(frame, plan.scene.clock.rate, [48000, 1], 'floor')
      } catch {
        return reject('clock')
      }
      const performances = plan.scene.layers.flatMap((cue) => performanceAt(cue, sample) ?? [])
      const choices = plan.scene.decisions.filter(
        (item) => intent === 'advance' && (trace?.frame ?? -1) < item.at && item.at <= frame,
      )
      const assets = plan.data.assets.edges
        .filter((edge) => edge.impact[0] <= frame && frame < edge.impact[1])
        .map((e) => e.contentDigest)
      const key = digest({
        seq,
        frame,
        intent,
        source: o.source,
        scope: o.scope,
        generation: o.generation,
        tick: o.at,
        through: o.committedThrough,
        revision: o.revision,
        origin: o.originRevision,
        frameOfReference: o.frameOfReference,
        producerClock: o.producerClock,
        values: o.values,
        dependencies: o.dependencies,
      })
      if (retry && (seq !== retry.seq || key !== retry.key)) return reject('conflict')
      const advanced = runner.advance({
        scope,
        clock: 'request',
        seq,
        through: seq,
        channel: 'frame',
        cuts: {},
        inputs: [],
      })
      if (!advanced.ok) {
        o.release()
        return advanced
      }
      const ticket = advanced.value.pending[0]
      if (!ticket) return reject('prepare')
      const next: Trace = copy({
        view,
        seq,
        frame,
        intent,
        section: section.id,
        rig: rig.id,
        path,
        planDigest: plan.digest,
        sourceDigest: plan.data.sourceDigest,
        inputDigest: key,
        revision: o.revision,
        tick: o.at,
        generation: o.generation,
        originRevision: o.originRevision,
        frameOfReference: o.frameOfReference,
        producerClock: o.producerClock,
      })
      active = Object.freeze({
        ticket,
        assets: copy(assets),
        choices: copy(choices),
        performances: copy(performances),
        selection: found.value,
        trace: next,
        observation: o,
        cursors: copy(turns),
        markers: copy(markers),
        channels: copy(channels),
        ports: ports.value,
      })
      return ok(active)
    },
    commit(candidate, submission, value = null) {
      if (closed || active !== candidate) return fail('stale')
      if (!candidate.observation.valid()) {
        settle(candidate)
        return fail('authority')
      }
      if (!Number.isSafeInteger(submission) || submission < 0) return fail('submission')
      let next
      try {
        next = copy(value)
      } catch {
        return fail('schema', ['state'])
      }
      const done = settle(candidate)
      if (!done.ok) return done
      trace = copy({ ...candidate.trace, submission })
      previous = candidate.ports
      cursors = candidate.cursors
      state = next
      return ok(trace)
    },
    discard: settle,
    inspect: () => trace,
    state: () => state,
    pause(value) {
      if (closed || retry || active) return fail('pending')
      const change = runner.setPaused(['cinema'], value)
      if (change.ok) paused = value
      return change
    },
    snapshot() {
      if (active || retry || paused || closed) return fail('pending')
      const result = runner.snapshot()
      if (!result.ok) return result
      const data = {
        schema: 'cinematic.checkpoint.1' as const,
        planDigest: plan.digest,
        binding,
        execution: result.value,
        trace,
        state,
        previous,
        cursors,
        serial,
      }
      return ok(copy({ ...data, checksum: digest(data) }))
    },
    replace(next, settings) {
      if (active || retry || closed) return fail('pending')
      if (settings.scope.generation <= scope.generation || scope.id !== settings.scope.id)
        return fail('generation')
      const checkpoint = session.snapshot()
      if (!checkpoint.ok) return checkpoint
      const replacement = next.open(settings, plan.digest === next.digest ? checkpoint.value : undefined)
      if (replacement.ok) session.dispose()
      return replacement
    },
    dispose() {
      if (!closed) {
        closed = true
        runner.dispose()
        release()
      }
    },
  }
  return ok(Object.freeze(session))
}
