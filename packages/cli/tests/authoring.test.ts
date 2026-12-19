import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { parse } from 'yaml'
import { behavior, compileBehavior, perform, selector } from '../../../src/engine/ai/index.js'
import { compileDomain } from '../../../src/engine/domains/index.js'
import { parseArgv } from '../src/cli.js'
import { createRegistry, execute } from '../src/index.js'
import { root } from './process.js'

test('a saved authoring decision matches discovery and produces the right actions in three environments', async () => {
  const read = (path: string) => readFile(root + 'packages/cli/examples/' + path, 'utf8')
  const command = JSON.parse(await read('flight.command.json'))
  const registry = createRegistry()
  const emitted = parseArgv(
    [
      'compose',
      'behavior',
      'Drone',
      '-f',
      'home.navigate.yaml',
      '--domain',
      'depot.domain.yaml',
      '--otherwise',
      'land',
      '--pass-through',
    ],
    registry,
    'return-home',
  )
  assert.deepEqual(command, emitted.command)
  const result = await execute(
    command,
    { project: '.', permissions: ['read', 'filesystem'], read },
    registry,
  )
  assert.ok(result.ok)
  const domain = compileDomain(parse(await read('depot.domain.yaml')))
  const nav = parse(await read('home.navigate.yaml'))
  const reference = behavior('Drone', selector(nav, perform('land')))
  assert.deepEqual(result.value, reference)
  const brain = compileBehavior(result.value, domain)
  for (const route of [['bridge', 'base', 'land'], ['bridge', 'bypass', 'base', 'land'], ['land']]) {
    const outputs: string[] = []
    const { run } = domain.create({ onEmit: (output) => outputs.push(output.name) })
    try {
      if (route.length === 1) run.send('move', 3, 'Drone')
      const pilot = brain.connect(run)
      for (const action of route) {
        if (action === 'bypass') run.send('close', 1, 'Drone')
        const choice = pilot.step()
        assert.ok(choice.ok)
        assert.equal(choice.value.receipt.command, action)
      }
      assert.equal(run.inspect().values['Drone.at'], 3)
      assert.deepEqual(outputs, ['arrived'])
    } finally {
      run.dispose()
    }
  }
})
