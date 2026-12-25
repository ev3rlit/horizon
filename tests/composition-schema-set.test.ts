import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { parse, stringify } from 'yaml'
import { issue, err, ok, type Result } from '../packages/engine/src/composition'
import {
  schemaSet,
  schemaSetResult,
  schemaAlias,
  useSchema,
  replaceSchema,
  removeSchema,
  compileSchemas,
  compileSchemasResult,
  standardSchemas,
  standardBindings,
} from '../packages/engine/src/schemas'
import { languageTools } from '../packages/engine/src/language'

const crew = z.strictObject({
  kind: z.literal('ship.crew'),
  captain: z.string(),
  weather: z.enum(['drizzle', 'calm', 'storm']),
})
const cargo = z.strictObject({ crates: z.number().int() })
const inputs = { ...standardBindings, crew, cargo }
const addon = schemaSet('Ships', useSchema('crew', 'ship.crew'), schemaAlias('hold', useSchema('cargo')))
const desk = schemaSet(
  'Deck',
  standardSchemas.ir,
  addon,
  removeSchema('emission'),
  replaceSchema(schemaAlias('hold', useSchema('crew'))),
)
function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
test('every configured schema has a checked-in counterpart and a stable name for unresolved documents', () => {
  const expected = Object.keys(standardBindings).sort()
  assert.deepEqual(standardSchemas.entries.map((s) => s.id).sort(), expected)
  for (const id of expected) {
    const schema = value(standardSchemas.json(id))
    assert.deepEqual(schema, JSON.parse(readFileSync('docs/schemas/' + id + '.schema.json', 'utf8')))
    assert.deepEqual(JSON.parse(JSON.stringify(schema)), schema)
    assert.equal(standardSchemas.match(undefined, 'file:///work/example.' + id + '.yml')?.id, id)
    assert.equal(standardSchemas.match(undefined, '/work/foo.' + id + '.backup/other.yaml'), undefined)
    assert.equal(Object.isFrozen(schema), true)
    assert.equal(value(standardSchemas.json(id)), schema)
  }
  assert.equal(standardSchemas.match('everlight.room', 'other.music.yaml')?.id, 'room')
  assert.equal(standardSchemas.match('scalarField', 'untitled')?.id, 'field')
  assert.equal(standardSchemas.match('verticalBody', 'untitled')?.id, 'motion')
  assert.equal(standardSchemas.match('game.failures', 'untitled')?.id, 'failures')
  assert.equal(standardSchemas.match(undefined, 'deck.music.xlsx'), undefined)
  assert.equal(standardSchemas.match('toString', 'constructor'), undefined)
})
for (const format of ['json', 'yaml'] as const) {
  test(
    format +
      ' · composed schema sets support aliases, removals and substitutions without copying validators into the document',
    () => {
      const copy = format === 'yaml' ? parse(stringify(desk)) : JSON.parse(JSON.stringify(desk))
      const linked = value(compileSchemasResult(copy, inputs))
      assert.equal(linked.match('ship.crew', 'first.json')?.id, 'crew')
      assert.equal(linked.match(undefined, 'untitled:deck.hold.yaml')?.key, 'crew')
      assert.equal(linked.match(undefined, 'ship.emission.json'), undefined)
      assert.equal(standardSchemas.match(undefined, 'ship.emission.json')?.id, 'emission')
      assert.equal(linked.validator('hold'), crew)
      assert.deepEqual(value(linked.json('hold')), crew.toJSONSchema({ io: 'input' }))
      assert.deepEqual(linked.entries.at(-1)?.source, ['parts', 3, 'entry'])
      assert.deepEqual(linked.steps.at(-1)?.previous, ['parts', 1, 'parts', 1])
      assert.deepEqual(linked.ir, copy)
      copy.parts.splice(0)
      assert.equal(linked.ir.parts.length, 4)
      assert.equal(Object.isFrozen(crew), false)
      const tools = languageTools({ schemas: linked })
      const write = (input: unknown) => (format === 'json' ? JSON.stringify(input) : stringify(input))
      const valid = { captain: 'Lea', weather: 'calm', kind: 'ship.crew' }
      const source = { name: 'ship.hold.' + format, text: write(valid), format }
      assert.deepEqual(tools.diagnostics(source), [])
      const wrong = { ...source, text: write({ ...valid, weather: 'rain' }) }
      assert.deepEqual(tools.diagnostics(wrong)[0].path, ['weather'])
      const at = wrong.text.indexOf('rain')
      const complete = { ...wrong, text: wrong.text.replace('rain', 's') }
      assert.deepEqual(
        value(tools.complete(complete, at + 1)).map((s) => s.label),
        ['storm'],
      )
      assert.ok(languageTools().diagnostics(source).length > 0)
    },
  )
}

test('schema conflicts, incompatible bindings and unsupported exports preserve the declaration path', () => {
  const bad = (source: unknown, code: string, path: (string | number)[]) => {
    const result = compileSchemasResult(source, inputs)
    if (result.ok) assert.fail(code)
    assert.equal(result.error.code, code)
    assert.deepEqual(result.error.path, path)
    assert.deepEqual(result.error, JSON.parse(JSON.stringify(result.error)))
    return result.error.context
  }
  bad(schemaSet('Unknown', useSchema('constructor')), 'schemas.binding', ['parts', 0, 'key'])
  bad(schemaSet('Missing', removeSchema('port')), 'schemas.unknown', ['parts', 0, 'id'])
  bad(schemaSet('Duplicate', addon, addon), 'schemas.duplicate', ['parts', 1, 'parts', 0, 'id'])
  const conflict = bad(schemaSet('Clash', addon, useSchema('cargo', 'ship.crew')), 'schemas.tag', [
    'parts',
    1,
    'tags',
    0,
  ])
  assert.deepEqual(conflict.previous, ['parts', 0, 'parts', 0, 'tags', 0])
  bad(schemaSet('Twice', useSchema('crew', 'x', 'x')), 'schemas.tag', ['parts', 0, 'tags', 1])
  const plan = compileSchemas(schemaSet('Bad', useSchema('opaque')), { opaque: z.symbol() })
  const fail = plan.json('opaque')
  assert.ok(!fail.ok)
  assert.equal(fail.error.code, 'schemas.export')
  assert.deepEqual(fail.error.path, ['parts', 0, 'key'])
  assert.ok(fail.error.cause)
  const unknown = standardSchemas.json('inexistent')
  assert.ok(!unknown.ok)
  assert.equal(unknown.error.code, 'schemas.unknown')
  const lost = err(issue('pack.offline', { cause: issue('device.closed') }))
  assert.deepEqual(schemaSetResult('Set', ok(addon), lost), lost)
  assert.deepEqual(schemaSetResult('Set', ok(addon)), ok(schemaSet('Set', addon)))
})

test('only selected host bindings may be visited and a document cannot call accessors', () => {
  let calls = 0
  const bindings = Object.defineProperty({ crew }, 'cargo', {
    get() {
      calls++
      return cargo
    },
  })
  assert.ok(compileSchemasResult(schemaSet('Crew', useSchema('crew')), bindings).ok)
  assert.ok(!compileSchemasResult(addon, bindings).ok)
  const malformed = Object.defineProperty(useSchema('crew'), 'key', {
    get() {
      calls++
      return 'crew'
    },
  })
  const result = compileSchemasResult(schemaSet('Crew', malformed), bindings)
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'declaration.value')
  assert.equal(calls, 0)
})
