/**
 * Drive a four-contact vehicle from stamped driver inputs on a fixed 120 Hz world.
 * @module
 */
import type { Anchor } from 'everlight-engine/geometry'
import { frequency } from 'everlight-engine/composition'
import {
  compileExecution,
  type Scope,
  type Stamp,
  type ExecutionRequest,
} from 'everlight-engine/execution'
import { openExecutionWorld, type SavedExecutionWorld, type WorldCommit } from 'everlight-engine/worlds'
import { attempt, type Result } from 'everlight-engine/result'
import {
  controlSchema,
  inputSchema,
  driveSchema,
  stepVehicle,
  initialState,
  supportAt,
  talusChassis,
  vehicle,
  HZ,
  type DriveWorld,
  type DrivePose,
  type DriveState,
  type DriveControl,
  type DriveInput,
  type Chassis,
} from './runtime/vehicle.js'
import { brakingDistance, checked, reject, trackSupport, type Residency } from './runtime/stream.js'
export type {
  DriveWorld,
  DriveGround,
  DriveState,
  DriveInput,
  DrivePose,
  DriveControl,
  Chassis,
  Support,
} from './runtime/vehicle.js'
export { meshLayers } from './runtime/layers.js'
export { vehicle, talusChassis, HZ, supportAt } from './runtime/vehicle.js'
export { brakingDistance, openVisits, type VisitReport, type VisitSession } from './runtime/stream.js'

export type GroundRequest = {
  cut: string
  xz: readonly [number, number]
  minY: number
  maxY: number
  previous?: readonly string[]
  purpose: 'wheel' | 'camera' | 'place' | 'clearance'
}
export type GroundResult =
  | { kind: 'air'; cut: string }
  | { kind: 'pending'; cut: string; missing: string[] }
  | {
      kind: 'hit'
      cut: string
      key: readonly string[]
      normal: readonly [number, number, number]
      surface: string
      anchor?: Anchor
      friction: number
      layer: string
      heightM: number
    }
export type DriveSave = {
  version: 1
  cutId: string
  publication: number
  chassis: Chassis
  clock: SavedExecutionWorld
  seq: number
  commands: DriveInput[]
  cells: string[]
}
export type DriveOptions = {
  sM?: number
  tM?: number
  initialMps?: number
  /** Initial support height when spawning above or below the primary road. */
  initialHeightM?: number
  start?: DrivePose
  bedLength?: number
  chassis?: Chassis
  scope?: Scope
  publication?: number
  cutId?: string
  saved?: DriveSave
  residency?: Residency
}
export type DriveSession = {
  state(): DriveState
  commit(): WorldCommit<DriveState>
  submit(input: DriveInput & { scope?: Scope; publication?: number }): Result<void>
  /** Take over the next driving step. Valid live input cancels the remaining prerecorded commands. */
  control(input: DriveControl): Result<void>
  tick(count?: number): Result<DriveState>
  advance(request: ExecutionRequest): Result<{ state: DriveState; through: number; remaining: boolean }>
  change(terrain: DriveWorld, options: DriveOptions): Result<DriveState>
  snapshot(): Result<DriveSave>
  recording(): DriveInput[]
  ground(q: GroundRequest): Result<GroundResult>
  cells(): string[]
  subscribe(listener: (commit: WorldCommit<DriveState>) => void): () => void
  dispose(): void
}
const plan = checked(
  compileExecution(
    {
      version: 1,
      sources: { controls: { clock: 'sim', contract: 'event' } },
      maps: {},
      root: {
        id: 'drive',
        kind: 'group',
        pause: 'inherit',
        inputs: { controls: { port: 'controls' } },
        outputs: {},
        children: [
          {
            id: 'vehicle',
            kind: 'unit',
            clock: 'sim',
            work: 'integrate',
            when: frequency(HZ),
            reads: { controls: { mode: 'windowOf', from: { port: 'controls' } } },
          },
        ],
      },
    },
    {
      contracts: { pose: 'value', event: 'event' },
      work: {
        integrate: {
          executor: 'cpu',
          inputs: { controls: 'event' },
          outputs: { pose: 'pose' },
          writes: ['vehicle'],
          effects: [],
        },
      },
    },
  ),
)
const deadline = (tick: number) => Math.round((tick * 1e6) / HZ)
function validate(d: Chassis, v: number) {
  if (
    !Object.values(d).every(Number.isFinite) ||
    d.frontZ >= d.rearZ ||
    Math.min(d.radius, d.halfTrack, d.halfWidth, d.nose, d.tail) <= 0 ||
    !Number.isFinite(v) ||
    v < -vehicle.reverse ||
    v > vehicle.forward
  )
    reject('contact', 'chassis')
}
function sameChassis(a: Chassis, b: Chassis) {
  return (Object.keys(a) as (keyof Chassis)[]).every((k) => a[k] === b[k])
}
function spawn(t: DriveWorld, s: number, offset: number): DrivePose {
  const { x, z } = t.main.point(s, offset),
    { fx, fz } = t.main.at(s)
  return { rearXZ: [x, z], yawRad: Math.atan2(fx, -fz) }
}

