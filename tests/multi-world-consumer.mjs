import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
import {compileWorlds, type WorldDefinition, type WorldProject, type WorldCommand, type WorldFrame, manageWorlds} from 'everlight-engine/worlds'
import {nodeWorldPool} from 'everlight-engine/worlds/node'
import {standardSchemas} from 'everlight-engine/schemas'
import {game, entity, component} from 'everlight-engine/composition'
import {realpathSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
for(const key of ['worlds','worlds/node','worlds/web','worlds/web-worker']){
  const file=realpathSync(fileURLToPath(import.meta.resolve('everlight-engine/'+key)))
  assert.ok(file.startsWith(resolve('node_modules/everlight-engine/dist/core/worlds')+'/'),file)
}
for(const key of ['worldProject','worldCommand','worldReplay','worldSnapshot'])assert.ok(standardSchemas.json(key).ok)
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
