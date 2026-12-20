import assert from 'node:assert/strict'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

// Run the installed author's guide, then start a different Node process with
// the entire optional entry point removed from this throwaway installation.
export async function checkGameplay({ root, name, inspect, run, guide }) {
  const [selection, scenario] = guide
    .split('```yaml\n')
    .slice(1)
    .map((block) => block.split('```')[0])
  await writeFile(join(root, 'range.plugins.yaml'), selection)
  await writeFile(join(root, 'range.scenario.yaml'), scenario)
  const plugins = '--plugins=range.plugins.yaml'
  const request = ['range.scenario.yaml', plugins]
  assert.deepEqual(inspect(plugins, '--lock').packages, [{ id: 'gameplay.abilities', version: 1 }])
  assert.deepEqual(
    inspect(plugins, '--search=strike').map((entry) => entry.use),
    ['strike'],
  )
  const play = inspect(...request, '--at=500ms')
  assert.equal(play.state.values['Ranger.energy'], 1)
  assert.equal(play.state.values['Tower.health'], 0)
  assert.deepEqual(
    play.outputs.map((o) => [o.time, o.name, o.value]),
    [
      [0, 'contact', 4],
      [0.25, 'ready', 250000],
      [0.25, 'contact', 0],
      [0.5, 'ready', 500000],
    ],
  )
  const changed = scenario.replace('cost: 3', 'cost: 8')
  await writeFile(join(root, 'expensive.scenario.yaml'), changed)
  const failed = spawnSync(
    join(root, 'node_modules', '.bin', 'everlight-inspect'),
    ['expensive.scenario.yaml', plugins, '--at=500ms'],
    { cwd: root, encoding: 'utf8' },
  )
  assert.ifError(failed.error)
  assert.equal(failed.status, 1, failed.stderr)
  const invalid = JSON.parse(failed.stdout)
  assert.equal(invalid.error.code, 'ability.resource')
  assert.deepEqual(invalid.error.context.details, { available: 7, required: 8 })
  assert.deepEqual(invalid.locations[0].details, invalid.error.context.details)
  assert.equal(changed.slice(invalid.locations[0].start.offset, invalid.locations[0].end.offset), '8')
  const ir = inspect(...request, '--ir')
  await writeFile(join(root, 'range.json'), JSON.stringify(ir))
  assert.equal(inspect('range.json', '--at=500ms', '--verify').ok, true)
  const pkg = join(root, 'node_modules', name)
  const physics = await readFile(join(pkg, 'docs/physics.ko.md'), 'utf8')
  const independent = physics.split('```js\n')[1].split('```')[0]
  await writeFile(join(root, 'walk-alone.mjs'), independent)
  const walk = run('walk-alone.mjs')
  await writeFile(
    join(root, 'combat-alone.mjs'),
    `
    import assert from 'node:assert/strict'
    import {readFileSync} from 'node:fs'
    import {compileScenario} from 'everlight-engine/scenario'
    import {compileNetwork,network,replicate,serverOnly} from 'everlight-engine/network'
    import {ref} from 'everlight-engine/core'
    await assert.rejects(import('everlight-engine/gameplay'),{code:'ERR_MODULE_NOT_FOUND'})
    const story=compileScenario(JSON.parse(readFileSync('range.json','utf8')))
    const outputs=[]
    const run=story.create({onEmit:o=>outputs.push(o)})
    run.advanceToTick(500000)
    const replica=compileNetwork(network(story.ir.game,replicate(ref('Tower','health'),serverOnly()))).server('range')
    assert.equal(replica.read(ref('Tower','health')),10)
    replica.dispose()
    console.log(JSON.stringify({state:run.inspect(),outputs}))
    run.dispose()
  `,
  )
  const entry = join(pkg, 'dist/core/gameplay')
  const parked = join(root, 'unused-gameplay')
  await rename(entry, parked)
  try {
    assert.deepEqual(JSON.parse(run('combat-alone.mjs')), { state: play.state, outputs: play.outputs })
    assert.equal(run('walk-alone.mjs'), walk)
  } finally {
    await rename(parked, entry)
  }
}
