import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stringify } from 'yaml'
import {
  declarationReader,
  declarationSource,
  declarationWriter,
} from '../packages/engine/src/authoring'
import { err, flatMap, issue, ok, pipe, type Result } from '../packages/engine/src/composition'
import { compileNetwork } from '../packages/engine/src/network'
import { counter } from './network-counter'

function unwrap<T>(result: Result<T>) {
  assert.ok(result.ok, JSON.stringify(result))
  return result.value
}
const writer = declarationWriter('yaml')
const read = declarationReader((x) => x)
test('A shared expression expands at both original paths without aliases and stays composable with failure data', () => {
  const cost = {
    kind: 'multiply',
    left: { kind: 'payload' },
    right: { kind: 'ref', component: 'unitPrice' },
  }
  const rules = [{ cost }, { cost }]
  assert.throws(() => read.yaml(stringify(rules)), /Alias/)
  const error = err(issue('supply.rejected'))
  assert.equal(pipe(error, flatMap(writer)), error)
  for (const format of ['json', 'yaml'] as const) {
    const text = unwrap(pipe(ok(rules), flatMap(declarationWriter(format))))
    const source = declarationSource(text, format)
    const doc = unwrap(source.read())
    assert.deepEqual(doc, rules)
    const ranges = [0, 1].map(
      (i) => source.diagnose(issue('test.location', { path: [i, 'cost', 'right', 'component'] }))[0],
    )
    assert.ok(ranges[0].end.offset < ranges[1].start.offset)
    for (const range of ranges) {
      assert.equal(range.match, 'exact')
      assert.equal(text.slice(range.start.offset, range.end.offset).replaceAll('"', ''), 'unitPrice')
    }
    assert.equal(unwrap(declarationWriter(format)(doc)), text)
  }
  assert.equal(rules[0].cost, rules[1].cost)
})

test('An exported network or existing authored scene can be loaded by the regular strict reader', () => {
  const store = counter()
  const external = declarationReader(compileNetwork)
  const inputs = [
    'works/expedition.clock.yaml',
    'works/expedition.scenario.yaml',
    'examples/studio/worlds/01-boreal.json',
  ]
  for (const format of ['json', 'yaml'] as const) {
    const encode = declarationWriter(format)
    const packed = unwrap(encode(store))
    const loaded = external[format](packed)
    assert.deepEqual(loaded.ir, store)
    const host = loaded.server('demo')
    assert.equal(unwrap(host.join('Ada')).kind, 'snapshot')
    host.dispose()
    for (const path of inputs) {
      const doc = read[path.endsWith('json') ? 'json' : 'yaml'](readFileSync(path, 'utf8'))
      assert.deepEqual(read[format](unwrap(encode(doc))), doc)
    }
  }
})

test('Numeric, Unicode and ambiguous YAML scalars keep their value and type in UTF-8 files', () => {
  const values: unknown[] = [
    'false',
    'true',
    'null',
    '~',
    '-',
    '---',
    '*reference',
    '!unsafe',
    '1e-2',
    '0o012',
    '별빛 🌌',
    'a\n\n',
    'x\r\ny',
    '12:09',
    '0x100',
    '[1, 2]',
    '{}',
    '\ufeffleading',
    { '\ufeffname': '값' },
    '\n---',
    '한글\t#',
    '\u0000hello',
    '\ud800',
    null,
    true,
    false,
    0,
    -0,
    Number.MIN_VALUE,
    Number.MAX_VALUE,
    1e-34,
    1e25,
    {
      '': 'empty',
      '<<': 'shift',
      constructor: 'valid',
      'a\nb': 'key',
      true: false,
      '🌄': ['2024-02-29'],
    },
  ]
  for (const format of ['yaml', 'json'] as const) {
    const encode = declarationWriter(format)
    for (const value of [values, ...values]) {
      const text = unwrap(encode(value))
      assert.deepEqual(read[format](Buffer.from(text).toString('utf8')), value, JSON.stringify(text))
    }
  }
})

test('Serialization rejects executable, missing, cyclic and lossy data at the original path without calling host code', () => {
  let invoked = 0
  const hidden = Object.defineProperty({}, 'access', {
    get() {
      invoked++
      return 1
    },
    enumerable: true,
  })
  const hook = {
    toJSON() {
      invoked++
      return 1
    },
  }
  const loop: unknown[] = []
  loop.push(loop)
  const field = ['rules', 0]
  for (const [bad, code, tail] of [
    [loop, 'declaration.cycle', [0]],
    [hidden, 'declaration.value', ['access']],
    [hook, 'declaration.value', ['toJSON']],
    [new Array(2), 'declaration.value', [0]],
    [Object.assign([1], { comment: 2 }), 'declaration.value', ['comment']],
    [JSON.parse('{"__proto__":2}'), 'declaration.value', ['__proto__']],
    ...[new Date(), undefined, NaN, Infinity, 1n, Symbol(), () => 3].map(
      (x) => [x, 'declaration.value', []] as const,
    ),
  ] as const) {
    for (const format of ['json', 'yaml'] as const) {
      const out = declarationWriter(format)({ rules: [bad] })
      assert.ok(!out.ok)
      assert.equal(out.error.code, code)
      assert.deepEqual(out.error.path, [...field, ...tail])
      assert.equal(out.error.phase, 'validation')
      assert.deepEqual(JSON.parse(JSON.stringify(out)), out)
    }
  }
  assert.equal(invoked, 0)
})

test('Depth and expanded-size limits apply to repeated DAG edges even when there are only a few distinct objects', () => {
  let nested: unknown = 3,
    wide: unknown = 'a'.repeat(10000)
  for (let i = 0; i < 65; i++) nested = [nested]
  for (let i = 0; i < 25; i++) wide = [wide, wide]
  for (const doc of [nested, wide, new Array(250001).fill('a')]) {
    const result = writer(doc)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'declaration.limit')
  }
})
