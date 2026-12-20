import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { footIK, constrain, reach, twoBone } from '../../../src/engine/animation/index.js'
import { axis, space, lattice, scalarField, surface } from '../../../src/engine/field/index.js'
import { quantity } from '../../../src/engine/units/index.js'
import { reviewer } from '../../../src/engine/review.js'
import { cli, root } from './process.js'

test('A source preview carries the same contact point as a rig trace, and can select its original clearance', () => {
  const original = parse(readFileSync(root + 'packages/cli/examples/grab.rig.yaml', 'utf8'))
  delete original.constraints
  const floor = surface(
    scalarField(lattice(space('Deck', 'm'), axis(0, 4, 2), axis(-1, 1, 2)), 'm', [0, 1, 0, 1]),
    quantity('m', 0.1),
  )
  const tool = footIK(
    reach(twoBone('Shoulder', 'Elbow', 'Wrist', 'y'), 'Handle', 'clamp'),
    floor,
    quantity('m', 0.15),
  )
  const text = stringify(constrain(original, tool)).replaceAll('\n', '\r\n')
  const result = reviewer().preview({
    text,
    name: '-',
    format: 'yaml',
    through: 0.25,
    traceConstraints: true,
  })
  if (!result.ok) assert.fail(result.error.code)
  const { ok: _, ...expected } = result
  const view = cli(['preview', 'source', '--stdin', '--at', '250ms'], 0, text).value
  assert.deepEqual(view, expected)
  const contact = view.posture?.constraints?.[0].contact
  assert.ok(contact)
  const { source, ...sample } = contact
  assert.match(text.slice(source.start.offset, source.end.offset), /0\.15/)
  assert.deepEqual(source.source, ['constraints', 0, 'projection', 'clearance'])
  assert.deepEqual(
    sample,
    cli(['inspect', 'rig', '--stdin', '--at', '250ms', '--trace'], 0, text).value.contacts[0],
  )
})
