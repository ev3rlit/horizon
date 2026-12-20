import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  space,
  point,
  controller,
  obstacles,
  enclosure,
  post,
  block,
  removeObstacle,
  replaceObstacle,
  slide,
  stop,
  compileController,
  inspectController,
} from '../../../src/engine/physics/index.js'
import { quantity, convert } from '../../../src/engine/units/index.js'
import { inspector, readout, valueAt } from '../../../src/engine/inspection/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { unwrap } from '../src/protocol.js'
import { project } from './sessions.js'
import { cli, root, processRun } from './process.js'

const deck = space('Deck', 'm')
const at = (x: number, z: number) => point(deck, x, z)
const fittings = obstacles(
  block('screen', at(2, 1), at(2, 4)),
  post('drum', at(1, 3), quantity('m', 0.45)),
)
const shift = obstacles(
  enclosure('rail', at(0, 0), at(8, 6)),
  fittings,
  removeObstacle('drum'),
  replaceObstacle(block('screen', at(3, 1), at(3, 5))),
)
const visitor = controller('Visitor', deck, convert(quantity('cm', 25), 'm'), slide(4), shift)
const cross = { from: at(1, 2), to: at(5, 4) }
const plan = compileController(visitor)
const file = 'packages/cli/examples/deck.controller.yaml'
const input = 'packages/cli/examples/cross.move.yaml'
const args = ['controller', '-f', file]
const query = ['query', ...args, '--input', '-']
const yaml = (value: unknown) => stringify(value, { aliasDuplicateObjects: false })
function reference(...args: string[]) {
  const out = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(out.status, 0, out.stderr + out.stdout)
  return JSON.parse(out.stdout)
}
test('match the public controller schema, deck inspection, movement, serialized IR and custom inspection', async (t) => {
  assert.deepEqual(parse(readFileSync(root + file, 'utf8')), visitor)
  assert.deepEqual(parse(readFileSync(root + input, 'utf8')), cross)
  assert.deepEqual(cli(['get', 'schema', 'controller']).value, reference('--schema=controller'))
  const accepted = processRun(['validate', ...args, '--pass-through'])
  assert.equal(accepted.status, 0, accepted.stderr)
  assert.deepEqual(
    cli(['compile', 'controller', '--stdin'], 0, accepted.stdout).value,
    reference(file, '--ir'),
  )
  assert.deepEqual(cli(['compile', ...args, '--emit', 'obstacles']).value, plan.obstacles)
  const summary = cli(['inspect', ...args, '--read-only']).value
  assert.deepEqual(summary.controller, inspectController(plan))
  assert.deepEqual({ ok: true, ...summary }, reference(file))
  const view = cli(['inspect', ...args, '--input', input]).value
  assert.deepEqual({ ok: true, ...view }, reference(file, '--input=' + input))
  const panel = inspector('Deck', readout('width', '너비', valueAt('radius', 'value')))
  const { dir } = await project(t)
  const path = join(dir, 'deck.inspector.yaml')
  await writeFile(path, yaml(panel))
  const check = cli(['inspect', ...args, '--inspector', '-'], 0, yaml(panel)).value
  assert.deepEqual({ ok: true, ...check }, reference(file, '--inspector=' + path))
})
test('query free space, first hit and complete motion with exact wall and independent slide length', () => {
  const path = cli(query, 0, yaml(cross)).value
  assert.deepEqual(path, unwrap(plan.move(cross.from, cross.to)))
  assert.equal(path.state, 'slid')
  assert.deepEqual(path.position, at(2.75, 4))
  assert.ok(Math.abs(path.distance - (Math.hypot(1.75, 0.875) + 1.125)) < 1e-14)
  const first = cli(['query', 'controller', 'cast', '-f', file, '--input', input]).value
  assert.deepEqual(first, path.legs[0].hit)
  assert.ok(first)
  assert.equal(first.fraction, 0.4375)
  assert.deepEqual(first.contacts[0].normal, [-1, 0])
  assert.deepEqual(first.contacts[0].point, at(3, 2.875))
  assert.equal(cli([...query, '--op', 'cast'], 0, yaml({ from: at(1, 2), to: at(1, 4) })).value, null)
  const plain = processRun([...query, '--emit', 'position', '--pass-through'], yaml(cross))
  assert.equal(plain.status, 0, plain.stderr)
  assert.equal(cli([...query, '--op', 'open'], 0, plain.stdout).value, true)
  assert.equal(cli([...query, '--op', 'open'], 0, yaml(at(3, 2))).value, false)
  const stationary = cli([...query, '--emit', 'legs'], 0, yaml({ from: at(2, 2), to: at(2, 2) }))
  assert.deepEqual(stationary.value, [])
})
test('locate a replaced wall, overlap in two documents, and invalid inputs without mutating either source', () => {
  const source = readFileSync(root + file, 'utf8')
  const explain = cli(['explain', ...args, '--input', input]).value
  const wall = explain.obstacles.find((item: { id: string }) => item.id === 'screen')
  assert.deepEqual(wall.source.source, ['parts', 0, 'parts', 3, 'obstacle'])
  assert.deepEqual(explain.steps.at(-1).previous.source, ['parts', 0, 'parts', 1, 'parts', 0])
  assert.deepEqual(explain.movement.legs[0].hit.contacts[0].source, wall.source)
  const bad = cli(query, 1, yaml({ from: at(3, 4), to: at(6, 4) }))
  assert.equal(bad.error.code, 'controller.overlap')
  assert.deepEqual(
    bad.locations.map((l: { file: string }) => l.file),
    ['-', file],
  )
  assert.deepEqual(bad.locations[0].source, ['from'])
  assert.deepEqual(bad.locations[1].source, wall.source.source)
  const other = cli(query, 1, yaml({ from: cross.from, to: point(space('Elsewhere', 'm'), 5, 4) }))
  assert.deepEqual(other.locations[0].source.slice(0, 2), ['to', 'space'])
  assert.equal(other.locations[0].file, '-')
  assert.equal(
    cli(['query', 'controller', '--stdin', '--input', '-'], 1, source).error.code,
    'input.conflict',
  )
  assert.equal(cli([...query, '--op', 'open', '--emit', 'legs'], 1, '{}').error.code, 'input.conflict')
  assert.equal(readFileSync(root + file, 'utf8'), source)
})
test('check the graph before the second input and pass engine rejections and stop policies through the SDK', async () => {
  const registry = createRegistry()
  const invoke = (value: unknown) => {
    const files: string[] = []
    const result = execute(
      parseArgv(['query', 'controller', '-f', 'deck.yaml', '--input', 'cross.yaml'], registry, 'deck')
        .command,
      {
        project: '.',
        permissions: ['read', 'filesystem'],
        read: async (name) => {
          files.push(name)
          return yaml(name === 'deck.yaml' ? value : cross)
        },
      },
      registry,
    )
    return { files, result }
  }
  const bad = invoke({ ...visitor, radius: quantity('s', 1) })
  const failed = await bad.result
  assert.ok(!failed.ok)
  assert.equal(failed.error.code, 'unit.mismatch')
  assert.deepEqual(bad.files, ['deck.yaml'])
  const paused = await invoke({ ...visitor, response: stop() }).result
  assert.ok(paused.ok)
  assert.deepEqual(
    paused.value,
    unwrap(compileController({ ...visitor, response: stop() }).move(cross.from, cross.to)),
  )
})
