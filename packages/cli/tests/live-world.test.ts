import assert from 'node:assert/strict'
import test from 'node:test'
import { compileWorlds, manageWorlds } from '../../../src/engine/worlds/index.js'
import {
  game,
  entity,
  component,
  increment,
  event,
  when,
} from '../../../src/engine/composition/index.js'
import { createRegistry, type Environment } from '../src/index.js'
import { runCli } from '../src/cli.js'
import { liveWorldResource } from '../src/live-world.js'

const session = { kind: 'everlight.live-worlds', version: 1, port: 18234, token: 'a'.repeat(64) }
function target() {
  const live = compileWorlds({
    version: 1,
    definitions: [
      {
        id: 'battle',
        game: game(entity('Knight', component('hp', 10), when(event('hit'), increment('hp', -1)))),
      },
    ],
  }).create()
  const manager = manageWorlds(live)
  const transport = liveWorldResource(async (descriptor, command) => {
    assert.deepEqual(descriptor, session)
    return manager.dispatch(command, 'cli')
  })
  const registry = createRegistry(transport)
  const env: Environment = {
    project: '.',
    permissions: ['read', 'filesystem', 'control'],
    async read(path) {
      if (path === 'turn.json') return JSON.stringify({ steps: 3, inputs: [{ step: 0, event: 'hit' }] })
      if (path === 'bad.json') return JSON.stringify({ ...session, host: 'other' })
      return JSON.stringify(session)
    },
  }
  async function cli(line: string, code = 0, descriptor = 'server.json') {
    const response = await runCli(
      [...line.split(' '), '--live', descriptor, '--json'],
      registry,
      'world-test',
      () => env,
    )
    assert.equal(response.code, code, response.stderr + response.stdout)
    return JSON.parse(response.stdout)
  }
  return { live, cli, manager }
}
test('verb-first live-world commands use the same registry, typed errors and generations as the editor', async () => {
  const { live, cli, manager } = target()
  const created = await cli('create live-world game --from battle --seed 7')
  assert.deepEqual(created.value.handle, { id: 'game', generation: 1 })
  await cli('start live-world game@1')
  assert.equal((await cli('list live-worlds --read-only')).value.worlds.length, 1)
  await cli('pause live-world game@1')
  assert.equal((await cli('pause live-world game@1', 1)).error.code, 'world.transition')
  assert.equal(manager.frame().history.at(-1)?.error?.code, 'world.transition')
  await cli('post live-world game@1 --event hit')
  await cli('step live-world game@1 --ticks 3')
  assert.equal((await cli('inspect live-world game@1')).value.values['Knight.hp'], 9)
  assert.equal((await cli('profile live-world game@1')).value.ticks.count, 3)
  await cli('snapshot live-world game@1 --slot before')
  await cli('fork live-world attack --from before')
  await cli('step live-world attack@2 --ticks 2')
  assert.ok((await cli('diff live-world --from before --to attack@2')).value.changes.length > 0)
  assert.equal(
    (await cli('replay live-world --from before --file turn.json')).value.inspection.values['Knight.hp'],
    8,
  )
  await cli('dispose live-world attack@2')
  await cli('restore live-world game@1 --from before')
  assert.equal((await cli('resume live-world game@1', 1)).error.code, 'world.stale')
  await cli('resume live-world game@3')
  await cli('stop live-world game@3')
  await cli('dispose live-world game@3')
  assert.equal(live.stats().worlds, 0)
  live.close()
})
test('live-world rejects unpinned mutations, invalid session descriptors and read-only control before dispatch', async () => {
  const { live, cli, manager } = target()
  await cli('create live-world game --from battle --read-only', 1)
  await cli('create live-world game --from battle', 1, 'bad.json')
  await cli('start live-world game', 1)
  assert.equal(manager.frame().history.length, 0)
  live.close()
})
