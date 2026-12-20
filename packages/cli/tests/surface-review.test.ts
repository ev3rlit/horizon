import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import { z } from 'zod'
import { axis, lattice, scalarField, space, surface } from '../../../src/engine/field/index.js'
import { quantity, convert } from '../../../src/engine/units/index.js'
import { reviewer } from '../../../src/engine/review.js'
import { cli, processRun } from './process.js'

test('source validation and preview share the public schema for a measured terrain surface', () => {
  const deck = space('Deck', 'm')
  const height = scalarField(lattice(deck, axis(0, 4, 2), axis(0, 2, 2)), 'm', [0, 1, 0, 1])
  const floor = surface(height, convert(quantity('cm', 10), 'm'))
  const view = reviewer()
  for (const verb of ['preview', 'validate'] as const) {
    const schema = z.fromJSONSchema(
      cli(['get', 'schema', 'response', '--resource', 'source', '--verb', verb]).value,
    )
    for (const format of ['json', 'yaml'] as const) {
      const text = format === 'json' ? JSON.stringify(floor) : stringify(floor)
      const result = view[verb]({ text, format, name: '-' })
      if (!result.ok) assert.fail(JSON.stringify(result.error))
      const { ok: _, ...expected } = result
      const reply = cli([verb, 'source', '--stdin'], 0, text)
      assert.deepEqual(reply.value, verb === 'validate' ? { valid: true, ...expected } : expected)
      assert.equal(reply.value.surface.radius.value, 0.1)
      assert.equal(schema.safeParse(reply).success, true)
      if (verb === 'preview') {
        reply.value.surface.radius.value = 0
        assert.equal(schema.safeParse(reply).success, false)
      } else {
        // Validation can return the complete input with --pass-through.
        const source = processRun(['validate', 'source', '--stdin', '--pass-through'], text)
        assert.equal(source.status, 0, source.stderr)
        assert.deepEqual(JSON.parse(source.stdout), floor)
      }
    }
  }
})
