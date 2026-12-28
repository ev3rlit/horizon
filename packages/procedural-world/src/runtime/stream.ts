import { asset, chunk, compileStreaming, grid, meters, streaming } from 'everlight-engine/streaming'
import { component, entity, event, game, increment, ref, when } from 'everlight-engine/composition'
import { memoryStore, type SaveStore } from 'everlight-engine/persistence'
import type { WorldCommit } from 'everlight-engine/worlds'
import type { DriveState } from './vehicle.js'
import { EngineFault, attempt, err, issue, ok, type Result } from 'everlight-engine/result'

export function checked<T>(r: Result<T>): T {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
export function reject(
  code: string,
  path: string,
  context: Record<string, number | string> = {},
): never {
  throw new EngineFault(issue('pw.' + code, { kind: 'rejection', path: [path], context }))
}
const size = 128
const cell = (v: number) => Math.floor(v / size)
const tile = (x: number, z: number) => 'cell_' + x + '_' + z
let gridPlan: ReturnType<typeof compileStreaming> | undefined
function tiles() {
  // The assets have no per-tile gameplay state. Only the drive session owns a vehicle.
  return (gridPlan ??= compileStreaming(
    streaming(
      'support',
      grid(meters(size), 2),
      Array.from({ length: 64 * 64 }, (_, i) => {
        const x = (i % 64) - 32,
          z = Math.floor(i / 64) - 32,
          id = tile(x, z)
        return chunk(id, x, z, asset(id))
      }),
    ),
  ))
}
/** Minimum resident distance including the assumed reaction and braking interval. */
export function brakingDistance(v: number, deceleration = 3) {
  if (!Number.isFinite(v) || !Number.isFinite(deceleration) || deceleration <= 0)
    reject('contact', 'deceleration')
  return 0.5 * Math.abs(v) + (v * v) / (2 * deceleration) + 12
}
export type Residency = {
  ready?: (id: string) => boolean
  activate?: (add: readonly string[], drop: readonly string[]) => Result<void>
}
export function trackSupport(ports: Residency) {
  let active: string[] = [],
    last = ''
  function select(x: number, z: number) {
    const a = cell(x),
      b = cell(z),
      key = tile(a, b)
    if (key === last) return
    const next = checked(tiles().select(x, z))
    if (!next.includes(key)) reject('incomplete', 'cell', { cell: key })
    const add = next.filter((id) => !active.includes(id)),
      drop = active.filter((id) => !next.includes(id))
    if (ports.activate) checked(ports.activate(add, drop))
    active = next
    last = key
  }
  function missing(x: number, z: number, distance = 0) {
    const result: string[] = []
    for (let i = cell(x - distance); i <= cell(x + distance); i++)
      for (let j = cell(z - distance); j <= cell(z + distance); j++) {
        const id = tile(i, j)
        if (!active.includes(id) || (ports.ready && !ports.ready(id))) result.push(id)
      }
    return result
  }
  return {
    select,
    missing,
    read: () => active.slice(),
    dispose: () => {
      if (ports.activate && active.length) checked(ports.activate([], active))
      active = []
      last = ''
    },
  }
}

export type VisitReport = {
  /** Prefetched stateful cells. A cell is only counted once actually entered. */
  active: string[]
  cell: string
  visits: number
  resumed: number
}
export type VisitSession = {
  focus(commit: WorldCommit<DriveState>): Promise<Result<VisitReport>>
  read(): VisitReport
  /** Flush all still-resident cells. A failed write keeps them alive for a later retry. */
  suspend(): Promise<Result<VisitReport>>
}

type Focus = { x: number; z: number; id: string; generation: number; tick: number; key: string }
const visits = game(
  entity('Region', component('visits', 0), when(event('enter'), increment('visits', 1))),
)
const count = ref('Region', 'visits')

/** Keep sparse location state independent of the contact window. Run between committed
 * drive batches, never inside a physics step. A shared store needs a distinct id per course. */
export function openVisits(
  id: string,
  points: readonly { x: number; z: number }[],
  store: SaveStore = memoryStore(),
): Result<VisitSession> {
  return attempt(
    () => {
      const unique = new Map<string, ReturnType<typeof chunk>>()
      for (const p of points) {
        const x = cell(p.x),
          z = cell(p.z)
        if (!Number.isInteger(x) || !Number.isInteger(z) || x < -32 || z < -32 || x > 31 || z > 31)
          reject('schema', 'point')
        const key = tile(x, z)
        if (!unique.has(key)) unique.set(key, chunk(key, x, z, visits))
      }
      const regions = compileStreaming(streaming(id, grid(meters(size), 2), [...unique.values()])).open(
        store,
      )
      let report: VisitReport = { active: [], cell: '', visits: 0, resumed: 0 }
      let latest: Focus | undefined,
        active: Focus | undefined,
        prepared = false
      let loading: Promise<Result<VisitReport>> | undefined,
        saving: Promise<Result<VisitReport>> | undefined
      const read = () => ({ ...report, active: report.active.slice() })
      const same = (p: Focus | undefined, q: Focus) => p?.key === q.key && p.generation === q.generation
      async function load(): Promise<Result<VisitReport>> {
        prepared = false
        try {
          while (latest) {
            const target = latest
            const transition = await regions.focus(target.x, target.z)
            if (!transition.ok) return transition
            if (!same(target, latest)) continue
            return attempt(() => {
              let visits = 0
              if (unique.has(target.key)) {
                const region = checked(regions.get(target.key))
                if (!same(active, target)) checked(region.send('enter'))
                visits = checked(region.read(count))
              }
              active = target
              prepared = true
              report = {
                active: [...transition.value.active],
                cell: target.key,
                visits,
                resumed: report.resumed + transition.value.resumed.length,
              }
              return read()
            })
          }
          return ok(read())
        } finally {
          loading = undefined
        }
      }
      function focus(commit: WorldCommit<DriveState>): Promise<Result<VisitReport>> {
        if (saving) return Promise.resolve(err(issue('stream.busy', { kind: 'rejection' })))
        const {
          tick,
          scope: { id, generation },
          state: {
            rearXZ: [x, z],
          },
        } = commit
        const key = tile(cell(x), cell(z))
        if (
          ![x, z].every(Number.isFinite) ||
          !Number.isSafeInteger(tick) ||
          tick < 0 ||
          !Number.isSafeInteger(generation) ||
          generation < 0 ||
          (latest &&
            (latest.id !== id ||
              generation < latest.generation ||
              (generation === latest.generation &&
                (tick < latest.tick || (tick === latest.tick && (x !== latest.x || z !== latest.z))))))
        )
          return Promise.resolve(err(issue('pw.stale', { kind: 'rejection', path: ['focus'] })))
        latest = { x, z, id, generation, tick, key }
        if (loading) return loading
        if (prepared && same(active, latest)) return Promise.resolve(ok(read()))
        // Defer the first store call until the single pending promise is installed.
        return (loading = Promise.resolve().then(load))
      }
      async function flush(): Promise<Result<VisitReport>> {
        if (loading) {
          const done = await loading
          if (!done.ok) return done
        }
        const result = await regions.suspend()
        if (!result.ok) return result
        prepared = false
        report = { active: [], cell: '', visits: 0, resumed: report.resumed }
        return ok(read())
      }
      function suspend() {
        return (saving ??= Promise.resolve()
          .then(flush)
          .finally(() => {
            saving = undefined
          }))
      }
      return { read, focus, suspend }
    },
    'compile',
    'pw.schema',
  )
}
