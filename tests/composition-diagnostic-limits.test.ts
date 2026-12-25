import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  compileGameResult,
  compileGame,
  cue,
  seconds,
  game,
  asIssue,
  attempt,
  errorSchema,
  EngineFault,
  issue,
} from '../packages/engine/src/composition'
import { declarationSource, diagnosticPage } from '../packages/engine/src/authoring'

function invalid(count: number) {
  const entities = []
  for (let i = 0; count > 0; i++, count -= 120)
    entities.push({
      kind: 'entity',
      id: 'Post' + i,
      components: Array(Math.min(count, 120)).fill(4),
      rules: [],
    })
  return { version: 1, systems: [], entities }
}

test('The error envelope stays valid even when 36000 schema details would exceed the declaration budget', () => {
  const result = compileGameResult(invalid(36000))
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'schema.invalid')
  assert.deepEqual(result.error.path, ['entities', 0, 'components', 0])
  assert.equal(result.error.context.totalIssues, 36000)
  assert.equal(result.error.context.omittedIssues, 35800)
  assert.ok(Array.isArray(result.error.context.issues))
  assert.equal(result.error.context.issues.length, 200)
  assert.deepEqual(errorSchema.parse(JSON.parse(JSON.stringify(result.error))), result.error)
})

test('The first 200 paths retain their original order and UTF-16 spans, with a single count of omitted details', () => {
  for (const count of [1, 200, 201, 241]) {
    const doc = invalid(count)
    const json = JSON.stringify(doc)
    const result = compileGameResult(doc)
    assert.ok(!result.ok)
    const entries = declarationSource(json, 'json').diagnose(result.error)
    const n = Math.min(200, count)
    assert.equal(entries.length, n)
    assert.equal(entries[0].omitted ?? 0, count - n)
    for (const [i, entry] of entries.entries()) {
      assert.deepEqual(entry.path, ['entities', Math.floor(i / 120), 'components', i % 120])
      assert.equal(json.slice(entry.start.offset, entry.end.offset), '4')
      if (i > 0) assert.equal(entry.omitted, undefined)
    }
  }
})

test('Replay schema detail paths are absolute in the options document even with several invalid inputs', () => {
  const plan = compileGame(game())
  const result = plan.tryPrepare({
    inputs: [cue(seconds(1), 'hit', Infinity), cue(seconds(2), 'hit', NaN)],
  })
  assert.ok(!result.ok)
  const text =
    '{"inputs":[{"at":1,"event":"hit","value":"invalid"},{"at":2,"event":"hit","value":"invalid"}]}'
  const details = declarationSource(text, 'json').diagnose(result.error)
  assert.deepEqual(
    details.map((item) => item.source),
    [
      ['inputs', 0, 'value'],
      ['inputs', 1, 'value'],
    ],
  )
})
test('An empty validator error and an exceptional error message cannot throw from attempt', () => {
  const error = asIssue(new z.ZodError([]))
  assert.equal(error.code, 'schema.invalid')
  assert.deepEqual(error.path, [])
  const broken = Object.defineProperty(new Error(), 'message', {
    get() {
      throw Error('unreadable')
    },
  })
  const result = attempt(
    () => {
      throw broken
    },
    'effect',
    'host.failed',
  )
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'host.failed')
  assert.equal(result.error.phase, 'effect')
})

test('A thrown lookalike fault cannot inject invalid data or trigger an accessor during conversion', () => {
  let calls = 0
  const fake = Object.create(EngineFault.prototype)
  const counterfeit = Object.defineProperty(Object.create(EngineFault.prototype), 'data', {
    get() {
      calls++
      return issue('fake.message')
    },
  })
  for (const broken of [
    fake,
    counterfeit,
    Object.assign(Object.create(EngineFault.prototype), { data: { bad: true } }),
  ]) {
    const result = attempt(
      () => {
        throw broken
      },
      'effect',
      'host.failed',
    )
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'host.failed')
    assert.equal(result.error.phase, 'effect')
  }
  assert.equal(calls, 0)
})

test('A parent and a truncated validator cause share one display budget and preserve the full cause count', () => {
  const doc = invalid(241)
  const result = compileGameResult(doc)
  assert.ok(!result.ok)
  const source = declarationSource(JSON.stringify([doc]), 'json')
  const entries = source.diagnose(issue('feature.expand', { path: [0], cause: result.error }))
  const page = diagnosticPage(entries)
  assert.equal(page.total, 242)
  assert.equal(page.causes, 241)
  assert.equal(page.entries.length, 200)
  assert.equal(page.omitted, 42)
  assert.deepEqual(page.entries.at(-1)?.source, [0, 'entities', 1, 'components', 78])
  assert.ok(page.entries.slice(1).every((item) => item.parent === 0))
})

test('A numeric or structured alternative reports fields only when one shape applies. Truncated pages count all fields', () => {
  const step = z.union([z.number(), z.strictObject({ count: z.int(), window: z.number() })])
  const parser = z.strictObject({ samples: z.array(step) })
  const data = { samples: Array.from({ length: 115 }, () => ({ count: 1.5, window: '1' })) }
  const result = attempt(() => parser.parse(data))
  assert.ok(!result.ok)
  assert.deepEqual(result.error.path, ['samples', 0, 'count'])
  assert.equal(result.error.context.totalIssues, 230)
  assert.equal(result.error.context.omittedIssues, 30)
  const text = JSON.stringify(data)
  const page = declarationSource(text, 'json').diagnose(result.error)
  assert.equal(page.length, 200)
  assert.deepEqual(page.at(-1)!.path, ['samples', 99, 'window'])
  assert.equal(text.slice(page[0].start.offset, page[0].end.offset), '1.5')
  assert.equal(text.slice(page[1].start.offset, page[1].end.offset), '"1"')
  const ambiguous = z.union([z.number(), z.object({ a: z.int() }), z.object({ b: z.string() })])
  const unsupported = attempt(() => z.object({ spec: ambiguous }).parse({ spec: {} }))
  assert.ok(!unsupported.ok)
  assert.deepEqual(unsupported.error.path, ['spec'])
})
