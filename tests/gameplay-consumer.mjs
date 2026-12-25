import assert from 'node:assert/strict'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

// Run the installed author's guide, then start a different Node process with
// the entire optional entry point removed from this throwaway installation.
export async function checkGameplay({ root, name, inspect, run, guide }) {
  const source = `
    import { compileGame,compileGameResult } from 'everlight-engine/composition'
    import { AbilityRuntime,attributeSet,contribution,cast,gameplay,type CastStep,type GameplayContent } from 'everlight-engine/gameplay'
    const module = AbilityRuntime.processor()
    const options = {processors:[module]}
    function scenario(amount:number,effect:string) {
      const step:CastStep={op:'apply',effect}
      const data:GameplayContent={
        definitions:[
          attributeSet('Stock',{id:'Fuel',base:3,min:0},{id:'Ink',base:0}),
          contribution('Grind','Ink',1),
          cast('Produce',{costs:[{attribute:'Fuel',amount}]},
            {op:'commit',key:'Once'},
            {op:'wait',until:{mode:'all',conditions:[{kind:'delay',seconds:1}]}},step)
        ],
        actors:[{id:'Press',attributes:['Stock'],grants:['Produce']}],
      }
      return gameplay(data)
    }
    const good=scenario(2,'Grind')
    const required=compileGameResult(good)
    if(required.ok||required.error.code!=='processor.missing') throw Error('missing registration accepted')
    const badCost=compileGameResult(scenario(-1,'Grind'),options)
    const badRef=compileGameResult(scenario(1,'Missing'),options)
    if(badCost.ok||badRef.ok)throw Error('invalid declaration accepted')
    const run=compileGame(JSON.parse(JSON.stringify(good)),options).create({seed:12})
    const actor=run.processor(module).actor('Press')
    const result=actor.tryActivate(actor.snapshot().abilities[0].handle)
    if(result.status!=='Succeeded'||result.notificationErrors.length) throw Error('activation failed')
    run.advanceTo(.6)
    console.log(JSON.stringify({snapshot:run.snapshot(),cost:badCost.error.path,ref:badRef.error.path}))
    run.dispose()
  `
  await writeFile(join(root, 'press.mts'), source)
  const phoenixGuide = guide.split('## 불사조의 심판 작성하기\n')[1].split('```ts\n')[1].split('```')[0]
  await writeFile(join(root, 'phoenix-guide.mts'), phoenixGuide)
  const chainGuide = guide.split('## 네 작품의 능력 조립하기\n')[1].split('```ts\n')[1].split('```')[0]
  await writeFile(join(root, 'chain-guide.mts'), chainGuide)
  // Keep the headless example executable from a fresh source checkout as
  // well as a separate project whose only engine dependency is the tarball.
  for (const file of ['ritual.ts', 'arena.ts']) {
    const example = await readFile(join('examples', 'phoenix', file), 'utf8')
    const installed = example.replaceAll(
      /\.\.\/\.\.\/packages\/engine\/src\/(gameplay(?:\/spells)?|composition)\/index\.js/g,
      'everlight-engine/$1',
    )
    assert.ok(!installed.includes('packages/engine/src'))
    await writeFile(join(root, file), installed)
  }
  await writeFile(
    join(root, 'phoenix.mts'),
    `
    import { arena, cast, module } from './arena.js'
    import { AncientFireRitual, FireRitual } from './ritual.js'
    import { spells } from 'everlight-engine/gameplay'
    import { read, type Ability } from 'everlight-engine/gameplay/spells'
    const saves = []
    for (const recipe of [FireRitual, AncientFireRitual]) {
      const restored=read(JSON.parse(JSON.stringify(recipe)))
      if(restored.kind!=='ability')throw Error('invalid recipe')
      const ability:Ability=restored
      if(spells.inspect(ability).definition.id!==recipe.id)throw Error('incompatible entry points')
      const run=(recipe===FireRitual?arena():arena(60,300)).create()
      const api=run.processor(module)
      const result=cast(api.actor('Mage'),api.actor('Ogre'),ability)
      if(result.status!=='Succeeded'||result.notificationErrors.length)throw Error('cast failed')
      run.advanceTo(1.65)
      saves.push(run.snapshot())
      run.dispose()
    }
    console.log(JSON.stringify(saves))
  `,
  )
  const typecheck = spawnSync(
    process.execPath,
    [
      resolve('node_modules/typescript/bin/tsc'),
      '--strict',
      '--skipLibCheck',
      '--module',
      'NodeNext',
      '--target',
      'es2023',
      'press.mts',
      'phoenix.mts',
      'phoenix-guide.mts',
      'chain-guide.mts',
    ],
    { cwd: root, encoding: 'utf8' },
  )
  assert.ifError(typecheck.error)
  assert.equal(typecheck.status, 0, typecheck.stdout + typecheck.stderr)
  const result = JSON.parse(run('press.mjs'))
  const prefix = ['processors', 0, 'parameters', 'definitions', 2, 'data']
  assert.deepEqual(result.cost, [...prefix, 'costs', 0, 'amount'])
  assert.deepEqual(result.ref, [...prefix, 'implementation', 'parameters', 'steps', 2, 'effect'])
  await writeFile(join(root, 'press.json'), JSON.stringify(result.snapshot))
  await writeFile(
    join(root, 'resume-press.mjs'),
    `
    import {readFileSync} from 'node:fs'
    import {restoreGame} from 'everlight-engine/composition'
    import {AbilityRuntime} from 'everlight-engine/gameplay'
    const module=AbilityRuntime.processor()
    const run=restoreGame(JSON.parse(readFileSync('press.json','utf8')),{},{processors:[module]})
    const actor=run.processor(module).actor('Press')
    const before=[actor.read('Ink'),actor.read('Fuel')]
    run.advanceTo(1)
    run.advanceTo(2)
    console.log(JSON.stringify([before,[actor.read('Ink'),actor.read('Fuel')]]))
    run.dispose()
  `,
  )
  assert.deepEqual(JSON.parse(run('resume-press.mjs')), [
    [0, 1],
    [1, 1],
  ])
  assert.deepEqual(
    run('phoenix-guide.mjs')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
    [
      [50, 282, 300, 300],
      [10, 65, 200, 300],
    ],
  )
  assert.deepEqual(
    run('chain-guide.mjs')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
    [
      ['Succeeded', 'Rejected', 1],
      [20, 15, 20],
    ],
  )
  await writeFile(join(root, 'phoenix.json'), run('phoenix.mjs'))
  await writeFile(
    join(root, 'resume-phoenix.mjs'),
    `
    import { readFileSync } from 'node:fs'
    import { restoreGame } from 'everlight-engine/composition'
    import { AbilityRuntime } from 'everlight-engine/gameplay'
    const results=[]
    const module=AbilityRuntime.processor()
    for(const save of JSON.parse(readFileSync('phoenix.json','utf8'))){
      for(const hit of [true,false]){
        const sim=restoreGame(save,{},{processors:[module]}), api=sim.processor(module)
        if(hit)api.actor('Mage').send({tag:'Hit'})
        sim.advanceTo(13)
        const hp=id=>api.actor(id).read('Health')
        results.push([api.actor('Mage').read('Mana'),hp('Ogre'),hp('Scout'),hp('Ally'),api.resources().scheduled])
        sim.dispose()
      }
    }
    console.log(JSON.stringify(results))
  `,
  )
  assert.deepEqual(JSON.parse(run('resume-phoenix.mjs')), [
    [30, 188, 200, 200, 0],
    [10, 119, 200, 200, 0],
    [50, 282, 300, 300, 0],
    [10, 65, 200, 300, 0],
  ])
  console.log('Verified installed Phoenix recipes and both cold branches in a second process')
  console.log('Verified installed ability types, compilation diagnostics and cold process restoration')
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
  for (const path of [
    'docs/schemas/gameplay/definition.schema.json',
    'packages/engine/src/gameplay/abilities/UNICODE-LICENSE.txt',
  ]) {
    assert.deepEqual(await readFile(join(pkg, path)), await readFile(path))
  }
  const physics = await readFile(join(pkg, 'docs/guides/gameplay/physics.ko.md'), 'utf8')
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
    await assert.rejects(import('everlight-engine/gameplay/spells'),{code:'ERR_MODULE_NOT_FOUND'})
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