/** Bind a prepared landscape and chassis, optionally restoring a closed execution checkpoint. */
export function openDrive(initial: DriveWorld, options: DriveOptions = {}): Result<DriveSession> {
  return attempt(
    () => {
      const { saved } = options
      const scope = {
        ...(options.scope ?? {
          id: saved?.clock.execution.scope.id ?? 'drive',
          generation: (saved?.clock.execution.scope.generation ?? 0) + 1,
        }),
      }
      let terrain = initial,
        d = { ...(options.chassis ?? talusChassis(options.bedLength)) }
      const cut = options.cutId ?? 'initial',
        publication = options.publication ?? 1,
        v = options.initialMps ?? 15
      validate(d, v)
      if (options.initialHeightM !== undefined && !Number.isFinite(options.initialHeightM))
        reject('contact', 'height')
      if (
        saved &&
        (saved.version !== 1 ||
          saved.cutId !== cut ||
          saved.publication !== publication ||
          !sameChassis(d, saved.chassis))
      )
        reject('stale', 'saved')
      const start = saved
        ? driveSchema.parse(saved.clock.state)
        : initialState(
            terrain,
            options.start ?? spawn(terrain, options.sM ?? 250, options.tM ?? 1.8),
            d,
            v,
            cut,
            publication,
            options.initialHeightM,
          )
      if (
        start.cutId !== cut ||
        start.publication !== publication ||
        start.wheelbase !== d.rearZ - d.frontZ
      )
        reject('stale', 'state')
      const pages = trackSupport(options.residency ?? {})
      const commands = new Map<number, DriveInput>()
      const byStep = new Map<number, DriveInput>()
      let lastSeq = 0,
        seq = saved?.seq ?? 0,
        closed = false,
        advancing = false,
        changing: DriveState | undefined
      const check = () => {
        if (closed) reject('stale', 'session')
      }
      const world = checked(
        openExecutionWorld<DriveState>(
          plan,
          {
            scope,
            state: start,
            schema: driveSchema,
            sources: { controls: { scope, source: ['controls'] } },
            work: {
              integrate: (state, job) => {
                const stamps = job.reads.controls as readonly Stamp[]
                const e = stamps.at(-1)
                const input = e ? commands.get(e.revision) : undefined
                if (e && (!input || input.step !== state.step + 1)) reject('stale', 'input')
                if (input && input.gear !== state.command.gear && Math.abs(state.vMps) > 1e-7)
                  reject('contact', 'gear')
                return { state: changing ?? stepVehicle(terrain, d, state, input), outputs: ['pose'] }
              },
            },
          },
          saved?.clock,
        ),
      )
      const state = () => world.read().state
      function store(input: DriveInput, live = false) {
        const prior = commands.get(input.seq)
        if (prior) {
          if (
            input.step !== prior.step ||
            input.steerRad !== prior.steerRad ||
            input.gear !== prior.gear ||
            input.brake !== prior.brake ||
            input.throttle !== prior.throttle
          )
            reject('conflict', 'seq')
          return
        }
        if (input.seq <= lastSeq) reject('stale', 'seq')
        const p = commands.get(lastSeq)
        if (p && input.step < p.step) {
          if (!live) reject('stale', 'step')
          // A valid live control starts a new branch. Preserve the sequence watermark so that
          // a delayed command from the discarded tape cannot be mistaken for a new event.
          for (const [seq, command] of commands) {
            if (command.step <= input.step) continue
            commands.delete(seq)
            byStep.delete(command.step)
          }
        }
        commands.set(input.seq, input)
        byStep.set(input.step, input)
        lastSeq = input.seq
      }
      try {
        for (const e of saved?.commands ?? []) store(inputSchema.parse(e))
        if (start.lastInputSeq && !commands.has(start.lastInputSeq)) reject('stale', 'commands')
        pages.select(...start.rearXZ)
        if (saved && JSON.stringify(pages.read()) !== JSON.stringify(saved.cells))
          reject('stale', 'cells')
        if (pages.missing(...start.rearXZ, 6).length) reject('incomplete', 'spawn')
      } catch (error) {
        world.dispose()
        pages.dispose()
        throw error
      }
      const recording = () => Array.from(commands.values(), (e) => ({ ...e }))
      function submit(input: DriveInput & { scope?: Scope; publication?: number }, live = false) {
        return attempt(
          () => {
            check()
            if (pending || changing || advancing) reject('conflict', 'pending')
            const { scope: owner, publication: expected, ...candidate } = input
            if (
              (owner && (owner.id !== scope.id || owner.generation !== scope.generation)) ||
              (expected !== undefined && expected !== state().publication)
            )
              reject('stale', 'scope')
            const e = inputSchema.parse(candidate)
            if (!commands.has(e.seq)) {
              if (e.step <= state().step) reject('stale', 'step')
              if (e.gear !== state().command.gear && state().vMps !== 0 && e.step === state().step + 1)
                reject('contact', 'gear')
            }
            store(e, live)
          },
          'validation',
          'pw.schema',
        )
      }
      let pending: { through: number; seq: number; inputs: Stamp[] } | undefined
      function run(through: number, n: number, budget: number) {
        check()
        if (advancing) reject('conflict', 'pending')
        if (
          !Number.isSafeInteger(through) ||
          through < world.read().at ||
          !Number.isSafeInteger(n) ||
          n < 1 ||
          !Number.isSafeInteger(budget) ||
          budget < 1 ||
          budget > 8
        )
          reject('stale', 'request')
        if (pending && (pending.seq !== n || pending.through !== through)) reject('conflict', 'pending')
        const p = state()
        pages.select(...p.rearXZ)
        if (
          pages.missing(...p.rearXZ, brakingDistance(p.vMps) + (Math.abs(p.vMps) * budget) / HZ).length
        )
          reject('incomplete', 'support')
        const inputs: Stamp[] = []
        if (!pending && !changing) {
          const offset = world.read().tick - p.step
          // Only inspect commands in this interval. The event revisions address detached controls.
          const first = p.step + 1,
            last = Math.round((through * HZ) / 1e6) - offset
          const add = (e: DriveInput) => {
            const at = deadline(offset + e.step)
            if (at <= through)
              inputs.push({ scope, source: ['controls'], clock: 'sim', at, revision: e.seq })
          }
          if (last - first <= 256) {
            for (let i = first; i <= last; i++) {
              const e = byStep.get(i)
              if (e) add(e)
            }
          } else for (const e of byStep.values()) if (e.step >= first && e.step <= last) add(e)
        }
        const req = pending ?? { through, seq: n, inputs }
        advancing = true
        try {
          const report = checked(world.advance({ ...req, clock: 'sim', maxTurns: budget }))
          seq = n
          pending = report.waiting.some((w) => w.reason === 'budget') ? req : undefined
          for (const notice of report.notices)
            if (notice.receipt.status === 'failed') checked({ ok: false, error: notice.receipt.error })
          return state()
        } finally {
          advancing = false
        }
      }
      const api: DriveSession = {
        state,
        commit: world.read,
        submit: (input) => submit(input),
        recording,
        subscribe: world.subscribe,
        cells: pages.read,
        control: (c) =>
          attempt(
            () =>
              checked(
                submit({ ...controlSchema.parse(c), step: state().step + 1, seq: lastSeq + 1 }, true),
              ),
            'validation',
            'pw.schema',
          ),
        tick: (count = 1) => attempt(() => run(deadline(world.read().tick + count), seq + 1, count)),
        advance: (q) =>
          attempt(() => {
            if (
              q.clock !== 'sim' ||
              q.scope.id !== scope.id ||
              q.scope.generation !== scope.generation ||
              q.inputs.length ||
              Object.keys(q.cuts).length
            )
              reject('stale', 'request')
            const s = run(q.through, q.seq, Math.min(8, q.maxTurns ?? 8))
            return { state: s, through: world.read().at, remaining: !!pending }
          }),
        change: (next, o) =>
          attempt(() => {
            const p = state()
            if (
              p.vMps !== 0 ||
              advancing ||
              (commands.get(lastSeq)?.step ?? 0) > p.step ||
              pending ||
              changing ||
              !o.cutId ||
              o.publication === undefined ||
              o.publication <= p.publication
            )
              reject('conflict', 'publication')
            const nextChassis = {
              ...(o.chassis ?? (o.bedLength === undefined ? d : talusChassis(o.bedLength))),
            }
            validate(nextChassis, 0)
            const replacement = initialState(
              next,
              { rearXZ: p.rearXZ, yawRad: p.yawRad },
              nextChassis,
              0,
              o.cutId!,
              o.publication!,
              next.layers || terrain.layers ? p.contacts.map((c) => c.hubY - d.radius) : undefined,
            )
            changing = {
              ...replacement,
              command: p.command,
              step: p.step,
              lastInputSeq: p.lastInputSeq,
              wheelPhase: p.wheelPhase,
            }
            // Commit listeners can query the newly published support immediately.
            const previous = terrain,
              previousChassis = d
            terrain = next
            d = nextChassis
            try {
              return run(deadline(world.read().tick + 1), seq + 1, 1)
            } finally {
              if (state().publication === p.publication) {
                terrain = previous
                d = previousChassis
              }
              changing = undefined
            }
          }),
        ground: (q) =>
          attempt<GroundResult>(() => {
            check()
            const [x, z] = q.xz
            if (q.cut !== state().cutId) reject('stale', 'cut')
            if (
              q.previous &&
              (!q.previous.length || q.previous.some((k) => typeof k !== 'string' || !k))
            )
              reject('contact', 'key')
            if (![x, z, q.minY, q.maxY].every(Number.isFinite) || q.minY > q.maxY)
              reject('contact', 'range')
            const missing = pages.missing(x, z)
            if (missing.length) return { kind: 'pending', missing, cut: q.cut }
            const s = supportAt(terrain, x, z, q.minY, q.maxY, q.previous)
            if (!s) return { kind: 'air', cut: q.cut }
            const friction = Object.hasOwn(vehicle.grip, s.surface)
              ? vehicle.grip[s.surface as keyof typeof vehicle.grip]
              : vehicle.grip.soil
            return {
              kind: 'hit',
              cut: q.cut,
              key: [...s.key],
              ...(s.anchor && { anchor: { ...s.anchor, bary: [...s.anchor.bary] } }),
              layer: s.key[0] ?? 'ground',
              heightM: s.height,
              normal: [...s.normal],
              surface: s.surface,
              friction,
            }
          }),
        snapshot: () =>
          attempt(() => {
            check()
            if (pending || changing || advancing) reject('conflict', 'pending')
            const clock = checked(world.snapshot())
            pages.select(...state().rearXZ)
            return {
              version: 1 as const,
              cutId: state().cutId,
              publication: state().publication,
              chassis: { ...d },
              clock,
              seq,
              commands: recording(),
              cells: pages.read(),
            }
          }),
        dispose() {
          if (closed) return
          closed = true
          world.dispose()
          pages.dispose()
        },
      }
      return api
    },
    'runtime',
    'pw.contact',
  )
}
