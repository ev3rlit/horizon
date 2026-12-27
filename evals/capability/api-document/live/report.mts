import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hashContent } from '../../../../packages/capability/src/hash.js'
import { aggregate, results, store, submissions, type Attempt, type Finding } from '../../submissions.js'
import { limits, solutionFile } from '../tasks.js'
import { reconstruct, type Event } from './session.mts'
import { read, sha, type Release, type Trial } from './release.mts'
import { windowTokens } from './codex.mts'
import type { judge, Verdict } from './judge.mts'

type Row = { trial: Trial; reason: Attempt['reason'] }
export const key = (t: Trial) => [t.condition, t.task, t.repeat].join('-')
export const assessable = (r: Row) => !['infraError', 'cancelled'].includes(r.reason)

export function nextTrial(plan: Trial[], rows: Row[]): Trial | null {
  if (rows.length >= limits.attempts) return null
  const retries = rows.filter((r) => r.trial.retryOf).length
  for (const trial of plan) {
    const prior = rows.filter((r) => key(r.trial) === key(trial))
    if (prior.some(assessable)) continue
    if (!prior.length) return trial
    const last = prior.at(-1)!
    if (last.reason === 'infraError' && retries < limits.retries)
      return {
        ...trial,
        attemptId: trial.attemptId.replace(/-1$/, '-' + (prior.length + 1)),
        retryOf: last.trial.attemptId,
      }
  }
  return null
}

export function eventsOf(path: string, recover = false): Event[] {
  const lines = readFileSync(path, 'utf8').split('\n')
  const receipt = path + '.interrupted.json'
  const tail = lines.pop()
  const events: Event[] = lines.map((line) => JSON.parse(line))
  if (events[0]?.kind !== 'start') throw Error('Missing durable start in ' + path)
  if (tail && !recover && !existsSync(receipt)) throw Error('Truncated event log')
  if (events.at(-1)?.kind !== 'end') {
    if (!recover && !existsSync(receipt)) throw Error('Missing end in ' + path)
    // Never infer a final submission or a consumed token total after a host crash.
    const last = events.at(-1)!
    const end: Event = {
      kind: 'end',
      reason: 'infraError',
      error: 'host interrupted',
      total: null,
      atMs: last.atMs,
    }
    if (!existsSync(receipt))
      writeFileSync(receipt, JSON.stringify(end) + '\n', { flag: 'wx', flush: true })
    assert.deepEqual(read(receipt), end)
    if (last.kind === 'capture') last.sample.final = false
    events.push(end)
  }
  return events
}

function observations(events: Event[], archive: ReturnType<typeof store>, copy: Release['copies']['A']) {
  const queries = events.flatMap((e) =>
    e.kind === 'observation' && e.detail.action.op === 'cli' ? [e.detail] : [],
  )
  const opened = events.flatMap((e) =>
    e.kind === 'observation' && e.detail.accessed ? [e.detail.accessed] : [],
  )
  const first = events.find((e) => e.kind === 'observation' && e.detail.match)
  let spent = 0,
    output = 0,
    calls = 0,
    last = -1,
    pending = false
  let input: number | null = 0,
    cached: number | null = 0
  for (const event of events) {
    assert.ok(event.atMs >= last && Number.isSafeInteger(event.atMs))
    last = event.atMs
    if (event.kind === 'request') {
      assert.ok(!pending)
      assert.deepEqual(event.reservation, { spent, reserved: windowTokens, cap: limits.tokens })
      assert.ok(spent + windowTokens <= limits.tokens)
      assert.ok(archive.get(event.prompt).length > 0)
      calls++
      pending = true
    } else if (event.kind === 'reply') {
      assert.ok(pending && event.total >= spent && event.total <= spent + windowTokens)
      const t = event.tokens
      if (t.input !== null && t.cached !== null)
        assert.equal(event.total - spent, t.input + t.cached + t.output)
      input = input !== null && t.input !== null ? input + t.input : null
      cached = cached !== null && t.cached !== null ? cached + t.cached : null
      output += t.output
      spent = event.total
      pending = false
    } else if (event.kind === 'observation') {
      assert.equal(event.detail.bytes, Buffer.byteLength(event.detail.response))
      if (event.detail.accessed) assert.ok(Object.hasOwn(copy.files, event.detail.accessed))
    } else if (event.kind === 'end' && event.total !== null) {
      assert.ok(!pending)
      assert.equal(event.total, spent)
    }
  }
  const end = events.at(-1)!
  assert.ok(end.kind === 'end')
  return {
    firstExampleMs: first?.atMs ?? null,
    example: first?.kind === 'observation' ? first.detail.match : null,
    queries: queries.length,
    queryBytes: queries.reduce((sum, r) => sum + r.bytes, 0),
    rawQueryBytes: queries.reduce((sum, r) => sum + (r.rawBytes ?? 0), 0),
    reads: opened.length,
    opened: [...new Set(opened)],
    sources: [...new Set(opened.filter((f) => /\.(ts|js|wgsl)$/.test(f)))],
    calls,
    tokens: end.total === null ? null : { input, cached, output, total: spent },
    knownTokens: spent,
    costUsd: null,
    invalid: events.filter((e) => e.kind === 'invalid').length,
    error: end.error,
  }
}

