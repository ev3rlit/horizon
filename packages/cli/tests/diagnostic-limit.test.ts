import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { compileGameResult, issue } from '../../../src/engine/composition/index.js'
import {
  declarationSource,
  diagnosticPage,
  diagnosticLimit,
  type Diagnostic,
} from '../../../src/engine/authoring.js'
import { responseSchema } from '../src/index.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

function invalid(count: number) {
  const entities = []
  for (let n = 0; n < count; n += 120) {
    entities.push({
      kind: 'entity',
      id: 'Post' + n,
      components: Array.from({ length: Math.min(count - n, 120) }, (_, i) => n + i),
      rules: [],
    })
  }
  return { version: 1, entities, systems: [] }
}
test('a 36000-error declaration remains one bounded response, readable by the SDK, inspector and explain error', async (t) => {
  const source = invalid(36000)
  const text = JSON.stringify(source)
  const direct = compileGameResult(source)
  assert.ok(!direct.ok)
  const doc = declarationSource(text, 'json', '-')
  assert.ok(doc.read().ok)
  const { entries, ...summary } = diagnosticPage(doc.diagnose(direct.error))
  assert.deepEqual(summary, { total: 36000, causes: 0, omitted: 35800 })
  const actual = cli(['validate', 'game', '--stdin'], 1, text)
  assert.deepEqual(actual.error, direct.error)
  assert.deepEqual(actual.locations, entries)
  assert.ok(responseSchema.safeParse(actual).success)
  const report = cli(['explain', 'error', '--stdin'], 0, JSON.stringify(actual)).value
  assert.deepEqual(report.locationSummary, summary)
  assert.equal(report.truncated, true)
  assert.deepEqual(report.locations, entries)
  assert.deepEqual(cli(['validate', 'error', '--stdin'], 0, JSON.stringify(actual)).value, {
    valid: true,
    code: 'schema.invalid',
  })
  const { dir } = await project(t)
  const input = join(dir, 'large.json')
  await writeFile(input, text)
  const reference = processRun([input], undefined, ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(reference.status, 1)
  assert.equal(reference.stderr, '')
  const inspector = JSON.parse(reference.stdout)
  assert.deepEqual(inspector.error, actual.error)
  assert.deepEqual(inspector.issues, actual.error.context.issues)
  assert.deepEqual(
    inspector.locations,
    entries.map((item) => ({ ...item, file: input })),
  )
})

test('diagnosis preserves boundary counts in declaration order with exact source spans and no duplicate omission', () => {
  for (const count of [diagnosticLimit - 1, diagnosticLimit, diagnosticLimit + 1, 243]) {
    const text = JSON.stringify(invalid(count))
    const result = cli(['diagnose', 'source', '--stdin'], 0, text).value
    assert.equal(result.valid, false)
    const page = result.diagnostics as Diagnostic[]
    assert.equal(page.length, Math.min(count, diagnosticLimit))
    assert.deepEqual(
      page.map((d) => text.slice(d.start.offset, d.end.offset)),
      page.map((_, i) => String(i)),
    )
    if (count > diagnosticLimit) {
      assert.deepEqual(result.locationSummary, {
        total: count,
        causes: 0,
        omitted: count - diagnosticLimit,
      })
      assert.equal(page[0].omitted, count - diagnosticLimit)
      assert.ok(page.slice(1).every((d) => d.omitted === undefined))
    } else {
      assert.equal(result.locationSummary, undefined)
      assert.equal(page[0].omitted, undefined)
    }
  }
})

test('a nested failing feature combines validation and display limits without losing cause counts', () => {
  const value = invalid(241)
  const result = compileGameResult(value)
  assert.ok(!result.ok)
  const error = issue('feature.expand', { path: [0], cause: result.error })
  const locations = declarationSource(JSON.stringify([value]), 'json', 'orchard.json').diagnose(error)
  const failure = { protocolVersion: '1', requestId: 'bulk', ok: false, error, locations }
  const { entries, ...summary } = diagnosticPage(locations)
  const report = cli(['explain', 'error', '--stdin'], 0, JSON.stringify(failure)).value
  assert.deepEqual(report.locationSummary, summary)
  assert.deepEqual(summary, { total: 242, causes: 241, omitted: 42 })
  assert.deepEqual(report.locations, entries)
  assert.equal(report.locations[1].omitted, 41)
  assert.equal(report.diagnostics[1].parent, 0)
  assert.equal(report.truncated, true)
})

test('human errors distinguish the selected text preview from details omitted by the engine', () => {
  const text = JSON.stringify(invalid(243))
  const result = processRun(['validate', 'game', '--stdin'], text)
  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr.match(/-:1:/g)?.length, 32)
  assert.match(result.stderr, /32.*243/)
  assert.match(result.stderr, /200.*43/)
  const schema = cli(['get', 'schema', 'source-location']).value
  assert.equal(schema.properties.omitted.type, 'integer')
  assert.ok(!schema.required.includes('omitted'))
})
