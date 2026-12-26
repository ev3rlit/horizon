import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compilePlan,
  define,
  defineFeature,
  extend,
  implementation,
  material,
  module,
  override,
  parameter,
  parseDocument,
  parseFeature,
  parseMaterial,
  withParameters,
  within,
} from '../src/index'
import { bloom } from '../src/features'
import { color, fault, image, show, webgl, webgpu, write } from './graph-fixtures'

test('Validation of one kind of rendering data never authorizes another kind', () => {
  const parsers = [parseDocument, parseFeature, parseMaterial]
  const values = [
    define('yard', bloom()),
    bloom(),
    material('rock', {
      sets: ['opaque'],
      modules: [
        module('rock.surface', {
          description: 'Rock',
          code: '',
          fills: 'material.surface',
        }),
      ],
    }),
  ]
  parsers.forEach((parse, i) => {
    const validated = parse(values[i])
    assert.equal(parse(validated), validated)
    parsers.forEach((other, j) => {
      if (i === j) return
      fault(() => other(validated), 'schema')
      fault(() => other(structuredClone(validated)), 'schema')
    })
  })
})

const draw = () => [color('out'), image('make', { writes: [write('out')] }), show('out')]
const haze = defineFeature({
  id: 'haze',
  category: 'test',
  description: 'Haze',
  needs: ['compute'],
  parameters: { amount: parameter.number(1, 'Amount') },
  build: draw,
})
test('Editing a definition and an instance both preserve the common capabilities', () => {
  for (const f of [
    haze(),
    withParameters(haze(), { amount: 2 }),
    withParameters(haze, { amount: 2 })(),
  ]) {
    fault(() => compilePlan(define('room', f), webgl), 'unsupported')
  }
})
test('A newly preferred implementation retains common but not sibling capabilities', () => {
  const original = parseFeature(JSON.parse(JSON.stringify(haze())))
  const edited = extend(
    original,
    implementation('alt', {}, ...draw()),
    within('default', override(draw()[1])),
  )
  fault(() => compilePlan(define('room', edited), webgl), 'unsupported')
  assert.equal(compilePlan(define('room', edited), webgpu).selected[0].implementation, 'alt')
  const accelerated = defineFeature({
    id: 'mixed',
    category: 'test',
    description: 'Mixed',
    parameters: {},
    build: () => implementation('fast', { needs: ['compute'] }, ...draw()),
  })()
  const portable = extend(
    parseFeature(JSON.parse(JSON.stringify(accelerated))),
    implementation('fallback', {}, ...draw()),
  )
  assert.equal(compilePlan(define('room', portable), webgl).selected[0].implementation, 'fallback')
})
