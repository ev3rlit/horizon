import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileGameResult, referenceReport } from '../packages/engine/src/composition/index.js'
import { languageTools } from '../packages/engine/src/language/index.js'
import { parse } from 'yaml'

const service = languageTools()
test('a .model suffix distinguishes untagged games from incomplete and tagged 3D models', () => {
  const diagnostics = (value: object) =>
    service.diagnostics({ name: 'example.model.json', format: 'json', text: JSON.stringify(value) })
  const game = { version: 1, entities: [], systems: [] }
  assert.deepEqual(diagnostics(game), [])
  assert.deepEqual(diagnostics({ ...game, systems: false })[0].path, ['systems'])
  const shape = { version: 1, unit: 'm', angle: 'rad', parts: [] }
  assert.ok(diagnostics(shape).some((issue) => issue.path[0] === 'kind'))
  assert.ok(diagnostics({ ...game, kind: 'model3d' }).some((issue) => issue.path[0] === 'parts'))
})

for (const format of ['json', 'yaml'] as const) {
  const name = 'encounter.' + (format === 'json' ? 'game.json' : 'model.yaml')
  const text = readFileSync('docs/features/entity-modeling-language/examples/character/' + name, 'utf8')
  const doc = { name, text, format }
  test(
    format + ' · follow a nested field from a rule and an individual override to one shared definition',
    () => {
      assert.deepEqual(service.diagnostics(doc), [])
      const target = (at: number) => {
        assert.ok(at >= 0)
        const found = service.definitions(doc, at + 1)
        assert.ok(found.ok, JSON.stringify(found))
        assert.equal(found.value.length, 1)
        const { path, start, end } = found.value[0]
        return { path, name: text.slice(start, end).replaceAll('"', '') }
      }
      const field = { name: 'current', path: ['types', 'Health', 'fields', 'current'] }
      const last = text.lastIndexOf('current')
      assert.deepEqual(target(last), field)
      assert.deepEqual(target(text.indexOf('current', text.indexOf('Rowan'))), field)
      assert.deepEqual(target(text.indexOf('Elite', text.indexOf('Rowan'))), {
        name: 'Elite',
        path: ['templates', 'Elite'],
      })
      const proposal = service.complete(
        { ...doc, text: text.slice(0, last) + 'cur' + text.slice(last + 7) },
        last + 3,
      )
      assert.ok(proposal.ok && proposal.value.some((item) => item.label === 'current'))
    },
  )
  test(
    format +
      ' · the compiler and language diagnostics select the bad path token, including a shared system',
    () => {
      const at = text.indexOf('current', text.lastIndexOf('Damaged'))
      const broken = text.slice(0, at) + 'curent' + text.slice(at + 7)
      const result = compileGameResult(parse(broken))
      assert.ok(!result.ok)
      assert.deepEqual(result.error.path.slice(-2), ['path', 0])
      assert.equal(referenceReport(result.error)?.sites[0].affected, 3)
      const locations = service.diagnostics({ ...doc, text: broken })
      assert.equal(locations.length, 1)
      assert.deepEqual(locations[0].source, result.error.path)
      assert.equal(locations[0].match, 'exact')
      assert.equal(
        broken.slice(locations[0].start.offset, locations[0].end.offset).replaceAll('"', ''),
        'curent',
      )
    },
  )
}
