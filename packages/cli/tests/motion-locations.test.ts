import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import { quantity, accelerationRange } from '../../../src/engine/units/index.js'
import { verticalBody } from '../../../src/engine/domains/index.js'
import { frequency } from '../../../src/engine/composition/index.js'
import { cadence } from '../../../src/engine/signals/index.js'
import { reviewer } from '../../../src/engine/review.js'
import { cli } from './process.js'

const seconds = ['--at', '1s']
const extreme = verticalBody('Stone', cadence('physics', frequency(1)), {
  height: quantity('m', Number.MAX_VALUE),
  velocity: quantity('m/s', Number.MAX_VALUE),
  gravity: quantity('m/s2', 4),
  accepts: accelerationRange(0, 20),
})
test('locate generated motion arithmetic in its source field for both input formats and preserve the stopped state', () => {
  for (const format of ['json', 'yaml'] as const) {
    const text = format === 'yaml' ? stringify(extreme) : JSON.stringify(extreme, null, 2)
    const source = { format, text, name: '-' }
    const preview = reviewer().preview({ ...source, through: 1 })
    assert.ok(!preview.ok)
    const input = ['--stdin', '--input-format', format, ...seconds]
    const result = cli(['simulate', 'motion', ...input], 1, text)
    assert.equal(result.error.code, 'math.nonFinite')
    assert.deepEqual(result.error, preview.error)
    assert.deepEqual(result.locations, preview.locations)
    assert.equal(result.locations[0].match, 'generated')
    assert.deepEqual(result.locations[0].source, ['height'])
    assert.equal(result.observed.state.values['Stone.height'], Number.MAX_VALUE)
    assert.equal(result.observed.state.values['Stone.velocity'], Number.MAX_VALUE)
    const inspected = cli(['inspect', 'entity', 'Stone', ...input], 1, text)
    assert.deepEqual(inspected.error, result.error)
    assert.deepEqual(inspected.locations, result.locations)
    assert.equal(inspected.observed.status.values.height, Number.MAX_VALUE)
  }
})
test('a separate bad replay remains attributable to that input and not to an inferred motion rule', () => {
  const path = 'packages/cli/examples/stone.motion.yaml'
  const body = JSON.stringify([{ at: 0, entity: 'Missing', event: 'wind', value: 1 }])
  const result = cli(['replay', 'motion', '-f', path, '--replay', '-', ...seconds], 1, body)
  assert.equal(result.locations[0].file, '-')
  assert.equal(result.error.code, 'input.event')
  assert.deepEqual(result.error.path, ['inputs', 0])
  assert.deepEqual(result.locations[0].source, [0])
})

test('a second-assignment overflow belongs to velocity even when height was evaluated successfully', () => {
  const v = Number.MAX_VALUE * 0.6
  const source = verticalBody('Stone', cadence('physics', frequency(1)), {
    height: quantity('m', 0),
    velocity: quantity('m/s', -v),
    gravity: quantity('m/s2', v),
    accepts: accelerationRange(0, Number.MAX_VALUE),
  })
  const text = stringify(source)
  const preview = reviewer().preview({ name: '-', format: 'yaml', text, through: 1 })
  assert.ok(!preview.ok)
  const result = cli(['simulate', 'motion', '--stdin', ...seconds], 1, text)
  assert.deepEqual(result.error, preview.error)
  assert.deepEqual(result.locations, preview.locations)
  assert.equal(result.error.code, 'math.nonFinite')
  assert.deepEqual(result.locations[0].source, ['velocity'])
})
