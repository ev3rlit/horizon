import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { declarationWriter } from '../../../src/engine/authoring.js'
import { seconds } from '../../../src/engine/chrono/index.js'
import {
  vfx,
  sparks,
  after,
  lightFlash,
  space,
  emission,
  burstAt,
  vfxSequence,
} from '../../../src/engine/vfx/index.js'
import { reviewSource } from '../../../src/studio/source-review.js'
import { cli } from './process.js'

test('source review shares the layer graph, live counts and neighboring launch ticks with Studio', () => {
  const effect = vfx('Water', after('light', sparks('drop', 3)), lightFlash('light'))
  const input = emission(space('Pool', 'm'), [1, 2, 3], [0, 1, 0], 42)
  const written = declarationWriter('yaml')(
    vfxSequence(effect, burstAt(seconds(86400), input), burstAt(seconds(86400), input)),
  )
  if (!written.ok) assert.fail(written.error.code)
  const text = written.value
  const checked = cli(['validate', 'source', '--stdin'], 0, text).value
  assert.deepEqual(checked.vfx.order, ['light', 'drop'])
  assert.equal('frame' in checked.vfx, false)
  const preview = reviewSource({ name: '-', format: 'yaml', text, through: 86400.09 })
  if (!preview.ok) assert.fail(preview.error.code)
  const { ok: _, ...expected } = preview
  const response = cli(['preview', 'source', '--stdin', '--at', '24h90ms', '--read-only'], 0, text)
  const schema = z.fromJSONSchema(
    cli(['get', 'schema', 'response', '--resource', 'source', '--verb', 'preview']).value,
  )
  assert.deepEqual(schema.parse(response), response)
  assert.deepEqual(response.value, expected)
  const { vfx: result } = response.value
  assert.ok(result?.frame)
  assert.equal(result.frame.particles, 6)
  assert.deepEqual(result.window, { previousTick: 86400000000, nextTick: 86400440000 })
  result.frame.active[0].count = -1
  assert.equal(schema.safeParse(response).success, false)
})
