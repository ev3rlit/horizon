import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const browser = process.argv.includes('--browser')
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
const root = 'artifacts/multi-world-runtime'
await mkdir(root, { recursive: true })
const evidence = resolve(process.env.WORLD_EVIDENCE ?? (await mkdtemp(join(root, 'installed-'))))
await mkdir(evidence, { recursive: true })
const { version } = await json('package.json')
const { tarball } = await json('artifacts/cli/build.json')
const dir = await mkdtemp(join(tmpdir(), 'everlight-world-consumer-'))
const example = 'examples/multi-world-runtime'
const commands = []
function run(bin, args, env = {}) {
  commands.push([bin, ...args])
  return execFileSync(bin, args, {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 600000,
    maxBuffer: 1024 * 1024 * 8,
  })
}
const node = (args, env) => run(process.execPath, args, env)
const packages = []
try {
  // Pin exact build inputs, including both unpublished archives. The consumer
  // may not import a workspace source file or use a linked node_modules.
  await writeFile(join(dir, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  const archives = ['everlight-engine-' + version + '.tgz', tarball]
  for (const [i, name] of archives.entries()) {
    const file = join('artifacts', i === 0 ? '' : 'cli', name)
    const bytes = await readFile(file)
    packages.push({
      name,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    })
    await writeFile(join(dir, name), bytes)
  }
  const needed = [
    '@types/node',
    'yaml',
    'three',
    '@types/three',
    'typescript',
    'esbuild',
    'ws',
    ...(browser ? ['playwright', 'pngjs'] : []),
  ]
  const tools = []
  for (const pkg of needed)
    tools.push(pkg + '@' + (await json(join('node_modules', pkg, 'package.json'))).version)
  const install = run('npm', [
    'install',
    '--prefer-offline',
    '--no-fund',
    '--no-audit',
    '--no-package-lock',
    '--ignore-scripts',
    ...archives.map((file) => './' + file),
    ...tools,
  ])
  console.log(install.trim())
  const pkg = 'node_modules/everlight-engine'
  const binary = 'node_modules/@everlight/cli/dist/everlight.mjs'
  await writeFile(
    join(dir, 'consumer.mts'),
    `
import * as sdk from 'everlight-engine'
import * as spatial from 'everlight-engine/field'
import {compileWorlds, type WorldDefinition, type WorldProject, type WorldCommand, type WorldFrame, manageWorlds} from 'everlight-engine/worlds'
import {nodeWorldPool} from 'everlight-engine/worlds/node'
import {standardSchemas} from 'everlight-engine/schemas'
import {game, entity, component} from 'everlight-engine/composition'
import {runtime,world,clock,entity as objects,component as fields,field,integerInput,snapshot,sequence,scene} from 'everlight-engine'
import * as worlds from 'everlight-engine/world'
import * as runtimes from 'everlight-engine/runtime'
import * as entities from 'everlight-engine/entity'
import * as components from 'everlight-engine/component'
import * as scenes from 'everlight-engine/scene'
import {readFileSync,realpathSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
const packageExports=JSON.parse(readFileSync('node_modules/everlight-engine/package.json','utf8')).exports
for (const [name,namespace] of Object.entries(sdk)) {
  if (!Object.hasOwn(packageExports,'./'+name)) continue
  const direct=await import('everlight-engine/'+name)
  for (const key of Object.keys(direct))
    assert.equal(Reflect.get(namespace as object,key),direct[key],name+'.'+key)
}
const arenaSpace: field.Space<'arena','m'>=field.space('arena','m')
const spot: spatial.Point<typeof arenaSpace>=field.point(arenaSpace,1,2)
assert.deepEqual(spot,spatial.point(arenaSpace,1,2))
assert.deepEqual(field('amount',integerInput(0,20)),sdk.event.field('amount',integerInput(0,20)))
assert.equal(sdk.units.meters,(await import('everlight-engine/units')).meters)
for(const key of ['worlds','worlds/node','worlds/web','worlds/web-worker']){
  const file=realpathSync(fileURLToPath(import.meta.resolve('everlight-engine/'+key)))
  assert.ok(file.startsWith(resolve('node_modules/everlight-engine/dist/core/worlds')+'/'),file)
}
for(const key of ['worldProject','worldCommand','worldReplay','worldSnapshot','runtime','runtimeAbility',
  'runtimeChange','runtimeOperation','runtimeQuery','runtimeRequest'])assert.ok(standardSchemas.json(key).ok)
assert.equal(worlds.define,world.define)
assert.equal(runtimes.run,runtime.run)
assert.equal(entities.define,objects.define)
assert.equal(components.health,fields.health)
assert.equal(scenes.place,scene.place)
assert.deepEqual(objects('old',fields('life',10)),entity('old',component('life',10)))
const project=runtime.define(
  world.define('room',objects.define('player',fields.position(0,0,0),fields.health(100))),
  world.instance('A','room',clock.fixed(60),world.running()),
)
const target:world.Ref=worlds.ref('A')
const direct:worlds.Ref=target
assert.deepEqual(direct,world.ref('A'))
const plan=runtime.compile(runtime.parse(runtime.serialize(project)))
const session=await runtime.run(plan)
try {
  if(false) {
    // @ts-expect-error policies can only be changed through a validated candidate
    plan.ir.instances.A.clock.hz = 30
    // @ts-expect-error inspection gives a number, not an untyped value
    const steps:string=runtime.query(session,world.inspect(target)).steps
    // @ts-expect-error a snapshot reference cannot designate a world
    world.step(snapshot.ref('A'),1)
    // @ts-expect-error a read is not an operation
    runtime.execute(session,world.inspect(target))
    // @ts-expect-error an operation cannot be reconciled
    runtime.apply(session,world.pause(target))
  }
  await runtime.execute(session,sequence(world.pause(target),world.step(target,10),snapshot.capture(target,'turn')))
  assert.equal(runtime.query(session,world.inspect(target)).steps,10)
  assert.equal(runtime.query(session,snapshot.read(snapshot.ref('turn'))).clock.steps,10)
} finally {runtime.close(session)}
const knight:WorldDefinition={id:'duel',game:game(entity('Captain',component('hp',100)))}
const arena:WorldProject={version:1,definitions:[knight]}
// @ts-expect-error the world expects game data
const malformed:WorldDefinition={id:'duel',game:false}
const live=compileWorlds(arena).create()
const manager=manageWorlds(live)
const command:WorldCommand={op:'create',id:'one',definition:'duel'}
assert.ok(manager.dispatch(command).ok)
const frame:WorldFrame=manager.frame()
assert.equal(frame.worlds[0].values['Captain.hp'],100)
live.close()
await nodeWorldPool(1).close()
`,
  )
  // Verify the user-facing examples against only the installed exports.
  const readme = await readFile(join(dir, pkg, 'README.md'), 'utf8')
  assert.match(readme, /\]\(docs\/features\/declaration-api\/README\.md\)/)
  const docs = join(dir, pkg, 'docs/features/declaration-api')
  const guide = await readFile(join(docs, 'README.md'), 'utf8')
  for (const file of ['README.md', 'measurements.ko.md', 'proposal.ko.md']) {
    const text = file === 'README.md' ? guide : await readFile(join(docs, file), 'utf8')
    // Shell patterns such as [.]($ops) inside fenced examples are not links.
    const prose = text.replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, '')
    for (const [, link] of prose.matchAll(/\[[^\]\n]*\]\(([^)]+)\)/g)) {
      if (!link.startsWith('https:')) await access(resolve(docs, link.split('#')[0]))
    }
  }
  const snippets = [...guide.matchAll(/```js\n([\s\S]*?)\n```/g)]
  const examples = ['1 10', '30', '101', 'true 80']
  assert.equal(snippets.length, examples.length)
  const files = []
  for (const [index, [, program]] of snippets.entries()) {
    const file = 'declaration-example-' + index + '.mts'
    files.push(file)
    await writeFile(join(dir, file), program)
    assert.equal(node([file]).trim(), examples[index])
  }
  const tsc = 'node_modules/typescript/bin/tsc'
  node([
    tsc,
    '--module',
    'nodenext',
    '--moduleResolution',
    'nodenext',
    '--target',
    'es2023',
    '--noEmit',
    '--strict',
    '--types',
    'node',
    'consumer.mts',
    ...files,
  ])
  node(['consumer.mts'])
  const runSample = JSON.parse(node([join(pkg, example, 'headless.mjs')]))
  assert.deepEqual(runSample.time, { game: 2, preview: 3 })
  assert.deepEqual(
    runSample.moves.map((m) => [m.hp, m.foe]),
    [
      [88, 74],
      [100, 92],
    ],
  )
  const room = join(pkg, example, 'room.runtime.json')
  const result = JSON.parse(
    node([
      binary,
      'run',
      'runtime',
      '--file',
      room,
      '--program',
      join(pkg, example, 'room.requests.json'),
      '--json',
    ]),
  )
  assert.equal(result.value.frame.revision, 1)
  assert.equal(result.value.results[2].steps, 10)
  const handshake =
    [
      {
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'package', version: '1' },
        },
      },
      { method: 'notifications/initialized' },
      {
        id: 2,
        method: 'tools/call',
        params: { name: 'everlight.compile', arguments: { project: await json(join(dir, room)) } },
      },
    ]
      .map((message) => JSON.stringify({ jsonrpc: '2.0', ...message }))
      .join('\n') + '\n'
  const replies = execFileSync(process.execPath, ['node_modules/.bin/everlight-mcp', '--read-only'], {
    cwd: dir,
    encoding: 'utf8',
    input: handshake,
    timeout: 30000,
  })
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row))
  assert.equal(replies[0].result.serverInfo.version, version)
  assert.deepEqual(Object.keys(replies[1].result.structuredContent.value.ir.instances), ['A', 'B'])
  const help = node([binary, 'help', 'step', 'live-world', '--json'])
  assert.match(help, /live-world/)
  await cp(example, join(dir, example), { recursive: true })
  node([tsc, '-p', example])
  node([example + '/build.mjs'], { WORLD_OUTDIR: join(dir, root, 'site') })
  const site = join(dir, root, 'site')
  const bytes = {}
  for (const file of [
    'game.js',
    'world-worker.js',
    'project.yaml',
    'portals.js',
    'portals.html',
    'portals.yaml',
    'portals.css',
    'lab.js',
    'lab.html',
    'lab.css',
  ]) {
    const data = await readFile(join(site, file))
    assert.ok(data.length > 0)
    assert.equal(data.includes(Buffer.from(process.cwd() + '/')), false)
    bytes[file] = data.length
  }
  if (browser) {
    for (const name of ['multi-world-browser.mjs', 'multi-world-browser-kit.mjs'])
      await cp('tests/' + name, join(dir, 'tests', name))
    const output = node(['tests/multi-world-browser.mjs'], {
      WORLD_CLI: binary,
      WORLD_EVIDENCE: join(evidence, 'browser'),
    })
    console.log(output.trim())
  }
  const summary = { packages, tools, node: process.version, runSample, bytes, browser }
  await writeFile(join(evidence, 'installed.json'), JSON.stringify(summary, null, 2) + '\n')
  console.log(JSON.stringify({ evidence, packages, bytes, browser }))
} finally {
  await writeFile(join(evidence, 'commands.json'), JSON.stringify(commands, null, 2) + '\n')
  await rm(dir, { recursive: true, force: true })
}
