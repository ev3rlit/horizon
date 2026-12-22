// Use the core session's existing tarball. Never package or rebuild the engine here.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { bundleWorker, verifyWorker } from './browser-sdk.mjs'
import { guideLinks } from './guide-links.mjs'
import { models } from './model-inputs.mjs'
import { verifyTesting } from './testing-consumer.mjs'
import { verifyContexts } from './context-consumer.mjs'
import { verifyModels } from './model-check.mjs'

const root = resolve(import.meta.dirname, '../../..')
const manifest = JSON.parse(await readFile(join(root, 'packages/cli/package.json'), 'utf8'))
const output = join(root, 'artifacts/cli')
const { tarball } = JSON.parse(await readFile(join(output, 'build.json'), 'utf8'))
const engineFile = 'everlight-engine-' + manifest.dependencies['everlight-engine'] + '.tgz'
const engineSource = resolve(root, process.env.EVERLIGHT_ENGINE_TARBALL ?? join('artifacts', engineFile))
assert.ok(engineSource.endsWith('.tgz'), 'EVERLIGHT_ENGINE_TARBALL must point to a local .tgz file')
const modelsOnly = process.argv.includes('--models-only')
assert.ok(
  !(modelsOnly && process.argv.includes('--browser')),
  'Use --models-only or --browser separately',
)
const dir = await mkdtemp(join(tmpdir(), 'everlight-cli-consumer-'))
const execute = (bin, args) =>
  execFileSync(bin, args, {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60000,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
async function verifyInstallation() {
  // Several snapshots can share a version during development. Install and
  // fingerprint the same private copy even if the original is republished.
  const engine = join(dir, engineFile)
  await copyFile(engineSource, engine)
  const engineSha256 = createHash('sha256')
    .update(await readFile(engine))
    .digest('hex')
  console.log('Engine SHA-256', engineSha256)
  await writeFile(join(dir, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  execute('npm', [
    'install',
    '--offline',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--no-package-lock',
    engine,
    join(output, tarball),
  ])
  const installedEngine = JSON.parse(
    await readFile(join(dir, 'node_modules/everlight-engine/package.json'), 'utf8'),
  )
  assert.equal(installedEngine.name, 'everlight-engine')
  assert.equal(installedEngine.version, manifest.dependencies['everlight-engine'])
  const params = [
    '-f',
    'works/expedition.compose.yaml',
    '--replay',
    'works/expedition.replay.json',
    '--at',
    '5.5s',
  ]
  // TypeScript checks the actual published service signatures in a project without the source tree.
  await writeFile(
    join(dir, 'consumer.mts'),
    `
    import { createRegistry, execute, operationSchema, responseSchema, type Command, type Environment, type ArgumentCondition } from '@everlight/cli'
    const rule: ArgumentCondition = {when:'encoding', is:'csv', then:{require:['delimiter']}}
    // @ts-expect-error Require a list of option keys, not a single string.
    const badRule: ArgumentCondition = {...rule,then:{require:'delimiter'}}
    import { localEnvironment } from '@everlight/cli/node'
    import { parseArgv } from '@everlight/cli/cli'
    import { registry as pluginRegistry } from 'everlight-engine/plugins'
    import {withCapture,type CaptureHost} from '@everlight/cli/capture'
    import type {Renderer} from 'everlight-engine/core'
    const noDevice: CaptureHost = ({signal}):Renderer => { signal.throwIfAborted();throw Error('opened a renderer for metadata') }
    const cameraHost = withCapture(createRegistry(),noDevice)
    if (!cameraHost.schemas().has('capture-report') || !cameraHost.resolve('capture','camera')) throw Error('Capture API')
    import {offlineAudio,type OfflineAudioHost} from '@everlight/cli/audio'
    const openAudio: OfflineAudioHost<AudioBuffer> = ({channels,frames,sampleRate})=>({
      context:new OfflineAudioContext(channels,frames,sampleRate),recordings:{}
    })
    const optionalAudio=createRegistry(offlineAudio(openAudio))
    if(!optionalAudio.schemas().has('audio-updates'))throw Error('Offline audio API')
    import { defineWorkspace, workspaceResources, type Workspace } from '@everlight/cli/workspace'
    const ws: Workspace = defineWorkspace(${JSON.stringify({ version: 1, id: 'preview', documents: { world: 'boreal.json' }, objects: [{ id: 'view', kind: 'viewport', document: 'world', selectionScope: 'scene' }], layout: { ref: 'view' } })})
    if (!createRegistry(...workspaceResources).schemas().has('workspace') || ws.id !== 'preview') throw Error('Workspace API')
    const env: Environment = { ...localEnvironment(), plugins:pluginRegistry() }
    if (env.trialPool?.(2).size !== 2) throw Error('Worker pool factory')
    const registry = createRegistry()
    const remove: () => void = registry.registerAll(...workspaceResources)
    remove()
    if (registry.schemas().has('workspace')) throw Error('Extension still installed')
    const catalog = await execute(parseArgv(['get','packages'],registry,'empty').command,env,registry)
    if (!catalog.ok || (catalog.value as {packages: unknown[]}).packages.length) throw Error('Unexpected plugins')
    const request: Command = parseArgv(${JSON.stringify(['inspect', 'entity', 'Scout', ...params])}, registry, 'inspect-scout-001').command
    // @ts-expect-error Version 2 is not supported by this service.
    const invalid: Command = {...request, protocolVersion:'2'}
    const result=await execute(request,env,registry)
    if (!result.ok) throw new Error(result.error.code)
    if (!responseSchema.safeParse(result).success) throw Error('Response schema')
    console.log(JSON.stringify({result, schema:operationSchema(registry,'inspect','entities')}))
  `,
  )
  execute(process.execPath, [
    join(root, 'node_modules/typescript/bin/tsc'),
    '--noEmit',
    '--strict',
    '--target',
    'es2023',
    '--module',
    'NodeNext',
    'consumer.mts',
  ])
  const installed = join(dir, 'node_modules/@everlight/cli')
  const links = await guideLinks(installed)
  assert.equal(
    await readFile(join(installed, 'README.md'), 'utf8'),
    await readFile(join(root, 'packages/cli/README.md'), 'utf8'),
  )
  const bin = join(dir, 'node_modules/.bin/everlight')
  function cli(args, status = 0, input = '') {
    const result = spawnSync(bin, [...args, '--json'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 15000,
      input,
    })
    assert.ifError(result.error)
    assert.equal(result.status, status, result.stderr || result.stdout)
    assert.equal(result.stderr, '')
    return JSON.parse(result.stdout)
  }
  const modelResults = await verifyModels(dir, cli, await models(dir))
  for (const [name, input] of [
    ['encounter', 'encounter.cli.json'],
    ['inventory', 'inventory.game.json'],
    ['equipment', 'equipment.game.json'],
    ['stockroom', 'stockroom.game.json'],
    ['guild', 'guild.game.json'],
    ['fleet', 'fleet.game.json'],
    ['factory', 'grid.game.json'],
  ]) {
    const example = JSON.parse(execute(process.execPath, [join(installed, 'examples', name + '.mjs')]))
    assert.deepEqual(example, JSON.parse(await readFile(join(dir, input), 'utf8')))
  }
  if (modelsOnly) {
    console.log(
      JSON.stringify({ tarball, engine: installedEngine.version, engineSha256, models: modelResults }),
    )
    return
  }
  const authoring = 'node_modules/@everlight/cli/examples/authoring/'
  const recordedPilot = cli([
    'explain',
    'cause',
    'Pilot.Health',
    '-f',
    authoring + 'flight.world.json',
    '--replay',
    authoring + 'recording.json',
    '--tick',
    '625000',
    '--locations',
  ])
  assert.deepEqual(
    [recordedPilot.value.report.target, recordedPilot.value.report.tick],
    ['Pilot.Health', 625000],
  )
  await verifyTesting({ root, dir, execute, cli })
  await verifyContexts({ dir, cli, execute, bin })
  const webTrials = process.argv.includes('--browser')
    ? await (await import('./browser-trials.mjs')).verifyBrowserTrials(dir, cli)
    : undefined
  const webAudio = process.argv.includes('--browser')
    ? await (await import('./browser-audio.mjs')).verifyBrowserAudio(installed)
    : undefined
  const guide = JSON.parse(
    execFileSync('bash', ['node_modules/@everlight/cli/examples/walkthrough.sh'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 90000,
      env: { ...process.env, TMPDIR: dir },
    }),
  )
  assert.deepEqual([guide.speed, guide.east, guide.west, guide.event], [3.2, 510, 470, 'output.cold'])
  const sdkDemo = JSON.parse(
    execute(process.execPath, ['node_modules/@everlight/cli/examples/sdk.mjs', guide.directory]),
  )
  assert.deepEqual(sdkDemo, {
    requestId: 'inspect-scout',
    speed: 3.2,
    stations: [{ id: 'summit', label: 'Summit Camp' }],
  })
  // Execute the checked-in examples in order. The docs rely on files and
  // revisions produced by earlier snippets, and only use disposable copies.
  // Check both installed guides against the same checkout before the long
  // shell walkthrough. All following checks execute that verified pair.
  async function verifiedGuide(file) {
    const source = await readFile(join(root, 'packages/cli/guides', file), 'utf8')
    const installed = await readFile(join(dir, 'node_modules/@everlight/cli/guides', file), 'utf8')
    assert.equal(installed, source, 'Guide changed since packaging: ' + file)
    return installed
  }
  const [manual, sdkGuide] = await Promise.all(['commands.ko.md', 'sdk.ko.md'].map(verifiedGuide))
  function snippets(source, language) {
    return [...source.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)]
      .filter(([, lang]) => lang === language)
      .map(([, , body]) => body)
  }
  const commands = snippets(manual, 'sh')
  assert.ok(commands.length > 0)
  // One shell preserves exported variables and the working directory.
  // Mark each block so a slow or broken command reports its source.
  const steps = commands.map((code, i) => 'echo ' + (i + 1) + ' > "$TMPDIR/guide-block"\n' + code)
  // The shell guide intentionally enters its own temporary project.
  steps.push('printf %s "$demo" > "$TMPDIR/guide-project"')
  await writeFile(join(dir, 'guide.sh'), steps.join('\n'))
  const started = performance.now()
  try {
    execFileSync('bash', ['-euo', 'pipefail', 'guide.sh'], {
      cwd: dir,
      env: { ...process.env, TMPDIR: dir },
      timeout: Math.max(90000, commands.length * 5000),
      stdio: ['ignore', 'ignore', 'inherit'],
    })
  } catch (cause) {
    const block = await readFile(join(dir, 'guide-block'), 'utf8').catch(() => '0')
    const first = commands[Number(block) - 1]?.split('\n')[0] ?? 'start'
    throw new Error('commands.ko.md shell block ' + block.trim() + ' (' + first + ')', { cause })
  }
  const guideMs = Math.round(performance.now() - started)
  const extensions = snippets(sdkGuide, 'sh').filter((code) => code.includes('examples/market.mjs'))
  assert.equal(extensions.length, 1)
  await writeFile(join(dir, 'extension.sh'), extensions[0])
  const extension = execFileSync('bash', ['-euo', 'pipefail', 'extension.sh'], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, TMPDIR: dir },
  })
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).value)
  assert.deepEqual(
    extension.map((value) => value.applied ?? value.status.values.stock),
    [false, true, 7],
  )
  const sdk = snippets(sdkGuide, 'js')
  assert.equal(sdk.length, 2)
  await writeFile(
    join(dir, 'conditions.mjs'),
    sdk.find((code) => code.includes("kind: 'dataset'")),
  )
  assert.deepEqual(
    execute(process.execPath, ['conditions.mjs'])
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
    ['input.required', { encoding: 'csv', delimiter: ',' }],
  )
  await writeFile(
    join(dir, 'read-session.mjs'),
    sdk.find((code) => code.includes("'--session'")),
  )
  assert.match(execute(process.execPath, ['read-session.mjs', guide.directory]), /speed: 3\.2\b/)
  const tree = JSON.parse(execute('npm', ['ls', '--all', '--json']))
  assert.deepEqual(Object.keys(tree.dependencies).sort(), [manifest.name, 'everlight-engine'])
  const packages = new Set()
  function inspect(branch) {
    for (const [name, dep] of Object.entries(branch.dependencies ?? {})) {
      packages.add(name)
      inspect(dep)
    }
  }
  inspect(tree)
  for (const unwanted of ['react', 'react-dom', 'tsx', 'electron', 'three', 'vite', 'playwright'])
    assert.ok(!packages.has(unwanted), unwanted)

  // The host installs a pair of resources as one extension. The normal
  // binary never discovers or loads code from the game document.
  const marketPath = 'node_modules/@everlight/cli/examples/market.mjs'
  const counterGame = 'tickets.json'
  const before = execute(bin, [
    'compile',
    'game',
    '-f',
    'node_modules/@everlight/cli/examples/ferry.game.yaml',
    '--pass-through',
  ])
  await writeFile(join(dir, counterGame), before)
  const market = (argv, status = 0) => {
    const result = spawnSync(process.execPath, [marketPath, ...argv, '--json'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 15000,
    })
    assert.ifError(result.error)
    assert.equal(result.status, status, result.stdout || result.stderr)
    assert.equal(result.stderr, '')
    return JSON.parse(result.stdout)
  }
  assert.equal(cli(['get', 'counters', '-f', counterGame], 1).error.code, 'resource.unknown')
  const counters = ['get', 'counters', '-f', counterGame]
  const stock = market(counters).value
  assert.deepEqual(stock.items, [{ entity: 'Counter', stock: 5 }])
  const editStock = ['set', 'stock', 'Counter', '-f', counterGame, '--count', '7']
  const pinStock = ['--expected-revision', stock.revision]
  const estimate = market([...editStock, '--dry-run', '--read-only']).value
  assert.equal(estimate.applied, false)
  assert.equal(market(editStock, 1).error.code, 'revision.required')
  assert.equal(market([...editStock, ...pinStock, '--read-only'], 1).error.code, 'permission.denied')
  assert.equal(await readFile(join(dir, counterGame), 'utf8'), before)
  const sold = market([...editStock, ...pinStock]).value
  assert.deepEqual(sold, { ...estimate, applied: true })
  assert.equal(market([...editStock, ...pinStock], 1).error.code, 'revision.conflict')
  const opened = market(counters).value
  assert.deepEqual(opened, { revision: sold.nextRevision, items: [{ entity: 'Counter', stock: 7 }] })
  assert.equal(cli(['inspect', 'entity', 'Counter', '-f', counterGame]).value.status.values.stock, 7)
  const next = JSON.parse(before)
  next.entities[0].components[0].initial = 7
  assert.deepEqual(JSON.parse(await readFile(join(dir, counterGame), 'utf8')), next)
  const pier = execute(process.execPath, [
    '--input-type=module',
    '-e',
    `
    import {grid,meters,streaming,chunk} from 'everlight-engine/streaming'
    import {game,entity,when,event,sequence,emit,fail} from 'everlight-engine/composition'
    const boat = game(entity('Boat',when(event('cancel'),sequence(emit('signal'),fail('boat.sunk')))))
    console.log(JSON.stringify(streaming('Coast',grid(meters(10)),chunk('pier',0,0,boat))))
  `,
  ])
  await writeFile(
    join(dir, 'stopped.json'),
    JSON.stringify([
      { kind: 'focus', x: 0, z: 0 },
      { kind: 'send', chunk: 'pier', entity: 'Boat', event: 'cancel' },
    ]),
  )
  const stopped = cli(['replay', 'streaming', '--stdin', '--actions', 'stopped.json'], 1, pier)
  assert.equal(stopped.error.code, 'boat.sunk')
  assert.equal(stopped.error.context.committed, true)
  assert.deepEqual(
    stopped.observed.events.map((e) => e.kind),
    ['output', 'unhandled'],
  )
  assert.equal(stopped.observed.events[0].output.name, 'signal')
  assert.deepEqual(stopped.observed.events[1].error, stopped.error)
  assert.deepEqual(stopped.locations[0].source, ['chunks', 0, 'source', ...stopped.error.path])
  await mkdir(join(dir, 'works'))
  for (const file of [
    'expedition.clock.yaml',
    'expedition.compose.yaml',
    'expedition.replay.json',
    'expedition.yaml',
  ])
    await copyFile(join(dir, 'node_modules/everlight-engine/works', file), join(dir, 'works', file))
  assert.equal(cli(['version']).value.version, manifest.version)
  const crew =
    'version: 1\ncompose:\n' +
    '  - use: traveller\n    options: {id: Jun, heat: 40, pace: 5}\n'.repeat(2)
  const duplicate = cli(['validate', 'game', '--stdin'], 1, crew)
  assert.equal(duplicate.locations[0].match, 'generated')
  assert.equal(duplicate.locations[0].start.line, 6)
  assert.equal(duplicate.locations[0].file, '-')
  assert.deepEqual(cli(['validate', 'source', '--stdin'], 1, crew).locations, duplicate.locations)
  const draft = '{"version":1,"compose":[{"use":"tra'
  assert.equal(cli(['complete', 'source', '--stdin'], 0, draft).value[0].label, 'traveller')
  assert.equal(cli(['diagnose', 'source', '--stdin'], 0, draft).value.valid, false)
  const reviewed = cli(['validate', 'source', '-f', 'works/expedition.compose.yaml']).value
  assert.equal(reviewed.kind, 'features')
  assert.equal(reviewed.valid, true)
  const checked = cli(['preview', 'source', '-f', 'works/expedition.compose.yaml', '--at', '5s']).value
  assert.equal(checked.time, 5)
  assert.equal(checked.rules, reviewed.rules)
  for (const shell of ['bash', 'zsh']) {
    const script = await readFile(
      join(dir, 'node_modules/@everlight/cli/completions/everlight.' + shell),
      'utf8',
    )
    assert.match(script, /everlight complete --/)
  }
  assert.equal(
    execute(bin, [
      'complete',
      '--',
      'inspect',
      'entity',
      '-f',
      'works/expedition.compose.yaml',
      'Sc',
    ]).trim(),
    'Scout',
  )
  const request = cli(['inspect', 'ent', 'Scout', ...params, '--request-id', 'saved', '--emit-command'])
  assert.deepEqual(request.resource, { kind: 'entity', id: 'Scout' })
  const saved = JSON.stringify(request)
  const relay = ['validate', 'game', '-f', 'works/expedition.compose.yaml', '--pass-through']
  assert.deepEqual(
    cli(['--request', '-'], 0, JSON.stringify(cli([...relay, '--emit-command']))),
    cli(relay),
  )
  const nonData = { ...request, arguments: { ...request.arguments, ['__proto__']: { ignored: 1 } } }
  assert.equal(cli(['--request', '-'], 1, JSON.stringify(nonData)).error.code, 'command.data')
  assert.deepEqual(cli(['validate', 'command', '--stdin'], 0, saved).value.command, request)
  assert.deepEqual(
    cli(['--request', '-', '--read-only'], 0, saved),
    cli(['inspect', 'entity', 'Scout', ...params, '--request-id', 'saved']),
  )
  const examples = 'node_modules/@everlight/cli/examples/'
  const air = JSON.parse(await readFile(join(dir, examples, 'ridge.air.json'), 'utf8'))
  const here = JSON.parse(await readFile(join(dir, examples, 'ridge.point.json'), 'utf8'))
  const fieldReport = cli(['preview', 'source', '-f', examples + 'ridge.air.json']).value
  assert.equal(fieldReport.kind, 'scalarField')
  assert.deepEqual(fieldReport.field.bounds, { unit: 'degC', min: -10, max: 8 })
  const outside = JSON.stringify({ kind: 'sample', field: air, at: here })
  assert.deepEqual(cli(['query', 'measure', '--stdin'], 0, outside).value, {
    kind: 'quantity',
    unit: 'degC',
    value: 1.5,
  })
  const gravityPort = cli([
    'inspect',
    'port',
    'Stone.gravity',
    '-f',
    examples + 'fall.scenario.yaml',
  ]).value
  assert.equal(gravityPort.uses[0].rule, 'Link#physics')
  const measured = cli([
    'query',
    'formula',
    'Scout',
    ...params,
    '--expression',
    examples + 'scout.formula.yaml',
  ]).value
  assert.equal(measured.value, 12.5)
  assert.deepEqual(measured.reads, ['Scout.warmth', 'Scout.speed'])
  assert.equal(
    cli(['get', 'entities', ...params, '--predicate', examples + 'cold.predicate.yaml']).value.matched,
    1,
  )
  const malformed = cli(['validate', 'game', '--stdin'], 1, '{"version":')
  const diagnostic = cli(['explain', 'error', '--stdin'], 0, JSON.stringify(malformed)).value
  assert.equal(diagnostic.requestId, malformed.requestId)
  assert.deepEqual(
    diagnostic.diagnostics.map((item) => item.code),
    ['input.syntax', 'declaration.invalid'],
  )
  assert.deepEqual(diagnostic.locations, malformed.locations)
  assert.equal(diagnostic.locations[0].code, malformed.error.cause.code)
  assert.equal(diagnostic.locations[0].match, 'syntax')
  const orchardPath = 'node_modules/everlight-engine/works/orchard.plugins.yaml'
  const pins = cli(['resolve', 'plugins', '-f', orchardPath, '--pass-through'])
  assert.deepEqual(
    pins.packages.map((p) => p.id),
    ['simulation.forest', 'gameplay.harvest', 'genre.orchard'],
  )
  assert.deepEqual(
    cli(['verify', 'packages', '-f', orchardPath, '--against', '-'], 0, JSON.stringify(pins)).value,
    { valid: true, lock: pins },
  )
  const intentFile = 'node_modules/everlight-engine/works/scout.intent.yaml'
  assert.equal(cli(['test', 'intent', '-f', intentFile], 1).observed.checks[0].actual, 71)
  const solved = cli(['solve', 'intent', '-f', intentFile]).value
  assert.equal(solved.report.checks[0].actual, 65)
  assert.equal(solved.verification.outputs, 1)
  const project = 'summit.project.json'
  cli(['create', 'project', 'summit', '--with', '-'], 0, JSON.stringify(solved.ir))
  const artifact = cli(['build', 'project', '-f', project, '--output', 'peak.json']).value
  const frame = cli(['run', 'world', '-f', 'peak.json', '--at', '8s']).value
  assert.deepEqual(cli(['run', '-f', project, '--at', '8s']).value, frame)
  assert.equal(artifact.geometry.triangles, 18432)
  assert.deepEqual(frame.outputs, solved.report.outputs)
  assert.equal(frame.simulation.values['Scout.heat'], 40)
  const goals = [
    {
      kind: 'value',
      at: '3s',
      signal: { kind: 'ref', entity: 'Scout', component: 'heat' },
      expected: 65,
    },
    { kind: 'output', at: '8s', entity: 'Scout', name: 'cold', count: 1 },
  ]
  await writeFile(
    join(dir, 'check.json'),
    JSON.stringify({ version: 1, kind: 'intent', source: solved.source, goals, choices: [] }),
  )
  const verified = cli(['test', 'world', '-f', 'peak.json', '--against', 'check.json']).value
  assert.deepEqual(verified.verification, solved.verification)
  const failedGoal = cli(
    ['test', 'world', '-f', 'peak.json', '--against', '-'],
    1,
    JSON.stringify({
      version: 1,
      kind: 'intent',
      source: solved.source,
      goals: [{ ...goals[0], expected: -2 }],
      choices: [],
    }),
  )
  assert.equal(failedGoal.error.code, 'intent.unsatisfied')
  assert.equal(failedGoal.locations[0].file, '-')
  assert.deepEqual(failedGoal.locations[0].source, ['goals', 0])
  assert.equal(failedGoal.observed.checks[0].actual, 65)
  assert.equal(cli(['find', 'capabilities', '--query', 'heat pace']).value[0].id, 'traveller')
  const screenPath = 'node_modules/@everlight/cli/examples/summit.'
  const screen = cli([
    'simulate',
    'ui',
    '-f',
    screenPath + 'ui.yaml',
    '--actions',
    screenPath + 'ui-actions.yaml',
    '--world',
    'peak.json',
    '--at',
    '8s',
  ]).value
  assert.deepEqual(screen.commands, ['camp.shelter', 'camp.map'])
  assert.deepEqual(screen.unbound, [])
  assert.equal(screen.items.find((item) => item.id === 'speed').text, '3.2')
  const lift = 'node_modules/@everlight/cli/examples/lift.'
  const simulation = ['network', '-f', lift + 'network.yaml', '--replay', lift + 'replay.json']
  const agreed = cli([
    'compose',
    'network',
    '-f',
    lift + 'network.yaml',
    '--contract',
    lift + 'contract.yaml',
    '--pass-through',
  ])
  assert.equal(agreed.contracts[0].id, 'gondola.telemetry')
  assert.equal(agreed.fields.length, 2)
  const scoped = cli(['inspect', 'network', '--stdin', '--peer', 'Bo'], 0, JSON.stringify(agreed)).value
  assert.deepEqual(
    scoped.fields.map((f) => f.field),
    ['Lift.x'],
  )
  assert.doesNotMatch(JSON.stringify(scoped), /fuel|gondola|count/)
  const visitor = cli(['inspect', ...simulation, '--peer', 'Bo']).value
  assert.deepEqual(
    visitor.fields.map(({ field }) => field),
    ['Lift.x'],
  )
  const owner = cli(['replay', ...simulation, '--peer', 'Ada', '--actions', lift + 'peer.yaml']).value
  assert.deepEqual(owner.values, { 'Lift.x': 10.01, 'Lift.count': 1 })
  assert.equal(owner.epoch, 2)
  assert.equal(owner.processed, 1)
  const authoritySave = cli([
    'create',
    'save',
    'base',
    '-f',
    lift + 'persistence.yaml',
    '--network',
    lift + 'network.yaml',
    '--replay',
    lift + 'replay.json',
    '--peer',
    'Ada',
    '--actions',
    lift + 'peer.yaml',
    '--at',
    '51ms',
    '--pass-through',
  ])
  const hostArgs = [
    'inspect',
    'network',
    '-f',
    lift + 'network.yaml',
    '--server-id',
    'dayTwo',
    '--at',
    '100ms',
    '--save',
    '-',
    '--peer',
  ]
  const resumedHost = cli([...hostArgs, 'Ada'], 0, JSON.stringify(authoritySave)).value
  assert.equal(resumedHost.session, 'dayTwo')
  assert.equal(resumedHost.processed, 0)
  assert.deepEqual(
    resumedHost.fields.map(({ value }) => value),
    [10.01, 1],
  )
  assert.deepEqual(
    cli([...hostArgs, 'Bo'], 0, JSON.stringify(authoritySave)).value.fields,
    visitor.fields,
  )
  const depot = examples + 'depot.domain.yaml',
    navigation = examples + 'home.navigate.yaml'
  const route = cli(['query', 'route', 'Drone', '-f', depot, '--navigation', navigation]).value.route
  assert.deepEqual(route.waypoints, [0, 1, 3])
  const flight = cli([
    'compose',
    'behavior',
    'Drone',
    '-f',
    navigation,
    '--domain',
    depot,
    '--otherwise',
    'land',
    '--pass-through',
  ])
  const flightOptions = { cwd: join(dir, examples), encoding: 'utf8', timeout: 15000 }
  const fromCode = JSON.parse(execFileSync(process.execPath, ['flight.mjs'], flightOptions))
  const fromDecision = JSON.parse(
    execFileSync(bin, ['--request', 'flight.command.json', '--read-only', '--json'], flightOptions),
  )
  assert.deepEqual(fromCode, flight)
  assert.deepEqual(fromDecision, flight)
  const pilot = cli(
    ['simulate', 'behavior', '--domain', depot, '--stdin'],
    0,
    JSON.stringify(flight),
  ).value
  assert.deepEqual(pilot.decision.routes[0].route, route)
  assert.equal(pilot.state.values['Drone.at'], 1)
  const domain = 'node_modules/@everlight/cli/examples/beacon.domain.yaml'
  const policy = examples + 'beacon.behavior.yaml'
  const action = cli(['simulate', 'behavior', '-f', policy, '--domain', domain, '--at', '500ms']).value
  assert.equal(action.decision.receipt.command, 'touch')
  const light = cli(['create', 'session', 'beacon', '-f', domain]).value
  const decide = ['run', 'behavior', '-f', policy, '--session', 'beacon', '--expected-revision']
  const one = cli([...decide, light.revision]).value
  const two = cli([...decide, one.revision]).value
  assert.equal(two.decision.receipt.command, 'shift')
  assert.equal(cli([...decide, two.revision], 1).error.code, 'behavior.idle')
  const replayed = cli([
    'replay',
    'domain',
    '-f',
    domain,
    '--actions',
    'node_modules/@everlight/cli/examples/beacon.actions.yaml',
  ]).value
  assert.equal(replayed.actions[0].contact.fraction, 0.5)
  assert.deepEqual(
    replayed.presentation.map((item) => item.route.kind),
    ['tone', 'flash'],
  )
  const optionalModule = join(dir, 'node_modules/@everlight/cli/dist/workspace.mjs')
  await rename(optionalModule, join(dir, 'disabled.mjs'))
  assert.equal(cli(['get', 'schemas']).value.includes('workspace'), false)
  const scout = cli(['inspect', 'entity', 'Scout', ...params, '--request-id', 'inspect-scout-001'])
  assert.equal(scout.value.status.values.speed, 3.2)
  assert.deepEqual(
    scout.value.outputs.map((o) => o.name),
    ['cold'],
  )
  assert.equal(cli(['inspect', 'entity', 'Lost', ...params], 1).error.code, 'entity.missing')
  assert.equal(
    cli(['verify', 'replay', ...params, '--against', 'works/expedition.yaml']).value.outputs,
    1,
  )
  assert.equal(
    cli(
      ['inspect', 'snapshot', '--stdin'],
      0,
      JSON.stringify(cli(['create', 'snapshot', ...params]).value),
    ).value.state.time,
    5.5,
  )
  const first = cli(['create', 'session', 'summit', ...params.slice(0, -1), '5s']).value
  const auto = [
    'simulate',
    'persistence',
    'dusk',
    '-f',
    examples + 'expedition.autosave.yaml',
    '--session',
    'summit',
    '--steps',
    '["5s","5.5s","6s","7s"]',
  ]
  const autoReport = cli(auto).value
  assert.deepEqual(
    autoReport.steps.map(({ revision }) => revision),
    [0, 1, 2, 2],
  )
  assert.equal(autoReport.savedAt, 6)
  assert.equal(cli([...auto, '--pass-through']).snapshot.tick, 6000000)
  const savePolicy = examples + 'expedition.persistence.yaml'
  const portable = cli([
    'create',
    'save',
    'night',
    '-f',
    savePolicy,
    '--session',
    'summit',
    '--pass-through',
  ])
  const targetSlot = ['slot', 'night', '-f', savePolicy]
  const saveNight = ['save', ...targetSlot, '--session', 'summit']
  assert.equal(cli([...saveNight, '--dry-run']).value.applied, false)
  assert.equal(cli(saveNight).value.source.revision, first.revision)
  assert.equal(cli(saveNight, 1).error.code, 'save.conflict')
  assert.deepEqual(cli(['export', ...targetSlot, '--pass-through']), portable)
  assert.equal(portable.kind, 'everlight.save')
  assert.equal(portable.revision, 1)
  const resumed = cli(['inspect', 'save', '--stdin', '--at', '5.5s'], 0, JSON.stringify(portable)).value
  assert.equal(resumed.state.values['Scout.speed'], 3.2)
  assert.deepEqual(resumed.outputs, scout.value.outputs)
  const reversed = cli(['inspect', 'save', '--stdin', '--at', '4s'], 1, JSON.stringify(portable))
  assert.equal(reversed.error.code, 'runtime.time')
  assert.equal(reversed.error.context.currentTick, 5000000)
  const damaged = cli(
    ['validate', 'save', '--stdin'],
    1,
    JSON.stringify({ ...portable, snapshot: { ...portable.snapshot, cursor: 77 } }),
  )
  assert.deepEqual(damaged.error.path, ['cursor'])
  assert.deepEqual(damaged.locations[0].source, ['snapshot', 'cursor'])
  const snapshot = JSON.stringify(cli(['export', 'snapshot', '--session', 'summit']).value)
  assert.deepEqual(portable.snapshot, JSON.parse(snapshot))
  assert.deepEqual(cli(['validate', 'snapshot', '--stdin'], 0, snapshot).value.state, first.state)
  const imported = cli(['import', 'session', 'branch', '--stdin'], 0, snapshot).value
  assert.deepEqual(imported.state, first.state)
  assert.equal(imported.latest, 1)
  const stepped = cli([
    'step',
    'session',
    'summit',
    '--at',
    '5.5s',
    '--expected-revision',
    first.revision,
  ]).value
  const session = ['--session', 'summit']
  assert.equal(stepped.state.values['Scout.speed'], 3.2)
  assert.deepEqual(cli(['inspect', 'entity', 'Scout', ...session]).value.status, scout.value.status)
  const page = cli([
    'get',
    'entities',
    ...session,
    '--query',
    'node_modules/@everlight/cli/examples/cold-party.query.yaml',
  ]).value
  assert.deepEqual(page.items, [{ id: 'Scout', values: { speed: 3.2, warmth: 40 } }])
  const watch = ['watch', 'events', ...session, '--after', String(first.latest), '--filter', 'output.*']
  const cold = cli(watch).value.events
  assert.deepEqual(
    cold.map((e) => e.data),
    scout.value.outputs,
  )
  assert.deepEqual(JSON.parse(execute(bin, [...watch, '--format', 'ndjson'])), cold[0])
  await writeFile(join(dir, 'watch.json'), JSON.stringify(cli([...watch, '--emit-command'])))
  assert.deepEqual(JSON.parse(execute(bin, ['--request', 'watch.json', '--format', 'ndjson'])), cold[0])
  const changes = [
    'changes',
    ...session,
    '-f',
    'node_modules/@everlight/cli/examples/party.changes.yaml',
  ]
  const preview = cli(['plan', ...changes]).value
  assert.deepEqual(preview.edit.spawned, ['Guide'])
  assert.deepEqual(cli(['apply', ...changes, '--expected-revision', stepped.revision]).value, {
    ...preview,
    applied: true,
  })
  const tracked = cli(['watch', 'entities', ...session, '--filter', 'entity.*']).value
  assert.deepEqual(
    tracked.events.map(({ event }) => event),
    ['entity.spawn', 'entity.connect'],
  )
  const guideEvent = cli(['watch', 'entity', 'Guide', ...session, '--filter', 'entity.*']).value
  assert.deepEqual(guideEvent.events, [tracked.events[0]])
  assert.equal(guideEvent.cursor, tracked.cursor)
  await copyFile(
    join(dir, 'node_modules/everlight-engine/worlds/01-boreal.json'),
    join(dir, 'boreal.json'),
  )
  assert.equal(cli(['simulate', 'world', '-f', 'boreal.json', '--at', '4s']).value.frame.t, 4)
  const file = 'node_modules/@everlight/cli/examples/boreal.edit.yaml'
  const plan = cli(['plan', '-f', file, '--pass-through'])
  assert.ok(cli(['apply', '--stdin'], 0, JSON.stringify(plan)).value.applied)
  assert.equal(cli(['inspect', 'feature', 'east-guard', '-f', 'boreal.json']).value.spec.height, 510)
  assert.equal(cli(['apply', '--stdin'], 1, JSON.stringify(plan)).error.code, 'revision.conflict')

  await rename(join(dir, 'disabled.mjs'), optionalModule)
  await mkdir(join(dir, 'worlds'))
  await copyFile(join(dir, 'boreal.json'), join(dir, 'worlds/01-boreal.json'))
  const template = 'node_modules/@everlight/cli/examples/boreal.workspace.json'
  cli(['create', 'workspace', '--workspace', '-f', template, '--output', 'comparison.json'])
  const workspacePath = 'fresh.yaml'
  let assembled = cli([
    'create',
    'workspace',
    'boreal-comparison',
    '--workspace',
    '--world',
    '01-boreal',
    '--output',
    workspacePath,
  ]).value
  for (const args of [
    ['create', 'inspector', 'pinned', '--target', 'feature/east-guard', '--x', '984', '--y', '0'],
    ['create', 'inspector', 'following', '--target', 'selection/scene', '--x', '1368', '--y', '0'],
    ['dock', 'inspector', 'following', '--to', 'pinned', '--side', 'bottom'],
  ]) {
    assembled = cli([
      ...args,
      '--workspace',
      '-f',
      workspacePath,
      '--expected-revision',
      assembled.nextRevision,
    ]).value
  }
  assert.deepEqual(assembled.after, JSON.parse(await readFile(join(dir, template), 'utf8')))
  const resolved = cli([
    'inspect',
    'workspace',
    '--workspace',
    '-f',
    'comparison.json',
    '--selection',
    'scene=west-guard',
  ]).value
  assert.deepEqual(
    resolved.tools.slice(1).map((tool) => [tool.target, tool.feature.height]),
    [
      ['east-guard', 510],
      ['west-guard', 470],
    ],
  )
  const layout = cli([
    'apply',
    'workspace',
    '--workspace',
    '-f',
    'node_modules/@everlight/cli/examples/boreal.workspace-edit.yaml',
    '--expected-revision',
    resolved.revision,
  ]).value
  assert.equal(layout.applied, true)
  assert.deepEqual(layout.after.layout.children[0].position, [-64, 32])
  const { result: direct, schema } = JSON.parse(execute(process.execPath, ['consumer.mts']))
  assert.deepEqual(
    schema,
    cli(['get', 'schema', 'command', '--resource', 'ent', '--verb', 'inspect', '--pass-through']),
  )
  assert.deepEqual(direct, scout)
  const worker = await bundleWorker(dir)
  const browser = process.argv.includes('--browser')
    ? await verifyWorker(worker, { dir, cli, params, scout })
    : undefined
  const report = {
    webTrials,
    webAudio,
    workerBytes: worker.contents.length,
    models: modelResults,
    browser,
    packages: [...packages].sort(),
    tarball,
    engine: tree.dependencies['everlight-engine'].version,
    engineSha256,
    scout: direct.value.status.values,
    studioRequired: false,
    streamedFailure: stopped.observed.events.map((e) => e.kind),
    extensionStock: [sold.before, sold.after],
    pluginPins: pins.packages,
    intentCandidates: solved.tried,
    geometry: artifact.geometry,
    verifiedFrames: verified.verification.frames,
    replica: owner.values,
    uiCommands: screen.commands,
    behavior: [one.decision.receipt.command, two.decision.receipt.command],
    route: route.waypoints,
    guide: guide.event,
    guideMs,
    guideLinks: links,
    guideSnippets: commands.length + sdk.length + extensions.length,
    guideBlocks: { commands: commands.length, sdk: sdk.length + extensions.length },
    sessionGeneration: preview.generation,
    workspaceTools: layout.after.objects.map((tool) => tool.id),
    event: cold[0].event,
  }
  await writeFile(join(output, 'consumer.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(report)
}
try {
  await verifyInstallation()
} finally {
  await rm(dir, { recursive: true, force: true })
}
