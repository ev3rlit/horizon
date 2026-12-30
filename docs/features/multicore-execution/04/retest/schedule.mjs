// One fixed campaign. A row in the schedule grants no permission to run by
// itself. Replay the ordered observations through route() before each start.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { sha, matrix } from '../verify.mjs'
import { plan, control, decision, budget } from '../../02/measurement/model.mjs'

export { plan }
export const here = import.meta.dirname
export const archive = resolve(here, '..')
export const root = resolve(archive, '../../../..')
export const work = join(root, 'dist/multicore-04/retest')
export const data = join(here, 'data')
export const registration = join(here, 'registration.json')
export const read = (file) => JSON.parse(readFileSync(file))
export const hash = (file) => sha(readFileSync(file))
export const baseline = read(join(archive, '../03/baseline.json'))
export const build = read(join(archive, 'campaigns.json')).B3
export const node = plan.conditions.filter((c) => c.host === 'node')
export const find = (id) => {
  const c = plan.conditions.find((c) => c.id === id)
  assert(c, 'unregistered ' + id)
  return c
}
export const details = (id) => matrix(find(id).host).get(id)
export const seed = 'c9e1ceac7983da2117dd55328b0718e5'
export const isControl = (role) => role === 'AA' || role === 'BB'
export const actual = (slot, label) => (isControl(slot.role) ? slot.role[0] : label)
export const tag = (id, role) => id + '/' + role
export const productMetric = (slot) => find(slot.id).metric
const { statistics: s, limits: l } = plan
const small = node.filter((c) => !c.requires)
const large = node.filter((c) => c.requires)
const phaseRows = (cs, role) =>
  cs.flatMap((c) =>
    (role ? [role] : c.controls.map((side) => side + side)).map((key) => ({ id: c.id, role: key })),
  )
export function schedule(key = seed) {
  const slots = []
  // A separate deterministic coin per block, separate keys to shuffle each round.
  const draw = (domain, roundId, c) => sha([key, domain, roundId, c.id, c.role].join('/'))
  function round(stage, list, n) {
    for (let block = 1; block <= n; block++) {
      const roundId = stage + '/' + block
      const orderKey = (c) => draw('shuffle', roundId, c)
      for (const row of list.toSorted((a, b) =>
        orderKey(a) < orderKey(b) ? -1 : orderKey(a) > orderKey(b) ? 1 : 0,
      )) {
        const first = parseInt(draw('order', roundId, row)[0], 16) % 2
        for (let j = 0; j < 2; j++) {
          const order = s.orders[first ^ j]
          slots.push({ no: slots.length + 1, stage, ...row, block, order })
        }
      }
    }
  }
  round('P0', phaseRows(small), s.controlsPerOrder)
  round('P1', phaseRows(large), s.controlsPerOrder)
  round('P1', phaseRows(large, 'AB'), s.comparisonPerOrder)
  round('P2', phaseRows(small, 'AB'), s.comparisonPerOrder)
  round('P3', phaseRows(node, 'trace'), l.node.tracePairs / 2)
  assert.equal(slots.length, l.node.maxNew)
  for (const c of node) assert.equal(slots.filter((x) => x.id === c.id).length, budget(c, 0).added)
  return slots
}
export const slots = schedule()
export const keyOf = (slot) => tag(slot.id, slot.role)
const ready = (id, states) =>
  find(id).controls.every((side) => states[tag(id, side + side)] === 'stable')
export function permitted(slot, states, groups) {
  const { role, id } = slot
  const c = find(id)
  if (c.requires && !c.requires.every((prereq) => ready(prereq, states))) return false
  if (isControl(role)) return !['unstable', 'stable'].includes(states[keyOf(slot)])
  if (!ready(id, states)) return false
  if (role === 'AB') return !states[keyOf(slot)] || states[keyOf(slot)] === 'continue'
  assert.equal(role, 'trace')
  const product = tag(id, 'AB')
  return (
    ['miss', 'inconclusive'].includes(states[product]) &&
    groups[product].every((r) => r.health === 'clear')
  )
}
// Each complete block updates the gates. Never check a statistic mid-block.
// Closed, unstable and ineligible streams are skipped, never rescheduled.
export function route(rows) {
  const states = {},
    groups = {}
  let i = 0
  for (let j = 0; j < slots.length; j += 2) {
    const slot = slots[j],
      key = keyOf(slot)
    if (!permitted(slot, states, groups)) continue
    const group = (groups[key] ??= [])
    for (let k = 0; k < 2; k++) {
      const next = slots[j + k]
      if (i === rows.length) return { next, partial: k === 1, states, groups }
      const row = rows[i++]
      assert.equal(row.no, next.no, 'gap, duplicate or ineligible pair')
      assert.equal(row.block, next.block)
      assert.equal(row.order, next.order)
      group.push(row)
    }
    states[key] = isControl(slot.role)
      ? control(group)
      : slot.role === 'AB'
        ? decision(productMetric(slot), group).status
        : 'recorded'
  }
  assert.equal(i, rows.length, 'outside registered schedule')
  return { next: null, partial: false, states, groups }
}
export const knownHistory = () => {
  const rows = readFileSync(join(archive, 'followup/tables/ledger.tsv'), 'utf8')
    .trimEnd()
    .split('\n')
    .slice(1)
  assert.equal(rows.length, plan.conditions.length)
  return Object.fromEntries(
    rows.map((line) => {
      const [host, id, stage, status, reason, , , total] = line.split('\t')
      assert.equal(host, find(id).host)
      return [id, { stage, status, reason, prior: Number(total) }]
    }),
  )
}
export function sources() {
  for (const [name, digest] of Object.entries(plan.pinned))
    assert.equal(hash(join(archive, name)), digest, name)
  const files = [
    '../../02/measurement/plan.json',
    '../../02/measurement/model.mjs',
    '../../02/measurement/limits.tsv',
    '../../03/baseline.json',
    '../conditions.mjs',
    '../identity.mjs',
    '../verify.mjs',
    '../traces.mjs',
    '../build.mjs',
    '../campaign.mjs',
    '../followup/bundles.json',
    '../followup/prepare.mjs',
    '../followup/study.mjs',
    '../followup/evidence.mjs',
    '../followup/data/clock.json.gz',
    'schedule.mjs',
    'prepare.mjs',
    'environment.mjs',
    'journal.mjs',
    'evidence.mjs',
    'measure.mjs',
    'replay.mjs',
  ]
  return Object.fromEntries(files.map((f) => [f, hash(join(here, f))]))
}
export function registered() {
  const doc = read(registration)
  assert.equal(doc.version, 2)
  assert.equal(doc.seed, seed)
  assert.deepEqual(doc.sources, sources())
  assert.deepEqual(doc.slots, slots)
  assert.deepEqual(doc.history, knownHistory())
  assert.equal(doc.web.guard, null)
  assert.equal(doc.web.minimumNs, 5000)
  return doc
}
