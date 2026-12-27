import { readFileSync } from 'node:fs'
import { z } from 'zod'

const tasks = {
  developer: [
    'install',
    'firstGame',
    'observe',
    'action',
    'reward',
    'termination',
    'firstBatch',
    'train4',
    'weightUpdate',
    'reload',
    'difference',
    'change',
    'target',
    'nextReward',
    'rescore',
    'reproduce',
  ],
  player: ['recommend', 'target', 'change', 'difference', 'nextBattle'],
}
const notes = ['help', 'error', 'retry', 'wrongChoice', 'lookup', 'term', 'timeout']
const count = z.int().nonnegative()
const text = z.string().trim().min(1)
const common = {
  id: z.string().regex(/^[A-Z][0-9]{2,5}$/),
  source: z.enum(['participant', 'synthetic', 'author', 'automation', 'absent']),
  elapsedMs: count,
  installWaitMs: count,
  computeWaitMs: count,
  events: z.array(z.strictObject({ atMs: count, kind: text, note: text })),
}
const person = z.discriminatedUnion('role', [
  z.strictObject({
    ...common,
    role: z.literal('developer'),
    scores: z.tuple([z.number(), z.number()]).nullable(),
    edits: z.strictObject({ battle: count, transport: count, trainer: count }),
  }),
  z.strictObject({
    ...common,
    role: z.literal('player'),
    duplicateApplications: count,
    originalDamaged: z.boolean(),
  }),
])
const sheet = z.strictObject({
  version: z.literal(1),
  revision: z.string().trim(),
  setup: z.string().trim(),
  rows: z.array(person),
})

// Empty reservations are never human observations. Only the observer can label real data.
export function template() {
  return {
    version: 1,
    revision: '',
    setup: '',
    rows: Object.keys(tasks).flatMap((role) =>
      [1, 2, 3].map((i) => ({
        role,
        id: (role === 'developer' ? 'D' : 'P') + '0' + i,
        source: 'absent',
        elapsedMs: 0,
        installWaitMs: 0,
        computeWaitMs: 0,
        events: [],
        ...(role === 'developer'
          ? { scores: null, edits: { battle: 0, transport: 0, trainer: 0 } }
          : { duplicateApplications: 0, originalDamaged: false }),
      })),
    ),
  }
}

function assess(row, limitMs) {
  const { id, role, elapsedMs, events, installWaitMs, computeWaitMs } = row
  if (!elapsedMs || installWaitMs + computeWaitMs > elapsedMs) throw Error(id + ' invalid time')
  const required = tasks[role]
  const milestones = {}
  let lastSuccess = null,
    previous = 0
  for (const { kind, atMs } of events) {
    if (atMs < previous || atMs > elapsedMs) throw Error(id + ' invalid event order')
    previous = atMs
    if (required.includes(kind)) {
      milestones[kind] ??= atMs
      lastSuccess = kind
    } else if (!notes.includes(kind)) throw Error(id + ' unexpected event ' + kind)
  }
  const missing = required.filter((task) => !Object.hasOwn(milestones, task))
  const occurrences = (kind) => events.filter((e) => e.kind === kind).length
  const assistance = occurrences('help')
  const timeout = elapsedMs > limitMs || occurrences('timeout') > 0
  const violations =
    role === 'developer'
      ? Object.keys(row.edits).filter((area) => row.edits[area] > 0)
      : [
          row.duplicateApplications ? 'duplicateApplications' : null,
          row.originalDamaged ? 'originalDamaged' : null,
        ].filter(Boolean)
  const rescored = role === 'player' || row.scores?.every((value) => value === -1) === true
  const independent = !timeout && !assistance && !missing.length && !violations.length && rescored
  return {
    id,
    independent,
    timeout,
    elapsedMs,
    installWaitMs,
    computeWaitMs,
    milestones,
    lastSuccess,
    missing,
    violations,
    scores: row.scores,
    assistance,
    firstError: events.find((e) => e.kind === 'error') ?? null,
    retries: occurrences('retry'),
    wrongChoices: occurrences('wrongChoice'),
  }
}

function group(rows, source, role) {
  const limitMs = (role === 'developer' ? 45 : 10) * 60000
  const results = rows
    .filter((r) => r.source === source && r.role === role)
    .map((r) => assess(r, limitMs))
  const total = results.length
  if (total > 3) throw Error('Expected at most three ' + role + ' records per cohort')
  const independent = results.filter((r) => r.independent).length
  const clean = results.every((r) => !r.violations.length)
  const status =
    total === 0 ? '미측정' : total < 3 ? '판정 보류' : clean && independent >= 2 ? '통과' : '미달'
  return { status, total, independent, limitMs, results }
}

export function summarize(input) {
  const { version, revision, setup, rows } = sheet.parse(input)
  if (new Set(rows.map((r) => r.id)).size !== rows.length) throw Error('Duplicate participant ID')
  if (rows.some((r) => r.source === 'participant') && (!revision || !setup))
    throw Error('Missing revision or setup')
  const roles = (source) => ({
    developer: group(rows, source, 'developer'),
    player: group(rows, source, 'player'),
  })
  return {
    version,
    revision,
    setup,
    actual: roles('participant'),
    rehearsal: roles('synthetic'),
    excluded: rows
      .filter((r) => !['participant', 'synthetic'].includes(r.source))
      .map(({ id, source }) => ({ id, source })),
  }
}

if (import.meta.main) {
  const [path] = process.argv.slice(2)
  if (!path) throw Error('participants.mjs --template | FILE.json')
  const output = path === '--template' ? template() : summarize(JSON.parse(readFileSync(path, 'utf8')))
  console.log(JSON.stringify(output, null, 2))
}