export async function summarize(
  dir: string,
  input: Release,
  grade: typeof judge | undefined,
  options: { recover?: boolean; audit?: boolean } = {},
) {
  const { spec } = input
  assert.deepEqual(read(join(dir, 'plan.json')), spec)
  const archive = store(join(dir, 'objects'))
  const space = submissions(join(dir, 'objects'), new Map(), solutionFile)
  const ledger = join(dir, 'verdicts')
  if (grade) mkdirSync(ledger, { recursive: true })
  const receipts = new Map<string, Verdict>()
  const logs = readdirSync(dir).filter((p) => p.endsWith('.jsonl'))
  const rows: Awaited<ReturnType<typeof score>>[] = []
  const findings: Finding[] = []
  async function score(file: string, trial: Trial) {
    const path = join(dir, file)
    const events = eventsOf(path, options.recover)
    const start = events[0]
    assert.ok(start.kind === 'start')
    assert.equal(start.base, space.base)
    assert.deepEqual(start.trial, trial)
    const obs = observations(events, archive, input.copies[trial.condition])
    const attempt = reconstruct(events)
    const { evaluation, task, condition } = trial
    const samples = []
    for (const sample of attempt.samples) {
      if (sample.state !== 'sealed') {
        samples.push({ ...sample, receipt: null })
        continue
      }
      const { bundle } = sample
      const files = space.restore(bundle)
      const id = hashContent([evaluation, bundle])
      const receipt = join(ledger, id.slice(7) + '.json')
      if (!receipts.has(id)) {
        const previous = existsSync(receipt) ? read(receipt) : null
        if (previous) {
          assert.deepEqual([previous.evaluation, previous.bundle], [evaluation, bundle])
          receipts.set(id, JSON.parse(archive.get(previous.code).toString()))
        }
        if (!previous || options.audit) {
          if (!grade) throw Error('Ungraded bundle ' + id)
          const actual = await grade(task, input.copies[condition], files)
          if (previous) assert.deepEqual(actual, receipts.get(id))
          else {
            const code = archive.json(actual)
            writeFileSync(receipt, JSON.stringify({ evaluation, bundle, code }) + '\n', {
              flag: 'wx',
              flush: true,
            })
            receipts.set(id, actual)
          }
        }
        const verdict = receipts.get(id)!
        for (const requirement of ['behavior', 'support']) {
          const pass =
            requirement === 'behavior'
              ? !verdict.errors.length
              : !verdict.support.errors && !verdict.support.missing.length
          findings.push({
            evaluation,
            bundle,
            requirement,
            status: pass ? 'pass' : 'fail',
            code: read(receipt).code,
          })
        }
      }
      samples.push({ ...sample, receipt: id, ...receipts.get(id)! })
    }
    const checks = ['behavior', 'support']
    const overall = results(attempt, evaluation, checks, findings)
    assert.deepEqual(overall, results(attempt, evaluation, checks, [...findings, ...findings].reverse()))
    const behavior = results(attempt, evaluation, ['behavior'], findings)
    const final = samples.find((s) => s.final && overall.final === trial.attemptId + '/' + s.seq)
    return {
      trial,
      reason: attempt.reason,
      endMs: attempt.endMs,
      start: start.start,
      logHash: sha(readFileSync(path)),
      ...obs,
      ...overall,
      behavior: behavior.first,
      behaviorMs: behavior.attqMs,
      finalSupport: final && 'support' in final ? final.support : null,
      failures: final && 'errors' in final ? final.errors : null,
      samples,
    }
  }
  for (let i = 0; i < logs.length; i++) {
    const trial = nextTrial(spec.schedule.attempts, rows)
    assert.ok(
      trial && logs.includes(trial.attemptId + '.jsonl'),
      'Unexpected or missing attempt in fixed schedule',
    )
    rows.push(await score(trial.attemptId + '.jsonl', trial))
  }
  const valid = rows.filter(assessable)
  const missing = spec.schedule.attempts
    .filter((t) => !valid.some((row) => key(t) === key(row.trial)))
    .map(key)
  const totals = spec.builds.map((build) => {
    const selected = valid.filter((r) => r.trial.condition === build.lane)
    const claims = selected.flatMap((r) => (r.finalSupport ? [r.finalSupport] : []))
    return {
      ...build,
      ...aggregate(selected),
      errors: claims.reduce((n, c) => n + c.errors, 0),
      claims: claims.reduce((n, c) => n + c.total, 0),
      missing: claims.reduce((n, c) => n + c.missing.length, 0),
      noFinal: selected.length - claims.length,
      queries: selected.reduce((n, r) => n + r.queries, 0),
      bytes: selected.reduce((n, r) => n + r.queryBytes, 0),
    }
  })
  const retries = rows.filter((r) => r.trial.retryOf).length
  return {
    plan: hashContent(spec),
    complete: !missing.length,
    all: aggregate(rows),
    valid: aggregate(valid),
    missing,
    retries,
    remaining: { starts: limits.attempts - rows.length, retries: limits.retries - retries },
    next: nextTrial(spec.schedule.attempts, rows),
    totals,
    rows,
    findings,
    unique: receipts.size,
  }
}
