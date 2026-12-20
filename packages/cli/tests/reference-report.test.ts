import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import { declarationSource, diagnosticLimit, diagnosticPage } from '../../../src/engine/authoring.js'
import {
  compileGameResult,
  component,
  derive,
  emit,
  entity,
  event,
  game,
  increment,
  matching,
  ref,
  referenceReport,
  related,
  relation,
  system,
  when,
  type Game,
} from '../../../src/engine/composition/index.js'
import { languageTools } from '../../../src/engine/language/index.js'
import { responseSchema } from '../src/index.js'
import { cli, processRun } from './process.js'

const compile = ['compile', 'game', '--stdin']
const diagnose = ['diagnose', 'source', '--stdin']
const explain = ['explain', 'error', '--stdin']
const json = JSON.stringify
const missing = game(entity('Mill', derive('need', ref('grain')), derive('pending', ref('orders'))))
function failure(model: Game) {
  const result = compileGameResult(model)
  assert.ok(!result.ok)
  const report = referenceReport(result.error)
  assert.ok(report)
  return { error: result.error, report }
}
test('multiple broken references survive JSON and YAML, with one root and reference paths that can be followed', () => {
  const { error, report } = failure(missing)
  for (const [format, text] of [
    ['json', json(missing)],
    ['yaml', '\uFEFF# 🌾 제분소\r\n' + stringify(missing).replaceAll('\n', '\r\n')],
  ] as const) {
    const failed = cli(compile, 1, text)
    assert.deepEqual(failed.error, error)
    assert.deepEqual(failed.locations, declarationSource(text, format, '-').diagnose(error))
    assert.deepEqual(responseSchema.parse(failed), failed)
    assert.deepEqual(
      failed.locations.map((l: { reference: unknown }) => l.reference),
      report.sites,
    )
    const direct = languageTools().diagnostics({ text, format, name: '-' })
    assert.deepEqual(cli(diagnose, 0, text).value, { valid: false, diagnostics: direct })
    const saved = cli(explain, 0, format === 'json' ? json(failed) : stringify(failed)).value
    assert.deepEqual(saved.locations, failed.locations)
    assert.equal(saved.diagnostics.length, 1)
    assert.deepEqual(saved.diagnostics[0].references, report)
    assert.equal(saved.diagnostics[0].context.references, undefined)
    assert.equal(saved.truncated, false)
    const token = cli(
      ['inspect', 'source', '--stdin', '--path', json(saved.locations[1].source)],
      0,
      text,
    ).value
    assert.equal(text.slice(token.start.offset, token.end.offset), token.text)
    assert.match(token.text, /orders/)
  }
  const raw = processRun(['validate', 'error', '--stdin', '--pass-through'], json(error))
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout), error)
})

test('a shared writer reports grouped missing and read-only targets and retains an independent relation site', () => {
  const mill = (name: string, store: string) =>
    entity(name, component('batch', 1), relation('silo', store))
  const source = game(
    mill('Red', 'North'),
    mill('Blue', 'South'),
    mill('Gold', 'North'),
    entity('North'),
    entity('South', derive('grain', 10)),
    entity('Yard', relation('gate', 'Gone')),
    system('Supply', matching('batch'), when(event('restock'), increment(related('silo', 'grain'), 1))),
  )
  const { report } = failure(source)
  assert.deepEqual(report.sites.map((x) => x.access).sort(), ['relation', 'write'])
  const writer = report.sites.find((x) => x.access === 'write')!
  assert.equal(writer.affected, 3)
  assert.deepEqual(
    writer.examples.map((e) => [e.reason, e.subject, e.count]),
    [
      ['missing', 'North.grain', 2],
      ['readOnly', 'South.grain', 1],
    ],
  )
  const failed = cli(compile, 1, json(source))
  const out = cli(explain, 0, json(failed.error)).value
  assert.deepEqual(out.diagnostics[0].references, report)
  const human = processRun(compile, json(source))
  assert.equal(human.status, 1)
  assert.equal(human.stdout, '')
  assert.match(human.stderr, /write.*affected=3.*North\.grain.*missing.*2.*South\.grain.*readOnly.*1/)
  assert.match(human.stderr, /relation.*affected=1.*Gone/)
  const legacy = { ...failed.error, context: { ...failed.error.context } }
  delete legacy.context.references
  const single = referenceReport(legacy)
  assert.equal(single?.total, 1)
  assert.deepEqual(cli(explain, 0, json(legacy)).value.diagnostics[0].references, single)
  failed.error.context.references.sites[0].affected = 0
  assert.equal(cli(explain, 0, json(failed.error)).value.diagnostics[0].references, undefined)
  failed.locations[0].reference.affected = 0
  assert.equal(cli(explain, 1, json(failed)).error.code, 'schema.invalid')
})

test('a bounded list distinguishes omitted rows from a survey that stopped early', () => {
  const count = diagnosticLimit + 7
  const model = game(
    ...Array.from({ length: 3 }, (_, i) =>
      entity(
        'Store' + i,
        ...Array.from({ length: Math.min(100, count - 100 * i) }, (_, j) =>
          derive('p' + j, ref('missing')),
        ),
      ),
    ),
  )
  const { report } = failure(model)
  assert.equal(report.complete, true)
  assert.equal(report.omitted, 7)
  const failed = cli(compile, 1, json(model))
  const explained = cli(explain, 0, json(failed)).value
  const { entries, ...summary } = diagnosticPage(failed.locations)
  assert.deepEqual(explained.locations, entries)
  assert.deepEqual(explained.locationSummary, summary)
  assert.deepEqual(explained.diagnostics[0].references, report)
  assert.equal(explained.truncated, true)
  const size = 4096
  const wide = game(
    ...Array.from({ length: size }, (_, i) => entity('Store' + i, component('batch', 1))),
    system(
      'Audit',
      matching('batch'),
      when(event('count'), ...Array.from({ length: 64 }, (_, i) => emit('stock', ref('bin' + i)))),
    ),
  )
  const partial = failure(wide).report
  assert.equal(partial.complete, false)
  assert.equal(partial.omitted, 0)
  const issue = cli(compile, 1, json(wide))
  assert.equal(issue.locations[0].referenceIncomplete, true)
  assert.equal(issue.locations[1].referenceIncomplete, undefined)
  const read = cli(explain, 0, json(issue)).value
  assert.equal(read.locationSummary, undefined)
  assert.equal(read.truncated, true)
  assert.deepEqual(read.diagnostics[0].references, partial)
  assert.ok(partial.sites.every((x) => x.affected === size))
  const plain = processRun(compile, json(wide))
  assert.equal(plain.status, 1)
  assert.match(plain.stderr, /incomplete/)
})
