/** The three deterministic 04 workloads. Verification and snapshots are outside the measured tick. */
import { createHash } from 'node:crypto'
import { skeleton } from '@everlight/articulation'
import { pose, type LocalPose } from '@everlight/pose'
import { kinematics } from '@everlight/kinematics'
import { gait, locomotion } from '@everlight/locomotion'
import type { Lock } from '@everlight/contact'
import { motionDatabase, motionSearch } from '@everlight/motion-search'
import { dynamics, type Particle, type Load } from '@everlight/dynamics'
import { controller } from '@everlight/physical-control'
import { constraint } from 'everlight-engine/constraints'
import { solver } from 'everlight-engine/solver'
import { transform, type Vec3 } from 'everlight-engine/spatial'

export const inputs = { D2: [32], D3: [4096, 16], D5: [1024, 64] } as const
export type Scenario = keyof typeof inputs
export type Work = {
  tick: (t: number) => void
  audit: (t: number) => { digest: string; error: number }
  restore: () => void
}
export const seed = 17,
  hz = 60
const sequence = <T>(n: number, fn: (i: number) => T) => Array.from({ length: n }, (_, i) => fn(i))
const hash = (data: string | Float64Array) => createHash('sha256').update(data).digest('hex')
function unit(t: number, i: number) {
  let x = Math.imul(seed + t, 1664525) + Math.imul(i, 1013904223)
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b)
  return ((x ^ (x >>> 16)) >>> 0) / 2 ** 32
}

const side = (i: number) => (i % 2 ? 1 : -1)
const legKeys = sequence(8, (i) => sequence(4, (j) => 'Leg' + i + 'J' + j))
const stride = gait.define(
  1,
  legKeys.map(([key], i) => gait.limb(key, [0, 3, 4, 7].includes(i) ? 0 : 0.5)),
)
const move = (t: number) => 1 + 0.2 * (1 - Math.abs((t % 120) - 60) / 60)
const ik = solver.tolerance({ m: 0.00005 }, solver.fabrik([0.2, 0.2, 0.2]))
type Walker = { legs: LocalPose[]; locks: Record<string, Lock> }
/** Solve only independent four-joint legs, then accumulate all 38 joints together. */
export function spiders(count: number): Work {
  const spine = sequence(6, (i) =>
    skeleton.joint('Spine' + i, i ? 'Spine' + (i - 1) : null, { translation: [0, 0, 0.1] }),
  )
  const joint = (i: number, j: number, root: string | null) =>
    skeleton.joint(legKeys[i][j], j ? legKeys[i][j - 1] : root, { translation: [side(i) * 0.2, 0, 0] })
  const rig = skeleton.define('Spider', [
    ...spine,
    ...legKeys.flatMap((keys, i) => keys.map((_, j) => joint(i, j, 'Spine' + Math.floor(i / 2)))),
  ])
  const base = pose.rest(rig)
  const rest = legKeys.map((keys, i) =>
    pose.rest(
      skeleton.define(
        'Chain' + i,
        keys.map((_, j) => joint(i, j, null)),
      ),
    ),
  )
  let state: Walker[] = sequence(count, () => ({ legs: rest, locks: {} }))
  function step(t: number, n: number, previous: Walker) {
    const x = move(t),
      z = n * 2
    const platform = { id: 'bridge', generation: 1, world: transform.translation([x, 0, 0]) }
    const root: Vec3 = [0.85 + 1.1 + 0.8 * (x - 1.1), 0.24 + 0.01 * unit(0, n), z]
    const feet = Object.fromEntries(
      legKeys.map(([key], i) => [
        key,
        [x + 0.85 + side(i) * 0.6, 0, z + 0.1 * (1 + Math.floor(i / 2))] as Vec3,
      ]),
    )
    const { locks, goals } = locomotion.step(stride, t / hz, platform, feet, previous.locks)
    const locals = { ...base.locals }
    const reports = legKeys.map((keys, i) => {
      const target = feet[keys[0]]
      const point = goals[keys[0]] ?? gait.footTrajectory(target, target, 0.04, (t % 30) / 30)
      const local: Vec3 = [point[0] - root[0], point[1] - root[1], 0]
      const rule = constraint.hard(constraint.position(keys[0], keys[3], local))
      const r = solver.solve(ik, solver.initial(previous.legs[i], kinematics.chain(keys, [rule])))
      if (!r.publishable || r.status !== 'converged')
        throw Error('unresolved ' + [t, n, i, r.status, r.cost])
      Object.assign(locals, r.value.locals)
      return { active: r.active, status: r.status, iterations: r.iterations, leg: r.value, point }
    })
    const resolved = pose.forward(pose.fromTransforms(rig, locals))
    return { next: { locks, legs: reports.map((r) => r.leg) }, resolved, root, reports }
  }
  let result: ReturnType<typeof step>[]
  return {
    tick(t) {
      result = state.map((p, n) => step(t, n, p))
      state = result.map((r) => r.next)
    },
    restore() {
      state = structuredClone(state)
    },
    audit(t) {
      let error = 0
      const digest = createHash('sha256')
      for (const [n, { root, reports, resolved, next }] of result.entries()) {
        if (Object.keys(next.locks).length !== 4 || Object.keys(resolved.globals).length !== 38)
          throw Error('topology')
        const trace = reports.map(({ active, status, iterations, point }, i) => {
          const keys = legKeys[i]
          const locked = next.locks[keys[0]]
          const stance = t % 60 < 30 === [0, 3, 4, 7].includes(i)
          if (
            !!locked !== stance ||
            (locked && (locked.id !== 'bridge' || locked.generation !== 1)) ||
            active.length !== 1 ||
            active[0] !== keys[0]
          )
            throw Error('contact')
          const m = pose.at(keys[3], resolved)
          const y = stance ? 0 : 0.16 * ((t % 30) / 30) * (1 - (t % 30) / 30)
          const expected = [move(t) + 0.85 + side(i) * 0.6, y, 2 * n + 0.1 * (1 + Math.floor(i / 2))]
          error = Math.max(error, Math.hypot(...expected.map((v, j) => m[12 + j] + root[j] - v)))
          return { active, status, iterations, point }
        })
        digest.update(
          JSON.stringify([root, next.locks, trace, resolved.globals, next.legs.map((l) => l.locals)]),
        )
      }
      if (!(error <= 0.0001)) throw Error('joint error ' + error)
      return { digest: digest.digest('hex'), error }
    },
  }
}

