/** Produce a portable scorecard without copying prompts, solution code or hidden cases.
 * Reads the persisted artifacts only. No model, sign-in or rendering execution. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hashContent } from '../../../packages/capability/src/hash.js'
import { store, submissions } from '../submissions.js'
import { plan, requirements, solutionFile, type Task } from './tasks.js'
import { solutionT1 } from './render.mts'
import { eventsOf, summarize, assessable } from './live/report.mts'
import { lanes, read, sha, type Release } from './live/release.mts'

const sum = (values: number[]) => values.reduce((n, value) => n + value, 0)

/** Counts describe the evidence supplied for otherwise matching statements.
 * They never change a receipt. Do not interpret them for a failed implementation. */
function answerOf(bytes?: Buffer) {
  if (!bytes) return null
  try {
    return JSON.parse(bytes.toString())
  } catch {
    return null
  }
}
function citations(task: Task, raw: ReturnType<typeof answerOf>) {
  if (!Array.isArray(raw?.claims)) return null
  const result = { exact: 0, additional: 0, other: 0, unknown: 0, unmatched: 0 }
  for (const expected of requirements(task)) {
    const group = raw.claims.filter(
      (c: Record<string, unknown>) =>
        c?.input === expected.input &&
        c.subject === expected.subject &&
        c.predicate === expected.predicate &&
        c.scope === expected.scope,
    )
    const matched = group.filter((c: Record<string, unknown>) => c.value === expected.value)
    if (!matched.length) {
      if (group.some((c: Record<string, unknown>) => c.value === 'unknown')) result.unknown++
      else result.unmatched++
      continue
    }
    const refs = new Set(
      matched.flatMap((c: Record<string, unknown>) => (Array.isArray(c.refs) ? c.refs : [])),
    )
    if (!refs.has(expected.refs[0])) result.other++
    else if (refs.size > 1) result.additional++
    else result.exact++
  }
  return result
}

// Textual comparisons only. Extra keys can prevent the behavior oracle from
// examining these values, so never fold this diagnostic into the official score.
function diagnosticText(raw: ReturnType<typeof answerOf>) {
  if (!raw?.diagnoses) return null
  const keys = Object.entries(solutionT1.diagnoses)
  return {
    items: keys.length,
    codes: keys.filter(([k, d]) => raw.diagnoses[k]?.code === d.code).length,
    subjects: keys.filter(([k, d]) => raw.diagnoses[k]?.subject === d.subject).length,
    extraLimits: Object.hasOwn(raw, 'limits'),
  }
}

