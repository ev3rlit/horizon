import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { submissions } from '../../submissions.js'
import { assessClaims, plan, requirements, solutionFile } from '../tasks.js'
import { diagnose, solutionT1 } from '../render.mts'
import { meter, windowTokens } from './codex.mts'
import { cli, parse, prompt, workspace } from './actions.mts'
import { eventsOf, nextTrial, summarize } from './report.mts'
import { recorder, reconstruct, runSession, type Event } from './session.mts'
import type { Release } from './release.mts'

const id = (letter: string) => 'sha256:' + letter.repeat(64)
const schedule = plan('test', { A: id('a'), B: id('b'), C: id('c') }, id('d'))
const slots = schedule.attempts

// Characterize the 03 grader without feeding these cases to any participant.
test('04A controls distinguish extra schema keys, additional references and unknown support', async () => {
  const errors = await diagnose({ ...solutionT1, limits: ['not measured'] })
  assert.match(errors.join(' '), /Unrecognized key: "limits"/)
  for (const [task, extra] of [
    ['T2', 'examples/rendering/water/stage.ts#waterScene'],
    ['T3', 'solution/pad.ts#Actor'],
  ] as const) {
    const expected = requirements(task)
    const rows = structuredClone(expected)
    assert.equal(assessClaims(expected, rows).errors, 0)
    rows[0].refs.push(extra)
    const withExtra = assessClaims(expected, rows)
    assert.equal(withExtra.errors, 1)
    assert.equal(withExtra.missing.length, 1)
    rows[0].refs.pop()
    rows[0].value = 'unknown'
    const unknown = assessClaims(expected, rows)
    assert.equal(unknown.errors, 0)
    assert.deepEqual(unknown.missing, withExtra.missing)
  }
})
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'host-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const space = submissions(join(dir, 'objects'), new Map(), solutionFile)
  const copy = { root: dir, files: { 'readme.md': 'public' } }
  writeFileSync(join(dir, 'readme.md'), 'public')
  const spec = { schedule, builds: [] }
  writeFileSync(join(dir, 'plan.json'), JSON.stringify(spec))
  return {
    dir,
    space,
    copy,
    input: { spec, copies: { A: copy, B: copy, C: copy } } as unknown as Release,
  }
}
const settings = {
  model: schedule.model,
  effort: schedule.reasoning,
  auth: 'fixture',
  web: false,
  tools: false,
  retries: 0,
  usage: 'none',
}
const mock = (reply: () => string | null) => ({
  settings,
  close: () => {},
  quota: async () => {},
  sample: async () => ({ text: reply(), inputTokens: 320, cachedInputTokens: 120, outputTokens: 47 }),
})

