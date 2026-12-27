// Compare output digests from two independent module roots under the same Node runtime.
// This checks the solver results and ranking order without taking benchmark samples.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { skeleton } from '@everlight/articulation'
import { pose } from '@everlight/pose'
import { kinematics } from '@everlight/kinematics'
import { constraint } from 'everlight-engine/constraints'
import { solver } from 'everlight-engine/solver'
import { dynamics } from '@everlight/dynamics'
import { motionSearch, motionDatabase } from '@everlight/motion-search'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const expectedRoot = resolve(process.argv[2] ?? '.', 'packages') + '/'
for (const id of [
  '@everlight/kinematics',
  '@everlight/motion-search',
  '@everlight/dynamics',
  'everlight-engine/solver',
  '@everlight/pose',
  '@everlight/articulation',
  'everlight-engine/constraints',
]) {
  const path = fileURLToPath(import.meta.resolve(id))
  assert(path.startsWith(expectedRoot), id + ' resolved outside ' + expectedRoot)
}
const state = new Map()
let seed = 37
const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x100000000
const list = (n, f) => Array.from({ length: n }, (_, i) => f(i))
function write(name, value) {
  const entry = state.get(name) ?? { hash: createHash('sha256'), count: 0 }
  entry.hash.update(
    JSON.stringify(value, (_k, x) => {
      if (typeof x === 'number' && (!Number.isFinite(x) || Object.is(x, -0)))
        return Object.is(x, -0) ? '-0' : String(x)
      return x
    }) + '\n',
  )
  entry.count++
  state.set(name, entry)
}
for (const n of [2, 3, 4, 6]) {
  const keys = list(n, (i) => 'j' + i)
  const local = pose.rest(
    skeleton.define('arm', [
      skeleton.joint('anchor', null, { translation: [1, 0, 0] }),
      ...keys.map((key, i) =>
        skeleton.joint(key, i ? keys[i - 1] : 'anchor', { translation: i ? [1, 0, 0] : [0, 0, 0] }),
      ),
    ]),
  )
  const methods = [
    solver.ccd(),
    solver.fabrik(),
    ...(n < 4 ? [solver.analytical(n === 2 ? 'oneBone' : 'twoBone')] : []),
  ]
  for (let i = 0; i < 45; i++) {
    const goal =
      i === 0
        ? [0.7, 0, 0]
        : i === 1
          ? [n + 2, 0, 0]
          : [1 + 4 * rand() - 2, 4 * rand() - 2, 4 * rand() - 2]
    for (const method of methods) {
      const problem = kinematics.chain(keys, [
        constraint.hard(constraint.position('goal', keys.at(-1), goal)),
      ])
      const r = solver.solve(method, solver.initial(local, problem))
      write(method.model ?? method.kind, [
        r.status,
        r.publishable,
        r.active,
        r.iterations,
        r.cost,
        r.value.locals,
        pose.forward(r.value).globals,
      ])
    }
  }
}
for (let n = 0; n < 64; n++) {
  const points = list(10, (i) => ({
    inverseMass: i === 0 ? 0 : rand(),
    position: [i, rand(), rand()],
    velocity: [rand(), rand(), rand()],
  }))
  const forces = points.map(() => ({ value: [0, -rand() * 12, rand()], unit: 'N' }))
  const links = list(9, (i) => ({ i, j: i + 1, rest: 1 + rand(), compliance: rand() * 0.0001 }))
  write('distance', dynamics.step(points, forces, links, 1 / 60, 1 + (n % 4), 1 + (n % 8)))
}
for (const n of [1, 2, 5, 16]) {
  const v = () => list(n, () => Math.floor(rand() * 8) - 4)
  const stats = {
    revision: 'a',
    mean: v(),
    scale: v().map((x) => Math.abs(x) + 0.5),
    weights: v().map((x, i) => (i ? Math.abs(x) : 1)),
  }
  const rows = list(121, (i) => ({
    id: 'move' + i,
    vector: v(),
    contacts: i % 4 ? ['x', 'y'] : [],
    tags: i % 3 ? ['s'] : [],
  }))
  for (const method of ['linear', 'kd-tree']) {
    const index = motionDatabase.index(stats, rows, method)
    for (let i = 0; i < 40; i++) {
      const q = {
        revision: 'a',
        vector: v(),
        required: i % 2 ? ['y'] : [],
        forbiddenTags: i % 3 ? [] : ['s'],
        switchCost: rand(),
        current: 'move' + i,
      }
      write(method, [
        motionSearch.rank(index, q),
        motionSearch.search(index, q, 5, 17),
        motionSearch.search(index, q, 5),
      ])
    }
  }
}
for (const [name, { count, hash }] of state) console.log(name, count, hash.digest('hex'))