export async function scorecard(release: string) {
  const dir = join(release, 'measurements')
  const spec: Release['spec'] = read(join(dir, 'plan.json'))
  for (const file of ['render.mts', 'tasks.ts'])
    assert.equal(
      sha(readFileSync(join(import.meta.dirname, file))),
      spec.runner.source['evals/capability/api-document/' + file],
    )
  const manifest = read(join(release, 'public/manifest.json'))
  const copies = {} as Release['copies']
  const inputs = {} as Record<(typeof lanes)[number], string>
  for (const [i, lane] of lanes.entries()) {
    const { files, digest, condition, surface } = manifest.conditions[i]
    assert.equal(lane, condition)
    assert.equal(sha(JSON.stringify(files)), digest)
    assert.equal(surface, spec.surface)
    inputs[lane] = 'sha256:' + digest
    copies[lane] = { root: join(release, 'public', lane), files }
  }
  assert.deepEqual(
    spec.schedule,
    plan('api-document-04a', inputs, hashContent({ runner: spec.runner, judge: spec.originalJudge })),
  )
  const summary = await summarize(dir, { spec, copies }, undefined)
  const path = join(dir, 'summary.json')
  assert.deepEqual(summary, read(path))
  const proof = read(join(release, 'preflight-04a-' + summary.plan.slice(7) + '.json'))
  assert.equal(proof.fingerprint, summary.plan)
  assert.equal(proof.modelCalls, 0)
  const space = submissions(join(dir, 'objects'), new Map(), solutionFile)
  const archive = store(join(dir, 'objects'))
  const publicStarts = new Set<string>()
  const surface = { prompts: 0, observations: 0, edits: 0 }
  const forbidden =
    /api-document-private-canary|docs\/features\/|evals\/capability|api-document-04a-|solutionT[123]\b|judgeSubmission|\.codex\/(?:auth|config)|\/Users\/|\/private\/|\b[ABC]-T[123]-\d-\d\b/
  const runs = summary.rows.map((r) => {
    const { attemptId, condition, task, repeat, retryOf, evaluation } = r.trial
    const events = eventsOf(join(dir, attemptId + '.jsonl'))
    const start = events[0]
    assert.ok(start.kind === 'start')
    assert.equal(start.settings.model, spec.schedule.model)
    assert.equal(start.settings.effort, spec.schedule.reasoning)
    assert.equal(start.settings.usage, 'included')
    for (const event of events) {
      if (event.kind === 'request') {
        const text = archive.get(event.prompt).toString()
        assert.doesNotMatch(text, forbidden)
        assert.ok(text.includes(JSON.stringify(spec.schedule.tasks[Number(task[1]) - 1])))
        if (event === events[1]) publicStarts.add(sha(text.split('이전 행동과 관측')[0]))
        surface.prompts++
      } else if (event.kind === 'observation') {
        assert.doesNotMatch(event.detail.response, forbidden)
        surface.observations++
        const action = event.detail.action
        if (action.op === 'write' || action.op === 'remove') {
          assert.ok(action.path && solutionFile(action.path))
          surface.edits++
        }
      }
    }
    const commands = events.flatMap((e) =>
      e.kind === 'observation' && e.detail.action.op === 'cli' ? [e.detail.action.args ?? []] : [],
    )
    const resources = commands.map((args) => args[1] ?? args[0] ?? 'other')
    const byResource = Object.fromEntries(
      [...new Set(resources)].sort().map((name) => [name, resources.filter((n) => n === name).length]),
    )
    const responses = events.filter((e) => e.kind === 'reply').length
    const checks = events.flatMap((e) =>
      e.kind === 'observation' && e.detail.action.op === 'test' ? [e.detail.response] : [],
    )
    const selfTests = {
      attempts: checks.length,
      timerErrors: sum(
        checks.map(
          (text) => text.match(/"error":"EngineFault: setTimeout is not defined"/g)?.length ?? 0,
        ),
      ),
    }
    const request = events.findLast((e) => e.kind === 'request')
    const pendingMs = r.calls > responses && request ? r.endMs - request.atMs : null
    const final = r.samples.find((s) => s.final && r.final === attemptId + '/' + s.seq)
    const answer =
      final?.state === 'sealed'
        ? answerOf(space.restore(final.bundle).get('solution/claims.json'))
        : null
    const referenceProfile = task === 'T1' || r.failures?.length === 0 ? citations(task, answer) : null
    return {
      attemptId,
      retryOf,
      condition,
      task,
      repeat,
      evaluation,
      start: r.start,
      logHash: r.logHash,
      reason: r.reason,
      error: r.error,
      endMs: r.endMs,
      firstExampleMs: r.firstExampleMs,
      example: r.example,
      firstBehavior: r.behavior,
      firstBehaviorMs: r.behaviorMs,
      firstPass: r.first,
      firstPassMs: r.attqMs,
      final: r.final,
      finalStatus: r.finalStatus,
      support: r.finalSupport,
      referenceProfile,
      diagnosticText: task === 'T1' ? diagnosticText(answer) : null,
      behaviorFailures: r.failures?.length ?? null,
      captures: r.samples.map((s) => ({
        seq: s.seq,
        dueMs: s.dueMs,
        atMs: s.atMs,
        state: s.state,
        final: s.final,
        bundle: 'bundle' in s ? s.bundle : null,
        receipt: s.receipt,
        behavior: 'errors' in s ? !s.errors.length : null,
        support: 'support' in s ? s.support : null,
      })),
      queries: r.queries,
      byResource,
      selfTests,
      deliveredBytes: r.queryBytes,
      rawBytes: r.rawQueryBytes,
      opened: r.opened,
      sources: r.sources,
      reads: r.reads,
      requests: r.calls,
      responses,
      pendingMs,
      invalidReplies: r.invalid,
      tokens: r.tokens,
      knownTokens: r.knownTokens,
      costUsd: r.costUsd,
    }
  })
  const primary = runs.filter((_, i) => assessable(summary.rows[i]))
  const openedTasks = new Set(runs.filter((r) => r.requests > 0).map((r) => r.task))
  assert.equal(publicStarts.size, openedTasks.size)
  const totals = summary.totals.map((t) => {
    const selected = primary.filter((r) => r.condition === t.lane)
    return {
      ...t,
      exposed: selected.filter((r) => r.firstExampleMs !== null).length,
      behavior: selected.filter((r) => r.firstBehavior !== null).length,
      rawBytes: sum(selected.map((r) => r.rawBytes)),
      sources: sum(selected.map((r) => r.sources.length)),
      tokens: selected.every((r) => r.tokens !== null) ? sum(selected.map((r) => r.knownTokens)) : null,
      repeats: [1, 2].map((repeat) => {
        const subset = selected.filter((r) => r.repeat === repeat)
        return {
          repeat,
          samples: subset.length,
          final: subset.filter((r) => r.finalStatus === 'pass').length,
          errors: sum(subset.map((r) => r.support?.errors ?? 0)),
        }
      }),
    }
  })
  return {
    source: 'artifacts/api-document/v2/measurements',
    plan: summary.plan,
    summaryHash: sha(readFileSync(path)),
    publicInputs: { ...surface, uniqueTaskStarts: publicStarts.size },
    originalJudge: spec.originalJudge,
    judge: spec.schedule.judge,
    model: spec.runner.codex.model,
    effort: spec.runner.codex.effort,
    binary: spec.runner.codex.hash,
    seed: spec.schedule.seed,
    limits: spec.schedule.limits,
    complete: summary.complete,
    missing: summary.missing,
    all: summary.all,
    valid: summary.valid,
    unique: summary.unique,
    retries: summary.retries,
    remaining: summary.remaining,
    requests: sum(runs.map((r) => r.requests)),
    responses: sum(runs.map((r) => r.responses)),
    knownTokens: sum(runs.map((r) => r.knownTokens)),
    costUsd: null,
    totals,
    runs,
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = await scorecard(resolve(process.argv[2] ?? 'artifacts/api-document/v2'))
  process.stdout.write(JSON.stringify(data, null, 2) + '\n')
}