test('the budget reserves before dispatch, counts cached input once and stops on missing usage', () => {
  const b = meter()
  assert.equal(b.reserve().reserved, windowTokens)
  assert.throws(() => b.reserve())
  assert.deepEqual(b.settle({ inputTokens: 500000, cachedInputTokens: 480000, outputTokens: 100000 }), {
    input: 20000,
    cached: 480000,
    output: 100000,
  })
  b.reserve()
  b.settle({ inputTokens: 600000, cachedInputTokens: null, outputTokens: 0 })
  assert.equal(b.total(), 1200000)
  assert.throws(() => b.reserve())
  const late = meter()
  late.reserve()
  assert.throws(() => late.settle({ inputTokens: null, outputTokens: 1000 }))
  assert.equal(late.total(), null)
  assert.equal(late.available(), false)
})
test('actual capture, missed periods, same-time final, active writers and deadline', (t) => {
  const { space } = setup(t)
  let at = 119999
  const events: Event[] = [
    { kind: 'start', base: space.base, start: 'test', atMs: 0, trial: slots[0], settings },
  ]
  const host = recorder(
    space,
    () => at,
    (e) => events.push(e),
  )
  assert.equal(host.capture(), undefined)
  at = 120013
  host.capture()
  const writer = space.writer()
  at = 240003
  host.capture()
  writer.edit('solution/claims.json', '{}')
  writer.close()
  at = 480005
  host.capture()
  host.capture(true)
  events.push({ kind: 'end', atMs: at, reason: 'finished', total: 0, error: null })
  const result = reconstruct(events)
  assert.deepEqual(
    result.samples.map((s) => [s.dueMs, s.atMs, s.state, s.final]),
    [
      [120000, 120013, 'sealed', false],
      [240000, 240003, 'gap', false],
      [360000, 480005, 'gap', false],
      [480000, 480005, 'sealed', true],
    ],
  )
  at = 900000
  assert.equal(host.capture(true), undefined)
})
test('attempt slots are stable, only infrastructure can retry, including after restart', () => {
  const first = nextTrial(slots, [])!
  const rows: Parameters<typeof nextTrial>[1] = [{ trial: first, reason: 'infraError' }]
  const retry = nextTrial(slots, rows)!
  assert.equal(retry.retryOf, first.attemptId)
  rows.push({ trial: retry, reason: 'timeout' })
  assert.deepEqual(nextTrial(slots, rows), slots[1])
  rows.push({ trial: slots[1], reason: 'infraError' })
  rows.push({ trial: nextTrial(slots, rows)!, reason: 'infraError' })
  assert.deepEqual(nextTrial(slots, rows), slots[2])
  for (const trial of slots.slice(2)) rows.push({ trial, reason: 'finished' })
  assert.equal(rows.length, 20)
  assert.equal(nextTrial(slots, rows), null)
})
test('only public paths and in-memory writes, no settings, bypasses or solution by example', async (t) => {
  const { space, copy } = setup(t)
  const tools = workspace('T2', copy, space)
  const observe = (op: 'read' | 'write', path: string) =>
    tools.observe({ op, path, text: 'ignored' }, 3000)
  assert.match((await observe('read', '../judge.mts')).response, /No such/)
  assert.match((await observe('read', 'readme.md')).response, /public/)
  for (const path of [
    '../a.ts',
    'packages/engine/src/a.ts',
    'solution/a.js',
    'solution/../a.ts',
    'solution/config.json',
  ])
    assert.match((await observe('write', path)).response, /Invalid solution/)
  assert.equal((await observe('write', 'solution/a.ts')).response, 'written')
  assert.match((await observe('read', 'solution/a.ts')).response, /ignored/)
  assert.throws(() => cli(copy, ['describe', 'api', 'x', '--project', '/tmp'], 3000))
  assert.throws(() => cli(copy, ['run', 'game'], 3000))
  const text = prompt('T1', [], 10, 0)
  assert.doesNotMatch(
    text,
    /waterScene|render\.ambiguousOrder|rendering\/water|examples\/passage|find guide/,
  )
  assert.deepEqual(parse(null), [])
  assert.deepEqual(parse('{"actions":[{"op":"shell","path":"pwd"}]}'), [])
})
test('normal final, immutable replay, repeated bundle and corrupted observation detection', async (t) => {
  const { dir, copy, input } = setup(t)
  const signal = new AbortController().signal
  const agent = mock(() =>
    JSON.stringify({
      actions: [
        { op: 'read', path: 'readme.md' },
        { op: 'write', path: 'solution/claims.json', text: '{}' },
        { op: 'finish' },
      ],
    }),
  )
  await runSession(dir, slots[0], copy, agent, signal)
  const file = join(dir, slots[0].attemptId + '.jsonl')
  const events = eventsOf(file)
  const snap = events.find((e) => e.kind === 'capture')
  assert.ok(snap?.kind === 'capture')
  const log = [
    ...events.slice(0, -2),
    { ...snap, sample: { ...snap.sample, final: false } },
    { ...snap, sample: { ...snap.sample, seq: 2 } },
    events.at(-1),
  ]
  writeFileSync(file, log.map((e) => JSON.stringify(e) + '\n').join(''))
  let graded = 0
  const grade = async () => {
    graded++
    return { errors: [], support: { errors: 0, total: 3, missing: [] } }
  }
  const report = await summarize(dir, input, grade)
  assert.equal(graded, 1)
  assert.equal(report.valid.final, 1)
  assert.equal(report.rows[0].first, slots[0].attemptId + '/1')
  assert.equal(report.rows[0].final, slots[0].attemptId + '/2')
  assert.deepEqual(report.rows[0].tokens, { input: 200, cached: 120, output: 47, total: 367 })
  assert.deepEqual(await summarize(dir, input, undefined), report)
  writeFileSync(file, readFileSync(file, 'utf8').replace('1 public', '1 altered'))
  await assert.rejects(summarize(dir, input, grade))
})
test('budget stop and interrupted dispatch have no final and consume the original ID', async (t) => {
  const { dir, copy, input } = setup(t)
  const agent = mock(() => null)
  agent.sample = async () => ({
    text: null,
    inputTokens: 599000,
    cachedInputTokens: 500000,
    outputTokens: 1000,
  })
  const result = await runSession(dir, slots[0], copy, agent, new AbortController().signal)
  assert.equal(result.reason, 'budget')
  const report = await summarize(dir, input, undefined)
  assert.equal(report.rows[0].final, null)
  assert.equal(report.rows[0].calls, 2)
  assert.equal(report.valid.started, 1)
  assert.equal(report.next?.attemptId, slots[1].attemptId)
  const path = join(dir, slots[0].attemptId + '.jsonl')
  const partial = readFileSync(path, 'utf8').split('\n').slice(0, 2).join('\n') + '\n'
  writeFileSync(path, partial)
  assert.throws(() => eventsOf(path))
  const restored = await summarize(dir, input, undefined, { recover: true })
  assert.equal(restored.rows[0].tokens, null)
  assert.equal(restored.rows[0].reason, 'infraError')
  assert.equal(restored.next?.retryOf, slots[0].attemptId)
  assert.equal(readFileSync(path, 'utf8'), partial)
  assert.deepEqual(await summarize(dir, input, undefined), restored)
})

test('a full scripted schedule consumes 18 slots exactly and can be scored again without a model', async (t) => {
  const { dir, copy, input } = setup(t)
  const agent = mock(() => JSON.stringify({ actions: [{ op: 'finish' }] }))
  const signal = new AbortController().signal
  for (const trial of slots) await runSession(dir, trial, copy, agent, signal)
  const report = await summarize(dir, input, async () => ({
    errors: ['missing'],
    support: { total: 0, missing: ['required'], errors: 0 },
  }))
  assert.equal(report.complete, true)
  assert.equal(report.valid.started, 18)
  assert.equal(report.valid.final, 0)
  assert.equal(report.unique, 9)
  assert.equal(report.next, null)
  assert.deepEqual(await summarize(dir, input, undefined), report)
})
