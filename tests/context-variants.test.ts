import test from 'node:test'
import assert from 'node:assert/strict'
import { compileContexts, read, set, variant, type VariantSpec } from '../packages/engine/src/context'
import { asIssue } from '../packages/engine/src/result'

const axes = { locale: ['ko', 'en', 'ja'], quality: ['low', 'high'] }
const options: VariantSpec['choices'] = [
  { id: 'line', when: { quality: 'low' }, priority: 4 },
  { id: 'local', when: { locale: 'ko' } },
  { id: 'detailed', when: { locale: 'ko', quality: 'high' }, priority: -2 },
]
test('specificity, priority and fallback lower to a portable expression with no host callbacks', () => {
  const select = variant({ axes, choices: options, fallback: 'simple' })
  assert.deepEqual(select, variant({ axes, choices: [...options].reverse(), fallback: 'simple' }))
  const scope = compileContexts({
    version: 1,
    inputs: [
      { id: 'locale', type: 'string', default: 'ko' },
      { id: 'quality', type: 'string', default: 'high' },
    ],
    derived: [
      { id: 'image', type: 'string', value: JSON.parse(JSON.stringify(select)) },
      { id: 'display', type: 'string', value: read('image') },
    ],
  })
    .create()
    .open({ id: 'screen' })
  assert.equal(scope.read('display'), 'detailed')
  scope.apply([set('quality', 'low')])
  assert.equal(scope.read('image'), 'line')
  scope.apply([set('locale', 'ja'), set('quality', 'high')])
  assert.equal(scope.read('image'), 'simple')
  scope.apply([set('locale', 'unknown')])
  assert.equal(scope.read('image'), 'simple')
})
test('ambiguous or unreachable resource definitions identify their source and never depend on order', () => {
  const choices: VariantSpec['choices'] = [
    { id: 'Korean', when: { locale: 'ko' } },
    { id: 'Light', when: { quality: 'low' } },
  ]
  assert.throws(
    () => variant({ axes, choices, fallback: 'simple' }),
    (error) => {
      const fault = asIssue(error)
      assert.equal(fault.code, 'context.ambiguousVariant')
      assert.deepEqual(fault.path, ['choices', 1])
      assert.deepEqual(fault.context.match, { locale: 'ko', quality: 'low' })
      return true
    },
  )
  assert.throws(
    () => variant({ axes, choices: [{ id: 'bad', when: { level: 'low' } }], fallback: 'simple' }),
    /context.axis/,
  )
  assert.throws(
    () => variant({ axes, choices: [{ id: 'bad', when: { locale: 'it' } }], fallback: 'simple' }),
    /context.axis/,
  )
  assert.throws(
    () => variant({ axes: { a: ['b', 'b'] }, choices: [], fallback: 'simple' }),
    /context.axis/,
  )
})