/** A row key sorts by numeric group first. All eligible rows must be emitted even for tied scores. */
export function ranking(groups: number, requests: number): Work {
  const stats = { revision: '1', mean: [0, 0], scale: [1, 1], weights: [1, 4] }
  const keys = sequence(groups, (i) => String(i).padStart(String(groups - 1).length, '0') + ':')
  const table = keys.flatMap((key) => [
    { id: key + 'C', contacts: [], vector: [0, 0] },
    { id: key + 'B', contacts: ['step'], vector: [1, 0] },
    { id: key + 'A', contacts: ['step'], vector: [0, 0.5] },
  ])
  const index = motionDatabase.index(stats, table, 'linear')
  const columns = sequence(groups, (i) => [keys[i] + 'A', keys[i] + 'B'])
  const query = (t: number, i: number) =>
    i === 0 ? [0, 0] : [unit(t, 2 * i) - 0.5, unit(t, 2 * i + 1) - 0.5]
  let state: (string | undefined)[] = sequence(requests, () => undefined)
  let results: ReturnType<typeof motionSearch.query>[]
  const record = new Float64Array(requests * groups * 4)
  return {
    tick(t) {
      results = state.map((current, i) =>
        motionSearch.query(index, { revision: '1', vector: query(t, i), required: ['step'], current }),
      )
      state = results.map((hits) => hits[0].id)
    },
    restore() {
      state = structuredClone(state)
    },
    audit(t) {
      let offset = 0
      for (let i = 0; i < requests; i++) {
        const [x, y] = query(t, i)
        const a = x * x + (2 * y - 1) ** 2,
          b = (x - 1) ** 2 + (2 * y) ** 2
        const hits = results[i]
        if (hits.length !== groups * 2 || state[i] !== hits[0].id) throw Error('rank count')
        for (let k = 0; k < hits.length; k++) {
          const id = a === b ? k % 2 : Number(k < groups === a > b)
          const group = a === b ? k >>> 1 : k % groups
          const hit = hits[k]
          if (hit.id !== columns[group][id] || hit.cost !== (id ? b : a))
            throw Error('rank ' + [t, i, k, hit.id])
          record[offset++] = group * 2 + id
          record[offset++] = hit.cost
        }
      }
      return { digest: hash(record), error: 0 }
    },
  }
}

export function links(count: number, drives: number): Work {
  const fixed: Vec3 = [0, 0, 0]
  let state: Particle[] = sequence(count * 2, (i) => ({
    position: [i % 2 ? 1.2 : 0, 2 * (i >>> 1), 0],
    velocity: fixed,
    inverseMass: i % 2,
  }))
  const constraints = sequence(count, (i) => ({ i: 2 * i, j: 2 * i + 1, rest: 1, compliance: 1 / 3600 }))
  const force: Load<'N'>[] = state.map(() => ({ unit: 'N', value: fixed }))
  let result: ReturnType<typeof dynamics.step>, motors: ReturnType<typeof controller.pd>[]
  const drive = (t: number, i: number) =>
    i === 0 ? [0.5, -0.5] : [unit(t, i) - 0.5, unit(t, i + drives) - 0.5]
  return {
    tick(t) {
      motors = sequence(drives, (i) => {
        const [e, v] = drive(t, i)
        return controller.pd(e, v, 10, 2, 3)
      })
      for (let i = 0; i < count; i++)
        force[i * 2 + 1] = { unit: 'N', value: [t === 0 ? 0 : motors[i % drives].torque, 0, 0] }
      result = dynamics.step(state, force, constraints, 1 / hz, 1, 2)
      state = result.points
    },
    restore() {
      state = structuredClone(state)
    },
    audit(t) {
      let error = 0
      for (const [i, m] of motors.entries()) {
        const [e, v] = drive(t, i),
          demand = 10 * e + 2 * v
        if (m.torque !== Math.min(3, Math.max(-3, demand)) || m.saturation !== demand - m.torque)
          throw Error('motor')
      }
      if (result.lambda.length !== count || state.length !== 2 * count || result.hits.length)
        throw Error('links')
      for (let i = 0; i < count; i++) {
        const a = state[2 * i],
          b = state[2 * i + 1],
          l = result.lambda[i]
        if (a.position[0] !== 0 || b.position[1] !== 2 * i || !Number.isFinite(b.velocity[0]))
          throw Error('anchor')
        error = Math.max(error, Math.abs(b.position[0] - 1 + l), t === 0 ? Math.abs(l + 0.1) : 0)
      }
      if (!(error < 1e-12)) throw Error('projection error ' + error)
      return { digest: hash(JSON.stringify([state, result.lambda, motors])), error }
    },
  }
}

export function workload(name: Scenario) {
  if (name === 'D2') return spiders(...inputs.D2)
  if (name === 'D3') return ranking(...inputs.D3)
  return links(...inputs.D5)
}
