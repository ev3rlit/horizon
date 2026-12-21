import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { compileSignals, editSignals, signalsSchema } from '../../../src/engine/signals/index.js'
import { ref } from '../../../src/engine/composition/index.js'
import { cli, root } from './process.js'
import { project } from './sessions.js'

const file = 'packages/cli/examples/gravity.signals.yaml'
const text = readFileSync(join(root, file), 'utf8')
const base = signalsSchema.parse(parse(text))
const [gravity, dial] = base.bindings
const target = gravity.target.ref
const edit = ['edit', 'signals', '-f', file, '--with', '-']
test('edit signals can retarget a producer, remove a link and add it back through stdin', async (t) => {
  const change = { kind: 'source' as const, target, source: dial.signal.source }
  const result = cli(edit, 0, stringify(change)).value
  assert.deepEqual(result, editSignals(base, change))
  assert.equal(
    cli(['explain', 'cause', 'Body.gravity', '--stdin', '--at', '1s'], 0, JSON.stringify(result)).value
      .value,
    15.5,
  )
  const { dir, call } = await project(t)
  writeFileSync(join(dir, 'change.yaml'), stringify({ kind: 'add', binding: gravity }))
  const removed = cli(edit, 0, JSON.stringify({ kind: 'remove', target })).value
  assert.deepEqual(removed.bindings, [dial])
  const rebuilt = call(
    ['edit', 'signals', '--stdin', '--with', 'change.yaml'],
    0,
    stringify(removed),
  ).value
  assert.deepEqual(rebuilt.bindings, [dial, gravity])
  assert.equal(readFileSync(join(root, file), 'utf8'), text)
})
test('the submitted operand owns bad references and the original file owns unchanged unit errors', () => {
  const badSource = { ...dial.signal.source, ref: ref('Ghost', 'tension') }
  const invalid = cli(edit, 1, stringify({ kind: 'source', target, source: badSource }))
  assert.equal(invalid.error.code, 'signal.reference')
  assert.equal(invalid.locations[0].file, '-')
  assert.deepEqual(invalid.locations[0].source.slice(0, 2), ['source', 'ref'])
  const missing = cli(edit, 1, JSON.stringify({ kind: 'remove', target: ref('Body', 'speed') }))
  assert.equal(missing.error.code, 'signal.missingTarget')
  assert.deepEqual(missing.locations[0].source, ['target'])
  const failed = cli(
    edit,
    1,
    JSON.stringify({ kind: 'steps', target, steps: gravity.signal.steps.slice(0, 1) }),
  )
  assert.equal(failed.error.code, 'unit.mismatch')
  assert.equal(failed.locations[0].file, file)
  assert.deepEqual(failed.locations[0].source, ['bindings', 0, 'target', 'range', 'unit'])
})
test('a client can select the faulty binding from the diagnostic and repair it before validation', async (t) => {
  const { dir, call } = await project(t)
  const invalid = text.replace(/^ *- \{ kind: remap.*$/m, '')
  writeFileSync(join(dir, 'draft.yaml'), invalid)
  const body = call(['compile', 'signals', '-f', 'draft.yaml'], 1)
  assert.equal(body.error.code, 'unit.mismatch')
  const [section, index] = body.error.path
  const binding = parse(invalid)[section][index]
  const edit = {
    kind: 'steps',
    target: binding.target.ref,
    steps: [
      ...binding.signal.steps,
      {
        kind: 'remap',
        from: binding.signal.source.range,
        to: { ...binding.target.range, min: 2 },
      },
    ],
  }
  const repaired = call(['edit', 'signals', '-f', 'draft.yaml', '--with', '-'], 0, stringify(edit)).value
  assert.deepEqual(repaired, base)
  const sim = compileSignals(repaired).game.create()
  sim.advanceTo(1)
  assert.equal(sim.read(target), 11)
  sim.dispose()
  assert.equal(readFileSync(join(dir, 'draft.yaml'), 'utf8'), invalid)
})
