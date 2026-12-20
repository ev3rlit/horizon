// Use the installed SDK and example in a real browser worker. There is no
// Studio frontend, Node compatibility layer, display service or HTTP server.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { parse as parseYaml } from 'yaml'
import { deckInputs } from './deck-inputs.mjs'
import { ridgeInputs } from './ridge-inputs.mjs'
import { assertEffect, sprayInputs, burstInputs, contactInputs } from './vfx-inputs.mjs'
import { gaitInputs } from './gait-inputs.mjs'

export async function bundleWorker(dir) {
  const built = await build({
    absWorkingDir: dir,
    entryPoints: ['node_modules/@everlight/cli/examples/worker.mjs'],
    platform: 'browser',
    format: 'esm',
    target: 'es2023',
    bundle: true,
    metafile: true,
    write: false,
  })
  const inputs = Object.keys(built.metafile.inputs)
  assert.ok(inputs.includes('node_modules/@everlight/cli/dist/index.mjs'))
  assert.ok(inputs.includes('node_modules/everlight-engine/dist/core/authoring.js'))
  for (const path of inputs) {
    assert.ok(path.startsWith('node_modules/'), path)
    assert.doesNotMatch(
      path,
      /\/(@everlight\/cli\/dist\/(?:node|workspace|cli|everlight)\.mjs|studio|react|three|electron|playwright|tsx|vite)(\/|$)/,
    )
  }
  assert.equal(built.outputFiles.length, 1)
  for (const file of Object.values(built.metafile.outputs)) assert.deepEqual(file.imports, [])
  return built.outputFiles[0]
}

// Node and Chrome differ in the last bits of the trigonometric results for
// these three poses. Keep all other joints, positions and solver data exact.
export function assertWorkerResponse(actual, expected) {
  const id = expected.requestId
  if (!['grip-preview', 'leg-timeline', 'leg-contact'].includes(id))
    return assert.deepEqual(actual, expected)
  const checked = structuredClone(actual)
  function compare(joint, reference, label, tolerance = Number.EPSILON) {
    assert.equal(joint.rotation.length, 4)
    assert.equal(reference.rotation.length, 4)
    for (const [index, value] of joint.rotation.entries()) {
      assert.ok(
        Number.isFinite(value) && Math.abs(value - reference.rotation[index]) <= tolerance,
        label + '.rotation[' + index + '] differs from the Node pose',
      )
    }
    joint.rotation = reference.rotation
  }
  if (id === 'grip-preview') {
    for (const name of ['Elbow', 'Wrist'])
      compare(
        checked.value.posture.pose.joints[name],
        expected.value.posture.pose.joints[name],
        name,
        2 * Number.EPSILON,
      )
  } else if (id === 'leg-contact') {
    for (const name of ['Knee', 'Ankle', 'Sole'])
      compare(checked.value.pose.joints[name], expected.value.pose.joints[name], name)
  } else {
    assert.equal(checked.value.frames.length, expected.value.frames.length)
    for (const [index, frame] of checked.value.frames.entries())
      compare(frame.tip, expected.value.frames[index].tip, 'tip at ' + index)
  }
  assert.deepEqual(checked, expected)
}

export async function verifyWorker(bundle, { dir, cli, params, scout }) {
  const { chromium } = await import('playwright')
  const get = (path) => readFile(path, 'utf8')
  const example = 'node_modules/@everlight/cli/examples/inspect-scout.command.json'
  const request = JSON.parse(await get(join(dir, example)))
  assert.deepEqual(cli(['--request', example]), scout)
  const files = await Promise.all(
    [request.arguments.file, request.arguments.replay].map(async (name) => [
      name,
      await get(join(dir, name)),
    ]),
  )
  const earlier = { ...request, requestId: 'early', arguments: { ...request.arguments, at: '5s' } }
  const invalid = { ...request, requestId: 'missing', resource: { kind: 'entity', id: 'Lost' } }
  const denied = {
    ...request,
    requestId: 'denied',
    verb: 'create',
    resource: { kind: 'session', id: 'readonly' },
    arguments: { file: request.arguments.file },
  }
  const wrong = { ...request, requestId: 'other', context: { ...request.context, project: '..' } }
  const resources = {
    ...request,
    requestId: 'discover',
    verb: 'get',
    resource: { kind: 'resources' },
    arguments: {},
  }
  const name = 'partial.yaml'
  const raw = '# 북쪽 🏔️\r\nversion: 1\r\ncompose:\r\n  - use: tra'
  await writeFile(join(dir, name), raw)
  files.push([name, raw])
  const language = ['complete', 'diagnose', 'validate'].map((verb) => ({
    ...request,
    requestId: verb,
    verb,
    resource: { kind: 'source' },
    arguments: { file: name },
  }))
  const story = 'node_modules/everlight-engine/works/orchard.scenario.yaml'
  const selection = 'node_modules/everlight-engine/works/orchard.plugins.yaml'
  for (const key of [story, selection]) files.push([key, await get(join(dir, key))])
  const selected = [
    {
      ...request,
      requestId: 'orchard',
      resource: { kind: 'entity', id: 'Pear' },
      arguments: { file: story, plugins: selection, at: '3s' },
    },
    {
      ...request,
      requestId: 'unselected',
      resource: { kind: 'entity', id: 'Pear' },
      arguments: { file: story, at: '3s' },
    },
    {
      ...request,
      requestId: 'selected',
      verb: 'validate',
      resource: { kind: 'source' },
      arguments: { file: story, plugins: selection },
    },
    {
      ...request,
      requestId: 'lock',
      verb: 'resolve',
      resource: { kind: 'plugins' },
      arguments: { file: selection },
    },
    {
      ...request,
      requestId: 'failures',
      verb: 'explain',
      resource: { kind: 'failures', id: 'Harvest/Pear#0' },
      arguments: { file: story, plugins: selection, locations: true },
    },
  ]
  const pipelinePath = 'scout.pipeline.json'
  const { file, ...playback } = request.arguments
  const pipeline = JSON.stringify({
    kind: 'everlight.pipeline',
    version: 1,
    steps: [
      {
        ...request,
        requestId: 'compile',
        verb: 'compile',
        resource: { kind: 'game' },
        arguments: { file, passThrough: true },
      },
      { ...request, arguments: { ...playback, stdin: true } },
    ],
  })
  await writeFile(join(dir, pipelinePath), pipeline)
  files.push([pipelinePath, pipeline])
  const run = {
    ...request,
    requestId: 'pipe',
    verb: 'run',
    resource: { kind: 'pipeline' },
    arguments: { file: pipelinePath },
  }
  const kiosk = 'node_modules/@everlight/cli/examples/counter.'
  const authority = cli([
    'compose',
    'network',
    '-f',
    kiosk + 'domain.yaml',
    '--with',
    kiosk + 'fields.yaml',
    '--contract',
    kiosk + 'contract.yaml',
    '--grants',
    kiosk + 'grants.yaml',
    '--pass-through',
  ])
  await writeFile(join(dir, 'kiosk.json'), JSON.stringify(authority))
  for (const key of ['kiosk.json', kiosk + 'recover.yaml']) files.push([key, await get(join(dir, key))])
  const network = ['Ada', 'Bo'].map((peer) => ({
    ...request,
    requestId: 'orders-' + peer,
    verb: 'replay',
    resource: { kind: 'network' },
    arguments: { file: 'kiosk.json', peer, actions: kiosk + 'recover.yaml' },
  }))
  const fresh = cli(['create', 'room', 'market', '-f', 'kiosk.json']).value
  const paid = cli([
    'run',
    'room',
    'market',
    '--peer',
    'Ada',
    '--action',
    'buy',
    '--value',
    '3',
    '--expected-revision',
    fresh.revision,
  ]).value
  assert.equal(paid.outcome, 'accepted')
  const archive = '.everlight.room.market.json'
  files.push([archive, await get(join(dir, archive))])
  const builtins = 'node_modules/@everlight/cli/examples/'
  const coast = builtins + 'coast.streaming.yaml',
    route = builtins + 'coast.actions.yaml',
    harbor = builtins + 'harbor.game.yaml'
  const assets = 'assets.json'
  await writeFile(join(dir, assets), JSON.stringify({ harbor }))
  const depart = builtins + 'coast.depart.yaml'
  const arrive = builtins + 'coast.return.yaml'
  const voyage = 'voyage.pipeline.json'
  const stream = {
    ...request,
    verb: 'replay',
    resource: { kind: 'streaming' },
  }
  await writeFile(
    join(dir, voyage),
    JSON.stringify({
      kind: 'everlight.pipeline',
      version: 1,
      steps: [
        {
          ...stream,
          requestId: 'depart',
          arguments: { file: coast, actions: depart, assets, seed: 7, passThrough: true },
        },
        {
          ...stream,
          requestId: 'arrive',
          arguments: { file: coast, actions: arrive, assets, saves: '-' },
        },
      ],
    }),
  )
  for (const key of [coast, route, harbor, assets, depart, arrive, voyage])
    files.push([key, await get(join(dir, key))])
  const large = 'invalid-posts.json'
  const incorrect = JSON.stringify({
    version: 1,
    systems: [],
    entities: [0, 1, 2].map((i) => ({
      kind: 'entity',
      id: 'Post' + i,
      rules: [],
      components: Array.from({ length: i === 2 ? 3 : 120 }, (_, n) => 120 * i + n),
    })),
  })
  await writeFile(join(dir, large), incorrect)
  files.push([large, incorrect])
  const ferry = 'node_modules/@everlight/cli/examples/ferry.game.yaml'
  const tickets = 'node_modules/@everlight/cli/examples/ferry.replay.json'
  const booking = 'ferry.recording.json'
  const specification = cli(['create', 'recording', '-f', ferry, '--replay', tickets]).value
  await writeFile(join(dir, booking), JSON.stringify(specification))
  for (const key of [ferry, tickets, booking]) files.push([key, await get(join(dir, key))])
  const survey = 'ferry.trials.json'
  const surveyArgs = { file: booking, game: ferry, signals: ['Counter.stock'], seeds: [7, 3] }
  const manifest = cli([
    'create',
    'trials',
    'morning',
    '-f',
    booking,
    '--game',
    ferry,
    '--seeds',
    '[7,3]',
    '--signals',
    '["Counter.stock"]',
  ]).value
  await writeFile(join(dir, survey), JSON.stringify(manifest))
  files.push([survey, JSON.stringify(manifest)])
  const views = [
    {
      ...request,
      requestId: 'summary',
      verb: 'inspect',
      resource: { kind: 'room' },
      arguments: { file: archive, at: '1s' },
    },
    {
      ...request,
      requestId: 'inventory',
      verb: 'inspect',
      resource: { kind: 'room' },
      arguments: { file: archive, peer: 'Bo' },
    },
    {
      ...request,
      requestId: 'coast',
      verb: 'replay',
      resource: { kind: 'streaming' },
      arguments: { file: coast, actions: route, assets, seed: 7 },
    },
    { ...run, requestId: 'voyage', arguments: { file: voyage } },
    {
      ...request,
      requestId: 'many-errors',
      verb: 'diagnose',
      resource: { kind: 'source' },
      arguments: { file: large },
    },
    {
      ...request,
      requestId: 'booking',
      verb: 'create',
      resource: { kind: 'recording' },
      arguments: { file: ferry, replay: tickets },
    },
    {
      ...request,
      requestId: 'departures',
      verb: 'replay',
      resource: { kind: 'recording' },
      arguments: { file: booking, game: ferry, offset: 1 },
    },
    {
      ...request,
      requestId: 'checked',
      verb: 'verify',
      resource: { kind: 'recording' },
      arguments: { file: booking, game: ferry },
    },
    {
      ...request,
      requestId: 'group',
      verb: 'create',
      resource: { kind: 'trials', id: 'morning' },
      arguments: surveyArgs,
    },
    {
      ...request,
      requestId: 'selected-signals',
      verb: 'run',
      resource: { kind: 'trials' },
      arguments: { file: survey },
    },
    {
      ...request,
      requestId: 'preview-recordings',
      verb: 'preview',
      resource: { kind: 'source' },
      arguments: { file: survey, at: '500ms' },
    },
    {
      ...request,
      requestId: 'validate-grid',
      verb: 'validate',
      resource: { kind: 'source' },
      arguments: { file: coast },
    },
    {
      ...request,
      requestId: 'bounded-observation',
      verb: 'compile',
      resource: { kind: 'trials' },
      arguments: { file: survey, at: '500ms' },
    },
  ]
  const interrupted = {
    ...request,
    requestId: 'interrupted-recordings',
    verb: 'preview',
    resource: { kind: 'source' },
    arguments: { file: survey, at: '1s' },
  }
  const archery = {
    file: builtins + 'archery.scenario.yaml',
    plugins: builtins + 'archery.plugins.yaml',
  }
  const rangeStory = await get(join(dir, archery.file))
  files.push([archery.file, rangeStory], [archery.plugins, await get(join(dir, archery.plugins))])
  const bakery = builtins + 'bakery.game.yaml'
  const loaves = builtins + 'bakery.replay.json'
  files.push([bakery, await get(join(dir, bakery))], [loaves, await get(join(dir, loaves))])
  const guideProject = await get(join(dir, 'guide-project'))
  async function guideData(prefix, names) {
    const documents = {}
    for (const name of names) {
      const file = prefix + '.' + name + '.json'
      const data = await get(join(guideProject, file))
      // The reference CLI reads from dir and the Worker reads the file map.
      await writeFile(join(dir, file), data, { flag: 'wx' })
      files.push([file, data])
      documents[name] = JSON.parse(data)
    }
    return documents
  }
  const bow = await guideData('bow', ['game', 'first', 'due', 'left', 'can-fire', 'cooldown', 'cost'])
  const depot = await guideData('depot', ['game', 'qty', 'wait', 'half', 'reserve', 'whole', 'pairs'])
  const cart = await guideData('cart', ['mud', 'saved', 'right'])
  await guideData('gate', ['game'])
  const linked = JSON.parse(await get(join(guideProject, 'depot.linked.json'))).value
  const [batch] = linked.bindings
  const inventory = 'outdated-bakery.game.yaml'
  const outdated = (await get(join(dir, bakery)))
    .replace('id: flour', 'id: meal')
    .replace('id: starter', 'id: culture')
  await writeFile(join(dir, inventory), outdated)
  files.push([inventory, outdated])
  const stockId = [
    'entities',
    0,
    'rules',
    0,
    'effects',
    0,
    'handlers',
    0,
    'effects',
    0,
    'value',
    'right',
    'left',
    'id',
  ]
  const earlyShot = 'early.scenario.yaml'
  const refusedStory = rangeStory.replace('at: 250ms', 'at: 249.999ms')
  await writeFile(join(dir, earlyShot), refusedStory)
  files.push([earlyShot, refusedStory])
  const drill = 'archery.calls.json'
  const declared = parseYaml(rangeStory).compose
  await writeFile(join(dir, drill), JSON.stringify(declared))
  files.push([drill, JSON.stringify(declared)])
  const cargo = builtins + 'cargo.game.yaml'
  files.push([cargo, await get(join(dir, cargo))])
  const inbound = 'cargo-inputs.json'
  const shipment = JSON.stringify([
    { at: 0, event: 'receive', entity: 'West', value: { crates: 3, kg: 2.5 } },
  ])
  await writeFile(join(dir, inbound), shipment)
  files.push([inbound, shipment])
  const dispatch = { event: 'receive', entity: 'West', value: { crates: 3, kg: 2.5 } }
  const freightFile = 'freight.batch.json'
  const remaining = 'freight.remaining.json'
  const manifestData = JSON.stringify({
    kind: 'batch',
    version: 1,
    items: [dispatch, { event: 'adjust', entity: 'West', value: -1.5 }],
  })
  await writeFile(join(dir, freightFile), manifestData)
  files.push([freightFile, manifestData])
  const prefix = {
    ...request,
    requestId: 'partial-load',
    verb: 'simulate',
    resource: { kind: 'batch' },
    arguments: { file: freightFile, game: cargo, limit: 1, emit: 'continuation' },
  }
  const savedLoad = JSON.stringify(
    cli(['--request', '-', '--read-only'], 0, JSON.stringify(prefix)).value,
  )
  await writeFile(join(dir, remaining), savedLoad)
  files.push([remaining, savedLoad])
  const shopPath = builtins + 'shop.domain.yaml'
  const sourceText = await get(join(dir, shopPath))
  files.push([shopPath, sourceText])
  const shopNetwork = 'orders.network.json'
  const clientActions = 'orders.actions.json'
  const publicOrder = { quantity: 3, freight: 2.5 }
  const online = cli([
    'compose',
    'network',
    '-f',
    shopPath,
    '--with',
    builtins + 'shop.fields.yaml',
    '--grants',
    builtins + 'shop.grants.yaml',
  ]).value
  const sendOrder = [
    { kind: 'act', id: 'buy', value: publicOrder, at: 0, lostReplies: 3, onUnavailable: 'confirm' },
  ]
  for (const [path, data] of [
    [shopNetwork, online],
    [clientActions, sendOrder],
  ]) {
    const text = JSON.stringify(data)
    await writeFile(join(dir, path), text)
    files.push([path, text])
  }
  const malformedRequest = 'mistyped.command.json'
  const malformedText = JSON.stringify({ ...request, arguments: { ...request.arguments, at: 5 } })
  await writeFile(join(dir, malformedRequest), malformedText)
  files.push([malformedRequest, malformedText])
  const lens = builtins + 'survey.game.yaml'
  files.push([lens, await get(join(dir, lens))])
  const walkParts = builtins + 'walker.parts.yaml'
  const runParts = builtins + 'runner.replacements.yaml'
  const sprintRule = builtins + 'sprint.rule.yaml'
  const lapRule = builtins + 'lap.rule.yaml'
  for (const file of [walkParts, runParts, sprintRule, lapRule])
    files.push([file, await get(join(dir, file))])
  const idle = 'idle.entity.json'
  const walker = 'walker.entity.json'
  const idleBody = JSON.stringify(cli(['create', 'entity', 'Walker']).value)
  await writeFile(join(dir, idle), idleBody)
  files.push([idle, idleBody])
  const walkBody = JSON.stringify(
    cli(['compose', 'entity', 'Walker', '-f', idle, '--with', walkParts]).value,
  )
  await writeFile(join(dir, walker), walkBody)
  files.push([walker, walkBody])
  const pace = 'pace.system.json'
  const paceBody = JSON.stringify(
    cli(['create', 'system', 'Pace', '--query', '["distance","stride"]', '-f', sprintRule]).value,
  )
  await writeFile(join(dir, pace), paceBody)
  files.push([pace, paceBody])
  const cruiseFile = builtins + 'cruise.measure.yaml'
  files.push([cruiseFile, await get(join(dir, cruiseFile))])
  const surface = Buffer.alloc(2 * 25)
  for (let index = 0; index < 25; index++) surface.writeUInt16LE((1024 + 300 + index) * 8, index * 2)
  const relief = gzipSync(surface)
  await writeFile(join(dir, 'Survey.r16.gz'), relief)
  files.push(['./Survey.r16.gz', [...relief]])
  const air = builtins + 'ridge.air.json'
  const summitPoint = builtins + 'ridge.point.json'
  const ridgeColumns = builtins + 'ridge.route.yaml'
  const landingFile = 'landing.inspector.json'
  const landingPanel = cli(['create', 'inspection', 'Landing', '--base', 'surface']).value
  const landingSource = JSON.stringify(landingPanel)
  await writeFile(join(dir, landingFile), landingSource)
  files.push([landingFile, landingSource])
  const rampFile = builtins + 'ramp.surface.json'
  const dockPoint = builtins + 'dock.point.json'
  const dockRoute = builtins + 'dock.route.yaml'
  const extraBus = 'wind-preview.json'
  const audition = JSON.stringify({
    kind: 'bus',
    id: 'preview',
    input: { kind: 'sampleSource', asset: 'wind', loop: false },
    stages: [],
  })
  await writeFile(join(dir, extraBus), audition)
  files.push([extraBus, audition])
  const deckController = builtins + 'deck.controller.yaml'
  const deckCross = builtins + 'cross.move.yaml'
  const valleyGraph = builtins + 'valley.audioGraph.yaml'
  const valleyLevels = builtins + 'valley.levels.yaml'
  for (const file of [valleyGraph, valleyLevels, deckController, deckCross])
    files.push([file, await get(join(dir, file))])
  const visitorCommands = deckInputs(
    deckController,
    parseYaml(await get(join(dir, deckController))),
    parseYaml(await get(join(dir, deckCross))),
  )
  for (const [file, content] of visitorCommands.files) {
    await writeFile(join(dir, file), content)
    files.push([file, content])
  }
  const watchGame = builtins + 'watch.game.json'
  const watchReplay = builtins + 'watch.replay.json'
  for (const file of [watchGame, watchReplay]) files.push([file, await get(join(dir, file))])
  const watchFile = builtins + 'watch.soundtrack.json'
  const watchSamples = builtins + 'watch.sources.yaml'
  files.push([watchSamples, await get(join(dir, watchSamples))])
  const watchText = await get(join(dir, watchFile))
  files.push([watchFile, watchText])
  const recorded = JSON.parse(watchText)
  const watchReports = 'watch-outputs.json'
  const watchSignals = JSON.stringify(recorded.outputs)
  files.push([watchReports, watchSignals])
  await writeFile(join(dir, watchReports), watchSignals)
  const portScore = builtins + 'port.music.yaml'
  files.push([portScore, await get(join(dir, portScore))])
  const unfinishedScore = 'dusk.arrangement.json'
  await writeFile(join(dir, unfinishedScore), '{}')
  files.push([unfinishedScore, '{}'])
  const formsFile = builtins + 'harbor.schemaSet.yaml'
  files.push([formsFile, await get(join(dir, formsFile))])
  const sprayFile = builtins + 'spray.vfx.yaml'
  const deckHit = builtins + 'deck.emission.json'
  const splash = { file: sprayFile, emission: deckHit }
  const sprayDeclaration = parseYaml(await get(join(dir, sprayFile)))
  const ricochetFile = builtins + 'ricochet.vfx-sequence.json'
  const ricochetSource = await get(join(dir, ricochetFile))
  files.push([ricochetFile, ricochetSource])
  // A zero-width spray makes the cross-platform velocity comparison exact.
  const doubleSpray = 'double-spray.json'
  const shower = JSON.stringify({ ...JSON.parse(ricochetSource), effect: sprayDeclaration })
  await writeFile(join(dir, doubleSpray), shower)
  files.push([doubleSpray, shower])
  const drops = sprayInputs(sprayDeclaration)
  const brass = burstInputs(ricochetFile, JSON.parse(ricochetSource))
  const plateFile = builtins + 'plate.domain.json'
  files.push([plateFile, await get(join(dir, plateFile))])
  const beaconDomain = builtins + 'beacon.domain.yaml'
  const beaconActions = builtins + 'beacon.actions.yaml'
  for (const file of [beaconDomain, beaconActions]) files.push([file, await get(join(dir, file))])
  const plate = contactInputs(plateFile)
  const effectExamples = [...drops.examples, ...brass.examples, ...plate.examples]
  for (const [name, content] of [...drops.files, ...brass.files, ...plate.files]) {
    files.push([name, content])
    await writeFile(join(dir, name), content)
  }
  const sprayOverride = 'spray-override.json'
  const streaks = cli(['create', 'vfx-layer', 'water', '--preset', 'sparks', '--count', '6']).value
  files.push([sprayOverride, JSON.stringify(streaks)])
  await writeFile(join(dir, sprayOverride), JSON.stringify(streaks))
  const sampledDeck = 'sampled-deck.json'
  const dockSurface = cli(['query', 'surface', '-f', rampFile, '--point', dockPoint]).value
  files.push([sampledDeck, JSON.stringify(dockSurface)])
  await writeFile(join(dir, sampledDeck), JSON.stringify(dockSurface))
  const ramp = JSON.parse(await get(join(dir, rampFile)))
  const deckFile = 'dock-field.json'
  const radiusFile = 'dock-radius.json'
  for (const [name, part] of [
    [deckFile, ramp.field],
    [radiusFile, ramp.radius],
  ]) {
    const bytes = JSON.stringify(part)
    await writeFile(join(dir, name), bytes)
    files.push([name, bytes])
  }
  for (const key of [air, summitPoint, ridgeColumns, rampFile, dockPoint, dockRoute, sprayFile, deckHit])
    files.push([key, await get(join(dir, key))])
  for (const [name, content] of await ridgeInputs(builtins, cli)) {
    await writeFile(join(dir, name), content)
    files.push([name, content])
  }
  for (const [name, content] of await gaitInputs(
    builtins,
    (argv, data) => cli(argv, 0, JSON.stringify(data)).value,
  )) {
    await writeFile(join(dir, name), content)
    files.push([name, content])
  }
  const calendarFile = 'works/expedition.clock.yaml'
  files.push([calendarFile, await get(join(dir, calendarFile))])
  const wiringFile = builtins + 'gravity.signals.yaml'
  files.push([wiringFile, await get(join(dir, wiringFile))])
  const wiringDoc = parseYaml(await get(join(dir, wiringFile)))
  const [sound, gauge] = wiringDoc.bindings
  const drop = builtins + 'fall.scenario.yaml'
  const fall = parseYaml(await get(join(dir, drop)))
  for (const [name, value] of Object.entries({
    'stage.json': wiringDoc.game,
    'drop.clock.json': fall.clock,
    'drop.parts.json': [...fall.compose, ...fall.inputs, fall.wiring],
    'sound.json': sound,
    'body.entity.json': wiringDoc.game.entities.find((e) => e.id === sound.target.ref.entity),
    'body.input.json': sound.target,
    'body.range.json': sound.target.range,
    'level.signal.json': { ...sound.signal, steps: [] },
    'level.ranges.json': { from: sound.signal.steps[1].from, to: sound.signal.steps[1].to },
    'stage.wiring.json': { kind: 'wiring', id: wiringDoc.id, bindings: [sound, gauge] },
    'gauge.json': gauge,
    'partial.signals.json': { ...wiringDoc, bindings: [sound] },
  })) {
    const body = JSON.stringify(value)
    await writeFile(join(dir, name), body)
    files.push([name, body])
  }
  const summit = 'summit.snapshot.json'
  const formula = builtins + 'scout.formula.yaml'
  const snapshot = cli([
    'create',
    'snapshot',
    '-f',
    request.arguments.file,
    '--replay',
    request.arguments.replay,
    '--at',
    '5s',
  ]).value
  await writeFile(join(dir, summit), JSON.stringify(snapshot))
  const coldFilter = builtins + 'cold.predicate.yaml'
  for (const input of [summit, formula, coldFilter]) files.push([input, await get(join(dir, input))])
  const music = builtins + 'music.meter.yaml'
  const stone = builtins + 'stone.motion.yaml'
  const gaitTree = builtins + 'gait.blendTree.yaml'
  const gaitTargets = builtins + 'gait.inlets.yaml'
  const healthGame = builtins + 'health.game.yaml',
    healthReplay = builtins + 'health.replay.json'
  for (const file of [healthGame, healthReplay]) files.push([file, await get(join(dir, file))])
  const arrival = builtins + 'arrival.playhead.yaml'
  const liftClock = builtins + 'lift.playhead.yaml',
    liftInputs = builtins + 'lift.controls.json'
  const bellGame = builtins + 'bell.game.yaml',
    bellReplay = builtins + 'bell.replay.json'
  for (const file of [gaitTree, gaitTargets, liftClock, liftInputs, bellGame, bellReplay, arrival])
    files.push([file, await get(join(dir, file))])
  const rippleTime = builtins + 'ripple.elapsed.yaml'
  files.push([rippleTime, await get(join(dir, rippleTime))])
  const stride = builtins + 'stride.clip.yaml'
  files.push([stride, await get(join(dir, stride))])
  const lift = builtins + 'lift.track.yaml'
  files.push([lift, await get(join(dir, lift))])
  const walkerSkeleton = builtins + 'walker.skeleton.yaml'
  const panelFile = builtins + 'scout.inspector.yaml'
  const statusFile = 'scout-state.json'
  await writeFile(join(dir, statusFile), JSON.stringify(scout))
  files.push([panelFile, await get(join(dir, panelFile))], [statusFile, JSON.stringify(scout)])
  const freeStep = builtins + 'free-step.rig.yaml'
  files.push([freeStep, await get(join(dir, freeStep))])
  const legAimFile = 'leg.reach.json'
  const legGoalFile = 'leg.projected.json'
  const legRigFile = 'leg.rig.json'
  const legChain = cli([
    'create',
    'two-bone',
    '--root',
    'Hip',
    '--hinge',
    'Knee',
    '--tip',
    'Ankle',
    '--pole',
    'z',
  ]).value
  const legAim = cli(
    ['create', 'reach', '--stdin', '--target', 'Guide'],
    0,
    JSON.stringify(legChain),
  ).value
  const legGoal = cli(
    [
      'compose',
      'constraint',
      '--stdin',
      '--surface',
      rampFile,
      '--drive',
      'lift',
      '--align-to-normal',
      'y',
    ],
    0,
    JSON.stringify(legAim),
  ).value
  const linkedStep = cli(
    ['compose', 'rig', '-f', freeStep, '--with', '-'],
    0,
    JSON.stringify(legGoal),
  ).value
  for (const [name, body] of [
    [legAimFile, legAim],
    [legGoalFile, legGoal],
    [legRigFile, linkedStep],
  ]) {
    const data = JSON.stringify(body)
    await writeFile(join(dir, name), data)
    files.push([name, data])
  }
  const grip = builtins + 'grab.rig.yaml'
  files.push([grip, await get(join(dir, grip))])
  const rigFile = 'walker.rig.json'
  const linkedRig = JSON.stringify(
    cli(['create', 'rig', '-f', walkerSkeleton, '--motion', stride]).value,
  )
  await writeFile(join(dir, rigFile), linkedRig)
  files.push([rigFile, linkedRig])
  const timesFile = 'steps.yaml'
  const times = '- at: 250ms\n- at: 0\n- at: 250ms\n'
  await writeFile(join(dir, timesFile), times)
  files.push([timesFile, times])
  const channelsFile = 'walk.pose.json'
  const walking = JSON.stringify(cli(['query', 'clip', '-f', stride, '--at', '250ms']).value)
  await writeFile(join(dir, channelsFile), walking)
  files.push([walkerSkeleton, await get(join(dir, walkerSkeleton))], [channelsFile, walking])
  const liftSignal = 'height.signal.json'
  const liftTime = cli(['compile', 'playhead', '-f', arrival, '--emit', 'time']).value
  const heightSignal = JSON.stringify(
    cli(['connect', 'track', '-f', lift, '--signal', '-'], 0, JSON.stringify(liftTime)).value,
  )
  await writeFile(join(dir, liftSignal), heightSignal)
  files.push([liftSignal, heightSignal])
  const liftUi = builtins + 'lift.ui.yaml',
    pitchFile = 'pitch.signal.json',
    dialFile = 'dial.ui.json',
    sceneFile = 'dial.world.json'
  const pitchAngle = JSON.stringify(
    cli(
      ['connect', 'clip', '-f', stride, '--channel', 'pitch', '--signal', '-'],
      0,
      JSON.stringify(liftTime),
    ).value,
  )
  const dial = JSON.stringify(
    cli(['connect', 'ui', 'needle', '-f', liftUi, '--game', arrival, '--rotation', '-'], 0, pitchAngle)
      .value,
  )
  const background = JSON.parse(await get(join(dir, builtins + 'starter.world.json')))
  const dialGame = cli(['compile', 'playhead', '-f', arrival, '--emit', 'game']).value
  const lookout = { id: 'look', label: '전망대', frame: 24, eye: [3, 5, 7], target: [3, 5, 4], fov: 43 }
  const sceneData = JSON.stringify({
    ...background,
    bookmarks: [lookout],
    simulation: { game: dialGame, bindings: [] },
  })
  files.push([liftUi, await get(join(dir, liftUi))])
  for (const [name, contents] of [
    [pitchFile, pitchAngle],
    [dialFile, dial],
    [sceneFile, sceneData],
  ]) {
    await writeFile(join(dir, name), contents)
    files.push([name, contents])
  }
  const stageGame = 'platform-source.json'
  const stageDoc = cli(['create', 'game', '-f', builtins + 'stage.entity.yaml']).value
  await writeFile(join(dir, stageGame), JSON.stringify(stageDoc))
  const playhead = 'now.signal.json'
  const playheadDoc = JSON.stringify(
    cli(['export', 'port', 'Stage.elapsed', '-f', stageGame, '--emit', 'signal']).value,
  )
  await writeFile(join(dir, playhead), playheadDoc)
  files.push([playhead, playheadDoc])
  const rigInlets = builtins + 'ankle.inlets.yaml'
  files.push([rigInlets, await get(join(dir, rigInlets))])
  const ledge = builtins + 'ledge.floor.yaml'
  const landing = 'landing.motion.json'
  const supported = JSON.stringify(cli(['compose', 'motion', '-f', stone, '--floor', ledge]).value)
  await writeFile(join(dir, landing), supported)
  for (const input of [music, stone, drop, ledge, landing])
    files.push([input, await get(join(dir, input))])
  const chorus = builtins + 'chorus.pcm.yaml'
  files.push([chorus, await get(join(dir, chorus))])
  const choir = 'chorus.f32le'
  const bytes = Buffer.alloc(8 * 4)
  ;[0.5, -0.5, -0.5, 0.5, 0, 0, 0, 0].forEach((sample, i) => bytes.writeFloatLE(sample, i * 4))
  await writeFile(join(dir, choir), bytes)
  files.push([choir, [...bytes]])
  const overflow = 'overflow.motion.json'
  const falling = parseYaml(await get(join(dir, stone)))
  falling.clock.trigger.count = 1
  falling.height.value = falling.velocity.value = Number.MAX_VALUE
  const fault = JSON.stringify(falling)
  await writeFile(join(dir, overflow), fault)
  files.push([overflow, fault])
  const freight = [
    {
      ...request,
      requestId: 'walk-speed',
      verb: 'export',
      resource: { kind: 'blend-stop', id: '1' },
      arguments: { file: gaitTree, emit: 'measure' },
    },
    {
      ...request,
      requestId: 'tree-profile',
      verb: 'preview',
      resource: { kind: 'source' },
      arguments: { file: gaitTree, at: '500ms' },
    },
    {
      ...request,
      requestId: 'lift-operations',
      verb: 'get',
      resource: { kind: 'control' },
      arguments: { file: liftClock },
    },
    {
      ...request,
      requestId: 'lift-extract',
      verb: 'export',
      resource: { kind: 'control', id: '3' },
      arguments: { file: liftClock, emit: 'seconds' },
    },
    {
      ...request,
      requestId: 'bell-due',
      verb: 'inspect',
      resource: { kind: 'timer', id: 'Bell#notify' },
      arguments: { file: bellGame, replay: bellReplay, at: '625ms' },
    },
    {
      ...request,
      requestId: 'panel-trigger',
      verb: 'create',
      resource: { kind: 'trigger' },
      arguments: { mode: 'changed', value: 'Beacon.health', direction: 'decrease' },
    },
    {
      ...request,
      requestId: 'panel-hit',
      verb: 'explain',
      resource: { kind: 'rule', id: 'Panel#hit' },
      arguments: { file: healthGame },
    },
    {
      ...request,
      requestId: 'health-play',
      verb: 'replay',
      resource: { kind: 'game' },
      arguments: { file: healthGame, replay: healthReplay, tick: 750000 },
    },
    {
      ...request,
      requestId: 'bell-exact',
      verb: 'simulate',
      resource: { kind: 'game' },
      arguments: { file: bellGame, replay: bellReplay, tick: 750000 },
    },
    {
      ...request,
      requestId: 'build-deadline',
      verb: 'create',
      resource: { kind: 'trigger' },
      arguments: { mode: 'deadline', value: 'due' },
    },
    {
      ...request,
      requestId: 'cue-trigger',
      verb: 'create',
      resource: { kind: 'trigger' },
      arguments: { mode: 'frequency', count: 3, window: '2s' },
    },
    {
      ...request,
      requestId: 'lift-control',
      verb: 'replay',
      resource: { kind: 'playhead' },
      arguments: { file: liftClock, replay: liftInputs, at: '1500ms' },
    },
    {
      ...request,
      requestId: 'lift-ui',
      verb: 'connect',
      resource: { kind: 'ui', id: 'needle' },
      arguments: { file: liftUi, game: arrival, rotation: pitchFile },
    },
    {
      ...request,
      requestId: 'lift-dial',
      verb: 'inspect',
      resource: { kind: 'ui' },
      arguments: { file: dialFile, world: sceneFile, at: '1s' },
    },
    {
      ...request,
      requestId: 'readout-new',
      verb: 'create',
      resource: { kind: 'readout', id: 'wind' },
      arguments: {
        label: '풍속',
        path: ['data', 1],
        prefix: '북풍 ',
        suffix: ' m/s',
        labels: { 0: '고요' },
      },
    },
    {
      ...request,
      requestId: 'readout-base',
      verb: 'create',
      resource: { kind: 'inspection', id: 'Altitude' },
      arguments: { base: 'surface' },
    },
    {
      ...request,
      requestId: 'readout-current',
      verb: 'export',
      resource: { kind: 'readout', id: 'heat' },
      arguments: { file: panelFile },
    },
    {
      ...request,
      requestId: 'readout-remove',
      verb: 'compose',
      resource: { kind: 'inspection' },
      arguments: { file: panelFile, remove: 'speed' },
    },
    {
      ...request,
      requestId: 'readout-history',
      verb: 'explain',
      resource: { kind: 'inspection' },
      arguments: { file: panelFile, input: statusFile },
    },
    {
      ...request,
      requestId: 'view-frame',
      verb: 'inspect',
      resource: { kind: 'camera' },
      arguments: { file: sceneFile, frame: 360 },
    },
    {
      ...request,
      requestId: 'view-key',
      verb: 'compose',
      resource: { kind: 'camera' },
      arguments: { file: sceneFile, bookmark: 'look' },
    },
    {
      ...request,
      requestId: 'view-declare',
      verb: 'create',
      resource: { kind: 'bookmark', id: 'gate' },
      arguments: { file: sceneFile, label: '표지', frame: 360 },
    },
    {
      ...request,
      requestId: 'view-recall',
      verb: 'simulate',
      resource: { kind: 'world' },
      arguments: { file: sceneFile, bookmark: 'look' },
    },
    {
      ...request,
      requestId: 'leg-project',
      verb: 'compose',
      resource: { kind: 'constraint' },
      arguments: { file: legAimFile, surface: rampFile, drive: 'lift', alignToNormal: 'y' },
    },
    {
      ...request,
      requestId: 'leg-attach',
      verb: 'compose',
      resource: { kind: 'rig' },
      arguments: { file: freeStep, with: legGoalFile },
    },
    {
      ...request,
      requestId: 'leg-timeline',
      verb: 'trace',
      resource: { kind: 'constraint', id: '0' },
      arguments: { file: legRigFile, timeline: timesFile },
    },
    {
      ...request,
      requestId: 'leg-contact',
      verb: 'inspect',
      resource: { kind: 'rig' },
      arguments: { file: legRigFile, at: '500ms', trace: true },
    },
    {
      ...request,
      requestId: 'grip-chain',
      verb: 'export',
      resource: { kind: 'constraint', id: '0' },
      arguments: { file: grip, emit: 'chain' },
    },
    {
      ...request,
      requestId: 'grip-two',
      verb: 'create',
      resource: { kind: 'two-bone' },
      arguments: { root: 'Shoulder', hinge: 'Elbow', tip: 'Wrist', pole: 'y' },
    },
    {
      ...request,
      requestId: 'grip-preview',
      verb: 'preview',
      resource: { kind: 'source' },
      arguments: { file: grip, at: '250ms' },
    },
    {
      ...request,
      requestId: 'grip-clamp',
      verb: 'inspect',
      resource: { kind: 'rig' },
      arguments: { file: grip, at: '750ms', trace: true },
    },
    {
      ...request,
      requestId: 'step-link',
      verb: 'create',
      resource: { kind: 'rig' },
      arguments: { file: walkerSkeleton, motion: stride },
    },
    {
      ...request,
      requestId: 'step-trace',
      verb: 'trace',
      resource: { kind: 'rig' },
      arguments: { file: rigFile, joint: 'Toe', timeline: timesFile },
    },
    {
      ...request,
      requestId: 'step-toe',
      verb: 'query',
      resource: { kind: 'rig' },
      arguments: { file: rigFile, at: '250ms', joint: 'Toe' },
    },
    {
      ...request,
      requestId: 'ankle-rotation',
      verb: 'create',
      resource: { kind: 'joint-step' },
      arguments: { mode: 'turn', axis: 'x', unit: 'deg', drive: 'pitch' },
    },
    {
      ...request,
      requestId: 'walker-ankle',
      verb: 'export',
      resource: { kind: 'joint', id: 'Ankle' },
      arguments: { file: walkerSkeleton, emit: 'steps' },
    },
    {
      ...request,
      requestId: 'walker-rest',
      verb: 'inspect',
      resource: { kind: 'skeleton' },
      arguments: { file: walkerSkeleton },
    },
    {
      ...request,
      requestId: 'walker-toe',
      verb: 'query',
      resource: { kind: 'skeleton' },
      arguments: { file: walkerSkeleton, pose: channelsFile, joint: 'Toe' },
    },
    {
      ...request,
      requestId: 'lift-range',
      verb: 'describe',
      resource: { kind: 'signals' },
      arguments: { file: arrival, signal: liftSignal },
    },
    {
      ...request,
      requestId: 'lift-height',
      verb: 'query',
      resource: { kind: 'signals' },
      arguments: { file: arrival, signal: liftSignal, tick: 1000000, emit: 'quantity' },
    },
    {
      ...request,
      requestId: 'lift-marker',
      verb: 'inspect',
      resource: { kind: 'marker', id: '0' },
      arguments: { file: arrival, replay: liftInputs, tick: 1500000 },
    },
    {
      ...request,
      requestId: 'lift-open',
      verb: 'export',
      resource: { kind: 'marker', id: '1' },
      arguments: { file: arrival, emit: 'effects' },
    },
    {
      ...request,
      requestId: 'lift-preview',
      verb: 'preview',
      resource: { kind: 'source' },
      arguments: { file: arrival, at: '1s' },
    },
    {
      ...request,
      requestId: 'lift-alarms',
      verb: 'get',
      resource: { kind: 'timer' },
      arguments: { file: arrival, tick: 1000000 },
    },
    {
      ...request,
      requestId: 'lift-clock',
      verb: 'preview',
      resource: { kind: 'source' },
      arguments: { file: liftClock, at: '500ms' },
    },
    {
      ...request,
      requestId: 'tree-pose',
      verb: 'inspect',
      resource: { kind: 'blend-tree' },
      arguments: { file: gaitTree, at: '500ms', driver: 5 },
    },
    {
      ...request,
      requestId: 'tree-rig',
      verb: 'connect',
      resource: { kind: 'blend-tree' },
      arguments: {
        file: gaitTree,
        signal: 'gait.time.json',
        driver: 'gait.speed.json',
        targets: gaitTargets,
        sample: true,
      },
    },
    {
      ...request,
      requestId: 'tree-heel',
      verb: 'query',
      resource: { kind: 'blend-tree' },
      arguments: { file: gaitTree, at: '500ms', driver: 3, channel: 'heel' },
    },
    {
      ...request,
      requestId: 'initial-component',
      verb: 'create',
      resource: { kind: 'component', id: 'started' },
      arguments: { initial: 0, min: 0, max: 1 },
    },
    {
      ...request,
      requestId: 'elapsed-component',
      verb: 'create',
      resource: { kind: 'component', id: 'elapsed' },
      arguments: { expression: rippleTime },
    },
    {
      ...request,
      requestId: 'drive-blend',
      verb: 'compose',
      resource: { kind: 'port' },
      arguments: { file: 'gait.walk.json', with: 'gait.sprint.json', weight: 'gait.weight.json' },
    },
    {
      ...request,
      requestId: 'stride-drive',
      verb: 'connect',
      resource: { kind: 'clip' },
      arguments: { file: stride, signal: playhead },
    },
    {
      ...request,
      requestId: 'stride-links',
      verb: 'connect',
      resource: { kind: 'clip' },
      arguments: { file: stride, signal: playhead, targets: rigInlets, sample: true },
    },
    {
      ...request,
      requestId: 'stride-channels',
      verb: 'get',
      resource: { kind: 'channel' },
      arguments: { file: stride },
    },
    {
      ...request,
      requestId: 'stride-track',
      verb: 'export',
      resource: { kind: 'channel', id: 'pitch' },
      arguments: { file: stride, emit: 'track' },
    },
    {
      ...request,
      requestId: 'stride-clip',
      verb: 'create',
      resource: { kind: 'clip' },
      arguments: { file: stride },
    },
    {
      ...request,
      requestId: 'stride-pose',
      verb: 'query',
      resource: { kind: 'clip' },
      arguments: { file: stride, at: '750ms' },
    },
    {
      ...request,
      requestId: 'stride-pitch',
      verb: 'query',
      resource: { kind: 'clip' },
      arguments: { file: stride, at: '250ms', channel: 'pitch' },
    },
    {
      ...request,
      requestId: 'stride-preview',
      verb: 'preview',
      resource: { kind: 'source' },
      arguments: { file: stride, at: '250ms' },
    },
    {
      ...request,
      requestId: 'rising-platform',
      verb: 'inspect',
      resource: { kind: 'track' },
      arguments: { file: lift, at: '1.75s' },
    },
    {
      ...request,
      requestId: 'platform-key',
      verb: 'export',
      resource: { kind: 'keyframe', id: '1' },
      arguments: { file: lift },
    },
    {
      ...request,
      requestId: 'platform-loop',
      verb: 'compose',
      resource: { kind: 'track' },
      arguments: { file: lift, mode: 'loop' },
    },
    {
      ...request,
      requestId: 'platform-curve',
      verb: 'preview',
      resource: { kind: 'source' },
      arguments: { file: lift, at: '1.75s' },
    },
    {
      ...request,
      requestId: 'platform-driver',
      verb: 'connect',
      resource: { kind: 'track' },
      arguments: { file: lift, signal: playhead },
    },
    {
      ...request,
      requestId: 'platform-formula',
      verb: 'connect',
      resource: { kind: 'track' },
      arguments: { file: lift },
    },
    {
      ...request,
      requestId: 'support-stone',
      verb: 'compose',
      resource: { kind: 'motion' },
      arguments: { file: stone, floor: ledge },
    },
    {
      ...request,
      requestId: 'touchdown',
      verb: 'simulate',
      resource: { kind: 'motion' },
      arguments: { file: landing, at: '3s' },
    },
    {
      ...request,
      requestId: 'motion-overflow',
      verb: 'simulate',
      resource: { kind: 'motion' },
      arguments: { file: overflow, at: '1s' },
    },
    {
      ...request,
      requestId: 'binary-chorus',
      verb: 'query',
      resource: { kind: 'meter' },
      arguments: { file: music, pcm: choir, encoding: 'f32le', sampleRate: 4, channels: 2 },
    },
    {
      ...request,
      requestId: 'new-music',
      verb: 'create',
      resource: { kind: 'meter', id: 'Music' },
      arguments: { cadence: 'audio', frequency: 2 },
    },
    {
      ...request,
      requestId: 'measure-chorus',
      verb: 'query',
      resource: { kind: 'meter' },
      arguments: { file: music, pcm: chorus },
    },
    {
      ...request,
      requestId: 'music-port',
      verb: 'compile',
      resource: { kind: 'meter' },
      arguments: { file: music, emit: 'amplitude' },
    },
    {
      ...request,
      requestId: 'survey-area',
      verb: 'export',
      resource: { kind: 'elevation', id: 'Survey' },
      arguments: { relief: '.', column: 1, row: 1, columns: 3, rows: 3 },
    },
    {
      ...request,
      requestId: 'dock-create',
      verb: 'create',
      resource: { kind: 'surface' },
      arguments: { file: deckFile, radius: radiusFile },
    },
    {
      ...request,
      requestId: 'dock-edit',
      verb: 'compose',
      resource: { kind: 'surface' },
      arguments: { file: rampFile, field: deckFile, radius: radiusFile },
    },
    {
      ...request,
      requestId: 'brass-plan',
      verb: 'inspect',
      resource: { kind: 'vfx-sequence' },
      arguments: { file: ricochetFile },
    },
    {
      ...request,
      requestId: 'shower-at',
      verb: 'query',
      resource: { kind: 'vfx-sequence' },
      arguments: { file: doubleSpray, at: '500ms' },
    },
    {
      ...request,
      requestId: 'shower-gap',
      verb: 'query',
      resource: { kind: 'vfx-sequence' },
      arguments: { file: doubleSpray, at: '750ms' },
    },
    ...[
      [
        'watch-log',
        ['get', 'outputs', 'Watch', '-f', watchGame, '--replay', watchReplay, '--tick', '1500000'],
      ],
      [
        'plate-action-log',
        ['simulate', 'action', 'fire', '-f', plateFile, '--at', '300ms', '--emit', 'outputs'],
      ],
      [
        'plate-domain-log',
        ['simulate', 'domain', 'fire', '-f', plateFile, '--at', '300ms', '--emit', 'outputs'],
      ],
      [
        'beacon-log',
        ['replay', 'domain', '-f', beaconDomain, '--actions', beaconActions, '--emit', 'outputs'],
      ],
      ['watch-mix', ['mix', 'soundtrack', '-f', watchFile, '--sources', watchSamples, '--start', '6']],
      [
        'watch-pcm',
        [
          'mix',
          'soundtrack',
          '-f',
          watchFile,
          '--sources',
          watchSamples,
          '--start',
          '6',
          '--emit',
          'pcm',
        ],
      ],
      ['watch-new', ['create', 'soundtrack', '-f', portScore, '--with', watchReports]],
      ['watch-swap', ['compose', 'soundtrack', '-f', watchFile, '--music', portScore]],
      ['watch-cut', ['branch', 'soundtrack', '-f', watchFile, '--at', '1s']],
      ['watch-plan', ['inspect', 'soundtrack', '-f', watchFile, '--at', '1s500ms']],
      ['watch-transitions', ['compile', 'soundtrack', '-f', watchFile, '--emit', 'transitions']],
      ['watch-frame', ['query', 'soundtrack', '-f', watchFile, '--at', '1500ms']],
      [
        'valley-control',
        [
          'create',
          'audio-control',
          'cutoff',
          '--unit',
          'Hz',
          '--min',
          '100',
          '--max',
          '9500',
          '--tau',
          '250ms',
        ],
      ],
      ...visitorCommands.examples.map(([id, argv]) => [id, argv]),
      ['visitor-wall-origin', ['resolve', 'obstacle', 'screen', '-f', deckController]],
      ['visitor-path', ['query', 'controller', 'move', '-f', deckController, '--input', deckCross]],
      ['visitor-first', ['query', 'controller', 'cast', '-f', deckController, '--input', deckCross]],
      ['visitor-where', ['explain', 'controller', '-f', deckController, '--input', deckCross]],
      ['visitor-check', ['inspect', 'controller', '-f', deckController, '--input', deckCross]],
      ['valley-input-schema', ['describe', 'audio-graph', '-f', valleyGraph, '--emit', 'schema']],
      ['valley-chain', ['export', 'audio-bus', 'river', '-f', valleyGraph, '--emit', 'stages']],
      ['valley-out-source', ['resolve', 'audio-speaker', 'main', '-f', valleyGraph]],
      ['valley-targets', ['get', 'audio-controls', '-f', valleyGraph]],
      ['valley-uses', ['explain', 'audio-control', 'cutoff', '-f', valleyGraph]],
      ['valley-pan', ['create', 'audio-stage', '--mode', 'pan', '--value', '0']],
      ['preview-bus', ['create', 'audio-bus', 'preview', '--asset', 'wind']],
      [
        'valley-speaker',
        [
          'create',
          'audio-speaker',
          'main',
          '--inputs',
          '["air","river"]',
          '--gain',
          '0.84',
          '--attack',
          '600ms',
          '--release',
          '110ms',
        ],
      ],
      ['valley-copy', ['create', 'audio-graph', 'Nested', '--with', valleyGraph]],
      ['valley-extend', ['compose', 'audio-graph', '-f', valleyGraph, '--with', extraBus]],
      ['valley-audio', ['inspect', 'audio-graph', '-f', valleyGraph, '--input', valleyLevels]],
      ['valley-values', ['query', 'audio-graph', '-f', valleyGraph, '--input', valleyLevels]],
      ['valley-buses', ['compile', 'audio-graph', '-f', valleyGraph, '--emit', 'buses']],
      ['valley-paths', ['explain', 'audio-graph', '-f', valleyGraph]],
      ['score-stem', ['create', 'music-stem', 'harbor']],
      ['score-alarm', ['create', 'music-route', 'alarm', '--target', 'siren', '--duration', '1s']],
      ['score-wrap', ['create', 'music', 'Wrapped', '--with', portScore]],
      ['score-quiet', ['compose', 'music', '-f', portScore, '--remove', 'alarm', '--scope', 'route']],
      ['score-sources', ['get', 'music-stems', '-f', portScore]],
      ['score-active', ['get', 'music-routes', '-f', portScore]],
      ['score-source', ['export', 'music-stem', 'battle', '-f', portScore]],
      ['score-route', ['export', 'music-route', 'clear', '-f', portScore]],
      ['score-stem-span', ['resolve', 'music-stem', 'battle', '-f', portScore]],
      ['score-route-span', ['resolve', 'music-route', 'clear', '-f', portScore]],
      ['score-static', ['inspect', 'music', '-f', portScore]],
      ['score-steps', ['explain', 'music', '-f', portScore]],
      ['score-routes', ['compile', 'music', '-f', portScore, '--emit', 'routes']],
      [
        'forms-complete',
        ['complete', 'source', '-f', unfinishedScore, '--offset', '1', '--schemas', formsFile],
      ],
      ['forms-diagnose', ['diagnose', 'source', '-f', portScore, '--schemas', formsFile]],
      ['forms-view', ['inspect', 'schema-set', '-f', formsFile]],
      ['forms-locate', ['resolve', 'document-type', 'arrangement', '-f', formsFile]],
      ['forms-check', ['validate', 'document-type', '-f', formsFile, '--input', harbor]],
      ['forms-create', ['create', 'schema-set', 'Night', '--with', formsFile]],
      ['forms-remove', ['compose', 'schema-set', '-f', formsFile, '--remove', 'arrangement']],
      ['forms-alias', ['create', 'document-type', 'arrangement', '--key', 'music']],
      ['forms-ref', ['export', 'document-type', 'arrangement', '-f', formsFile, '--emit', 'reference']],
      ['forms-source', ['explain', 'schema-set', '-f', formsFile]],
      [
        'forms-select',
        ['query', 'document-type', '-f', formsFile, '--filename', 'theme.arrangement.json'],
      ],
      ['forms-export', ['export', 'document-type', 'arrangement', '-f', formsFile]],
    ].map(([id, argv]) => cli([...argv, '--emit-command', '--request-id', id])),
    ...effectExamples.map(([id, argv]) => cli([...argv, '--emit-command', '--request-id', id])),
    {
      ...request,
      requestId: 'deck-explicit',
      verb: 'create',
      resource: { kind: 'emission' },
      arguments: { space: 'Deck', position: [2, 0.03, -1], normal: [0, 1, 0], seed: 1234 },
    },
    {
      ...request,
      requestId: 'deck-sampled',
      verb: 'create',
      resource: { kind: 'emission' },
      arguments: { point: sampledDeck, seed: 0 },
    },
    {
      ...request,
      requestId: 'deck-shift',
      verb: 'compose',
      resource: { kind: 'emission' },
      arguments: { file: deckHit, point: sampledDeck, seed: 0 },
    },
    {
      ...request,
      requestId: 'metal-water',
      verb: 'create',
      resource: { kind: 'vfx-layer', id: 'water' },
      arguments: { preset: 'sparks', count: 6 },
    },
    {
      ...request,
      requestId: 'metal-mix',
      verb: 'create',
      resource: { kind: 'vfx', id: 'Mix' },
      arguments: { base: 'impact', with: sprayFile },
    },
    {
      ...request,
      requestId: 'metal-shift',
      verb: 'compose',
      resource: { kind: 'vfx' },
      arguments: { file: sprayFile, replace: sprayOverride },
    },
    {
      ...request,
      requestId: 'spray-source',
      verb: 'explain',
      resource: { kind: 'vfx' },
      arguments: { file: sprayFile },
    },
    {
      ...request,
      requestId: 'spray-opacity',
      verb: 'export',
      resource: { kind: 'vfx-layer', id: 'water' },
      arguments: { file: sprayFile, emit: 'opacity' },
    },
    {
      ...request,
      requestId: 'spray-delay',
      verb: 'inspect',
      resource: { kind: 'vfx' },
      arguments: { ...splash, at: '500ms' },
    },
    {
      ...request,
      requestId: 'spray-columns',
      verb: 'query',
      resource: { kind: 'vfx' },
      arguments: { ...splash, at: '250ms', emit: 'columns' },
    },
    {
      ...request,
      requestId: 'spray-values',
      verb: 'query',
      resource: { kind: 'vfx' },
      arguments: { ...splash, at: '0.51' },
    },
    {
      ...request,
      requestId: 'dock-rows',
      verb: 'inspect',
      resource: { kind: 'surface' },
      arguments: { file: rampFile, inspector: landingFile },
    },
    {
      ...request,
      requestId: 'ridge-value',
      verb: 'inspect',
      resource: { kind: 'field' },
      arguments: { file: air, point: summitPoint },
    },
    {
      ...request,
      requestId: 'dock-surface',
      verb: 'inspect',
      resource: { kind: 'surface' },
      arguments: { file: rampFile },
    },
    {
      ...request,
      requestId: 'dock-at',
      verb: 'query',
      resource: { kind: 'surface' },
      arguments: { file: rampFile, point: dockPoint },
    },
    {
      ...request,
      requestId: 'dock-path',
      verb: 'query',
      resource: { kind: 'surface' },
      arguments: { file: rampFile, columns: dockRoute },
    },
    {
      ...request,
      requestId: 'ridge-lookup',
      verb: 'connect',
      resource: { kind: 'field' },
      arguments: { file: air, x: 'ridge.x.json', z: 'ridge.z.json' },
    },
    {
      ...request,
      requestId: 'ridge-readings',
      verb: 'query',
      resource: { kind: 'field' },
      arguments: { file: air, columns: ridgeColumns },
    },
    {
      ...request,
      requestId: 'ridge-temperature',
      verb: 'query',
      resource: { kind: 'field' },
      arguments: { file: air, point: summitPoint },
    },
    {
      ...request,
      requestId: 'create-fall',
      verb: 'create',
      resource: { kind: 'scenario' },
      arguments: { file: 'drop.parts.json', clock: 'drop.clock.json' },
    },
    {
      ...request,
      requestId: 'seoul-time',
      verb: 'query',
      resource: { kind: 'clock' },
      arguments: { file: calendarFile, at: '2026-12-19T01:30:00Z', layout: '15:04:05' },
    },
    {
      ...request,
      requestId: 'wire-body',
      verb: 'connect',
      resource: { kind: 'port' },
      arguments: {
        file: 'level.signal.json',
        target: 'body.input.json',
        sample: true,
        remap: 'level.ranges.json',
      },
    },
    {
      ...request,
      requestId: 'wire-game',
      verb: 'compile',
      resource: { kind: 'wiring' },
      arguments: { file: 'stage.wiring.json', game: 'stage.json', emit: 'signals' },
    },
    {
      ...request,
      requestId: 'create-inlet',
      verb: 'create',
      resource: { kind: 'port', id: 'Body.gravity' },
      arguments: { file: 'body.range.json', direction: 'input', cadence: 'physics', frequency: 60 },
    },
    {
      ...request,
      requestId: 'publish-inlet',
      verb: 'attach',
      resource: { kind: 'port' },
      arguments: { file: 'body.entity.json', with: 'body.input.json' },
    },
    {
      ...request,
      requestId: 'gravity-requirements',
      verb: 'inspect',
      resource: { kind: 'port', id: 'Stone.gravity' },
      arguments: { file: drop },
    },
    {
      ...request,
      requestId: 'linked-fall',
      verb: 'replay',
      resource: { kind: 'scenario' },
      arguments: { file: drop, at: '2026-12-20T00:00:00Z' },
    },
    {
      ...request,
      requestId: 'free-fall',
      verb: 'simulate',
      resource: { kind: 'motion' },
      arguments: { file: stone, at: '1s' },
    },
    {
      ...request,
      requestId: 'checkpoint-scout',
      arguments: { file: summit, at: '5.5s', trace: true },
    },
    {
      ...request,
      requestId: 'formula-related',
      verb: 'create',
      resource: { kind: 'formula' },
      arguments: { mode: 'ref', operand: 'warmth', via: 'guide' },
    },
    {
      ...request,
      requestId: 'formula-scale',
      verb: 'compose',
      resource: { kind: 'formula' },
      arguments: { file: formula, mode: 'multiply', value: 2 },
    },
    {
      ...request,
      requestId: 'predicate-negate',
      verb: 'compose',
      resource: { kind: 'predicate' },
      arguments: { file: coldFilter, mode: 'not' },
    },
    {
      ...request,
      requestId: 'predicate-false',
      verb: 'query',
      resource: { kind: 'predicate', id: 'Scout' },
      arguments: { file: summit, expression: coldFilter, emit: 'value' },
    },
    {
      ...request,
      requestId: 'checkpoint-formula',
      verb: 'query',
      resource: { kind: 'formula', id: 'Scout' },
      arguments: { file: summit, at: '5.5s', expression: formula },
    },
    {
      ...request,
      requestId: 'camera-systems',
      verb: 'get',
      resource: { kind: 'system' },
      arguments: { file: lens },
    },
    {
      ...request,
      requestId: 'scout-watches',
      verb: 'explain',
      resource: { kind: 'rule', id: 'Scout#1' },
      arguments: { file },
    },
    {
      ...request,
      requestId: 'camera-rule',
      verb: 'export',
      resource: { kind: 'rule', id: 'Shutter/West#shoot' },
      arguments: { file: lens },
    },
    {
      ...request,
      requestId: 'signal-create',
      verb: 'create',
      resource: { kind: 'signals', id: 'Link' },
      arguments: { game: 'stage.json', file: 'sound.json' },
    },
    {
      ...request,
      requestId: 'signal-compose',
      verb: 'compose',
      resource: { kind: 'signals' },
      arguments: { file: 'partial.signals.json', with: 'gauge.json' },
    },
    {
      ...request,
      requestId: 'signal-review',
      verb: 'preview',
      resource: { kind: 'source' },
      arguments: { file: wiringFile, at: '1s' },
    },
    {
      ...request,
      requestId: 'measure-review',
      verb: 'preview',
      resource: { kind: 'source' },
      arguments: { file: cruiseFile },
    },
    {
      ...request,
      requestId: 'signal-graph',
      verb: 'explain',
      resource: { kind: 'signals' },
      arguments: { file: wiringFile },
    },
    {
      ...request,
      requestId: 'signal-samples',
      verb: 'simulate',
      resource: { kind: 'signals' },
      arguments: { file: wiringFile, at: '100ms', trace: true },
    },
    {
      ...request,
      requestId: 'cruise-speed',
      verb: 'query',
      resource: { kind: 'measure' },
      arguments: { file: cruiseFile },
    },
    {
      ...request,
      requestId: 'cruise-mismatch',
      verb: 'compose',
      resource: { kind: 'measure' },
      arguments: { file: cruiseFile, op: 'convert', to: 'kg' },
    },
    {
      ...request,
      requestId: 'pace-system',
      verb: 'create',
      resource: { kind: 'system', id: 'Pace' },
      arguments: { query: ['distance', 'stride'], file: sprintRule },
    },
    {
      ...request,
      requestId: 'finish-system',
      verb: 'compose',
      resource: { kind: 'system', id: 'Finish' },
      arguments: { file: pace, with: lapRule },
    },
    {
      ...request,
      requestId: 'walker-game',
      verb: 'create',
      resource: { kind: 'game' },
      arguments: { file: walker },
    },
    {
      ...request,
      requestId: 'idle-game',
      verb: 'override',
      resource: { kind: 'game' },
      arguments: { file: walker, with: idle },
    },
    {
      ...request,
      requestId: 'compose-walker',
      verb: 'compose',
      resource: { kind: 'entity', id: 'Walker' },
      arguments: { file: idle, with: walkParts },
    },
    {
      ...request,
      requestId: 'override-runner',
      verb: 'override',
      resource: { kind: 'entity', id: 'Runner' },
      arguments: { file: walker, with: runParts },
    },
    {
      ...request,
      requestId: 'survey-timers',
      verb: 'get',
      resource: { kind: 'timer' },
      arguments: { file: lens, at: '1s' },
    },
    {
      ...request,
      requestId: 'first-shot',
      verb: 'inspect',
      resource: { kind: 'timer', id: 'Shutter/West#shoot' },
      arguments: { file: lens, at: '16667us' },
    },
    {
      ...request,
      requestId: 'command-location',
      verb: 'validate',
      resource: { kind: 'command' },
      arguments: { file: malformedRequest, locations: true },
    },
    {
      ...request,
      requestId: 'fourth-call',
      verb: 'export',
      resource: { kind: 'call', id: '3' },
      arguments: { file: archery.file },
    },
    {
      ...request,
      requestId: 'drill-fragments',
      verb: 'compile',
      resource: { kind: 'call' },
      arguments: { file: drill, plugins: archery.plugins, emit: 'fragments' },
    },
    {
      ...request,
      requestId: 'bow-cost',
      verb: 'create',
      resource: { kind: 'effect' },
      arguments: { mode: 'spend', operand: 'Ranger.energy', value: 3 },
    },
    {
      ...request,
      requestId: 'bow-fire',
      verb: 'compose',
      resource: { kind: 'effect' },
      arguments: { mode: 'ability', file: 'bow.cooldown.json', with: 'bow.cost.json' },
    },
    {
      ...request,
      requestId: 'bow-left',
      verb: 'compose',
      resource: { kind: 'formula' },
      arguments: { mode: 'remaining-ticks', file: 'bow.due.json' },
    },
    ...[249999, 250000].map((tick) => ({
      ...request,
      requestId: 'bow-allowed-' + tick,
      verb: 'query',
      resource: { kind: 'predicate', id: 'Ranger' },
      arguments: {
        file: 'bow.game.json',
        replay: 'bow.first.json',
        expression: 'bow.can-fire.json',
        tick,
        emit: 'value',
      },
    })),
    {
      ...request,
      requestId: 'batch-name',
      verb: 'create',
      resource: { kind: 'formula' },
      arguments: { mode: 'local', operand: 'batch' },
    },
    {
      ...request,
      requestId: 'batch-bind',
      verb: 'compose',
      resource: { kind: 'effect' },
      arguments: {
        mode: 'with-value',
        operand: 'batch',
        file: 'depot.reserve.json',
        expression: 'depot.half.json',
      },
    },
    {
      ...request,
      requestId: 'batch-rule',
      verb: 'explain',
      resource: { kind: 'rule', id: 'Depot#dispatch' },
      arguments: { file: 'depot.game.json' },
    },
    ...batch.uses.map((path, i) => ({
      ...request,
      requestId: 'batch-declaration-' + i,
      verb: 'resolve',
      resource: { kind: 'source' },
      arguments: { file: 'depot.game.json', path: [...path, 'id'] },
    })),
    {
      ...request,
      requestId: 'batch-resume',
      verb: 'inspect',
      resource: { kind: 'snapshot' },
      arguments: { file: 'depot.wait.json', tick: 125000 },
    },
    {
      ...request,
      requestId: 'batch-check',
      verb: 'create',
      resource: { kind: 'predicate' },
      arguments: { mode: 'safe-integer', file: 'depot.half.json' },
    },
    {
      ...request,
      requestId: 'batch-pairs',
      verb: 'query',
      resource: { kind: 'predicate', id: 'Depot' },
      arguments: { file: 'depot.wait.json', expression: 'depot.pairs.json', at: '50ms', emit: 'value' },
    },
    {
      ...request,
      requestId: 'gate-flash',
      verb: 'simulate',
      resource: { kind: 'game' },
      arguments: { file: 'gate.game.json', at: '750ms', seed: 42, trace: true },
    },
    {
      ...request,
      requestId: 'cart-stack',
      verb: 'compose',
      resource: { kind: 'boost', id: 'mud' },
      arguments: { file: 'cart.mud.json', mode: 'stack', owner: 'source', limit: 2 },
    },
    {
      ...request,
      requestId: 'cart-right',
      verb: 'get',
      resource: { kind: 'boost' },
      arguments: { file: 'cart.saved.json', at: '300ms', source: 'Right', owner: 'Right' },
    },
    {
      ...request,
      requestId: 'bread-references',
      verb: 'diagnose',
      resource: { kind: 'source' },
      arguments: { file: inventory },
    },
    ...['inspect', 'resolve', 'export'].map((verb) => ({
      ...request,
      requestId: 'bread-' + verb,
      verb,
      resource: { kind: 'source' },
      arguments: { file: bakery, path: stockId },
    })),
    {
      ...request,
      requestId: 'bread-orders',
      verb: 'simulate',
      resource: { kind: 'game' },
      arguments: { file: bakery, replay: loaves, at: '500ms' },
    },
    {
      ...request,
      requestId: 'bread-fallback',
      verb: 'create',
      resource: { kind: 'formula' },
      arguments: { mode: 'reported', operand: 'available', value: 0 },
    },
    {
      ...request,
      requestId: 'early-shot',
      verb: 'simulate',
      resource: { kind: 'scenario' },
      arguments: { ...archery, file: earlyShot, at: '625ms' },
    },
    {
      ...request,
      requestId: 'ranger-definition',
      verb: 'resolve',
      resource: { kind: 'source' },
      arguments: { ...archery, offset: rangeStory.indexOf('actor: Ranger') + 'actor: R'.length },
    },
    {
      ...request,
      requestId: 'archery',
      verb: 'simulate',
      resource: { kind: 'scenario' },
      arguments: { ...archery, at: '625ms' },
    },
    {
      ...request,
      requestId: 'targeted-receipt',
      verb: 'create',
      resource: { kind: 'trigger' },
      arguments: { mode: 'event', value: 'receive', target: 'required' },
    },
    {
      ...request,
      requestId: 'west-message',
      verb: 'describe',
      resource: { kind: 'event', id: 'receive' },
      arguments: { file: cargo, entity: 'West', emit: 'message-schema' },
    },
    {
      ...request,
      requestId: 'event-contract',
      verb: 'describe',
      resource: { kind: 'event', id: 'receive' },
      arguments: { file: cargo, entity: 'West' },
    },
    {
      ...request,
      requestId: 'unload',
      verb: 'simulate',
      resource: { kind: 'game' },
      arguments: { file: cargo, replay: inbound, at: '1s' },
    },
    {
      ...request,
      requestId: 'schedule-load',
      verb: 'create',
      resource: { kind: 'replay' },
      arguments: { ...dispatch, at: '0s', game: cargo },
    },
    {
      ...request,
      requestId: 'freight-message',
      verb: 'create',
      resource: { kind: 'message' },
      arguments: { ...dispatch, game: cargo },
    },
    {
      ...request,
      requestId: 'first-message',
      verb: 'export',
      resource: { kind: 'message', id: '0' },
      arguments: { file: freightFile },
    },
    {
      ...request,
      requestId: 'load-order',
      verb: 'create',
      resource: { kind: 'batch' },
      arguments: { ...dispatch, game: cargo },
    },
    prefix,
    {
      ...request,
      requestId: 'adjust-load',
      verb: 'resume',
      resource: { kind: 'batch' },
      arguments: { file: remaining },
    },
    {
      ...request,
      requestId: 'shop-definition',
      verb: 'resolve',
      resource: { kind: 'source' },
      arguments: { file: shopPath, offset: sourceText.lastIndexOf('quantity') + 2 },
    },
    {
      ...request,
      requestId: 'shop-grant',
      verb: 'describe',
      resource: { kind: 'action', id: 'buy' },
      arguments: { file: shopNetwork, peer: 'Ada', emit: 'schema' },
    },
    {
      ...request,
      requestId: 'shop-local',
      verb: 'simulate',
      resource: { kind: 'domain', id: 'buy' },
      arguments: { file: shopPath, value: publicOrder },
    },
    {
      ...request,
      requestId: 'shop-reconnect',
      verb: 'replay',
      resource: { kind: 'network' },
      arguments: { file: shopNetwork, peer: 'Ada', actions: clientActions },
    },
  ]
  const commands = [
    request,
    earlier,
    invalid,
    denied,
    wrong,
    resources,
    ...language,
    ...selected,
    run,
    ...network,
    ...views,
    interrupted,
    ...freight,
  ]
  const expected = [
    scout,
    cli(['inspect', 'entity', 'Scout', ...params.slice(0, -1), '5s', '--request-id', 'early']),
    cli(['inspect', 'entity', 'Lost', ...params, '--request-id', 'missing'], 1),
    cli(['--request', '-', '--read-only'], 1, JSON.stringify(denied)),
    cli(['--request', '-', '--read-only'], 1, JSON.stringify(wrong)),
    cli(['--request', '-', '--read-only'], 0, JSON.stringify(resources)),
    ...language.map((command) =>
      cli(
        ['--request', '-', '--read-only'],
        command.verb === 'validate' ? 1 : 0,
        JSON.stringify(command),
      ),
    ),
    ...selected.map((command) =>
      cli(
        ['--request', '-', '--read-only'],
        command.requestId === 'unselected' ? 1 : 0,
        JSON.stringify(command),
      ),
    ),
    cli(['--request', '-', '--read-only'], 0, JSON.stringify(run)),
    ...network.map((cmd, i) => cli(['--request', '-', '--read-only'], i, JSON.stringify(cmd))),
    ...views.map((cmd) => cli(['--request', '-', '--read-only'], 0, JSON.stringify(cmd))),
    cli(['--request', '-', '--read-only'], 1, JSON.stringify(interrupted)),
    ...freight.map((cmd) =>
      cli(
        ['--request', '-', '--read-only'],
        ['command-location', 'cruise-mismatch', 'motion-overflow', 'early-shot'].includes(cmd.requestId)
          ? 1
          : 0,
        JSON.stringify(cmd),
      ),
    ),
  ]
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : { channel: 'chrome' }),
    headless: true,
    chromiumSandbox: true,
    args: ['--disable-background-networking'],
  })
  try {
    const page = await browser.newPage()
    // An about:blank page has an opaque origin. Give blob modules a real
    // origin without a listener or external request, then stay fully offline.
    const origin = 'http://127.0.0.1/worker-host'
    await page.route('**/*', (route) =>
      route.request().url() === origin
        ? route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
        : route.abort(),
    )
    await page.goto(origin)
    await page.context().setOffline(true)
    const received = await page.evaluate(
      async ({ code, files, commands }) => {
        for (const file of files) if (Array.isArray(file[1])) file[1] = Uint8Array.from(file[1])
        const url = URL.createObjectURL(
          new Blob(
            [
              'if ("document" in globalThis || "process" in globalThis) throw Error("Unexpected host");\n',
              code,
            ],
            { type: 'text/javascript' },
          ),
        )
        const worker = new Worker(url, { type: 'module' })
        let timer
        try {
          return await new Promise((resolve, reject) => {
            const answers = new Map()
            worker.onerror = (e) => reject(new Error(e.message || 'Worker failed'))
            worker.onmessageerror = () => reject(new Error('Unserializable response'))
            worker.onmessage = ({ data }) => {
              if (answers.has(data.requestId)) return reject(new Error('Duplicate response'))
              answers.set(data.requestId, data)
              if (answers.size === commands.length)
                resolve(JSON.stringify(commands.map((c) => answers.get(c.requestId))))
            }
            timer = setTimeout(() => reject(new Error('Worker timeout')), 15000)
            for (const command of commands) worker.postMessage({ command, files })
          })
        } finally {
          clearTimeout(timer)
          worker.terminate()
          URL.revokeObjectURL(url)
        }
      },
      { code: bundle.text, files, commands },
    )
    const actual = JSON.parse(received)
    assert.equal(actual.length, expected.length)
    for (const [i, response] of actual.entries()) assertWorkerResponse(response, expected[i])
    assert.deepEqual(
      actual.slice(0, 2).map((x) => x.value.status.values.speed),
      [3.2, 4],
    )
    assert.deepEqual(
      actual.slice(2, 5).map((x) => x.error.code),
      ['entity.missing', 'permission.denied', 'context.project'],
    )
    assert.ok(!actual[5].value.resources.some((item) => item.kind === 'workspace'))
    assert.equal(actual[6].value[0].label, 'traveller')
    assert.equal(actual[6].value[0].end, raw.length)
    assert.equal(actual[7].value.valid, false)
    assert.deepEqual(actual[7].value.diagnostics, actual[8].locations)
    assert.deepEqual(actual[9].value.status.values, { trees: 6, seedlings: 4, fruit: 6 })
    assert.equal(actual[10].locations[0].file, story)
    assert.deepEqual(actual[11].value.plugins, actual[12].value)
    assert.ok(actual[13].value.report.rules[0].unhandled.some((item) => item.code === 'grove.empty'))
    assert.ok(
      actual[13].value.locations.some((item) => item.match === 'generated' && item.file === story),
    )
    assert.deepEqual(actual[14].value, {
      completed: ['compile', request.requestId],
      result: scout.value,
    })
    assert.equal(actual[15].value.values['Counter.cash'], 8)
    assert.deepEqual(actual[15].value.steps[0].confirmation, { epoch: 1, tick: 100000 })
    assert.equal(actual[16].error.code, 'network.authority')
    assert.doesNotMatch(JSON.stringify(actual[16].observed), /Ada|cash|items|buy|unitPrice/)
    assert.equal(actual[17].value.room.revision, 3)
    assert.equal(actual[17].value.room.pending, 1)
    assert.equal(actual[17].value.room.receipts, 1)
    assert.equal(actual[17].value.time, 1)
    assert.equal(actual[18].value.fields[0].value, 5)
    assert.deepEqual(
      actual[18].value.fields.map((x) => x.field),
      ['Counter.stock'],
    )
    assert.doesNotMatch(JSON.stringify(actual[18].value), /Ada|cash|items|buy|unitPrice|history|outbox/)
    assert.equal(actual[19].value.steps[6].tick, 750000)
    assert.deepEqual(
      actual[19].value.events.map((item) => item.output.name),
      ['arrival'],
    )
    const visit = actual[20].value
    assert.deepEqual(visit.completed, ['depart', 'arrive'])
    assert.equal(visit.result.steps[1].tick, 750000)
    assert.deepEqual(
      visit.result.events.map((e) => e.output),
      actual[19].value.events.map((e) => e.output),
    )
    const bulk = actual[21].value
    assert.deepEqual(bulk.locationSummary, { total: 243, omitted: 43, causes: 0 })
    const last = bulk.diagnostics.at(-1)
    assert.equal(incorrect.slice(last.start.offset, last.end.offset), '199')
    assert.deepEqual(actual[22].value, specification)
    assert.deepEqual(
      actual[23].value.frames.map((f) => [f.tick, f.state.values['Counter.stock'], f.error?.code]),
      [
        [1000000, 4, 'route.none'],
        [1000000, 3, undefined],
      ],
    )
    assert.equal(actual[24].value.interruptions, 1)
    assert.deepEqual(actual[25].value, manifest)
    assert.deepEqual(
      actual[26].value.map((row) => row.id),
      ['morning-7', 'morning-3'],
    )
    assert.deepEqual(actual[26].value[0].result.value.cursors, [0, 3, 4])
    assert.deepEqual(actual[27].value.trials, { runs: 2, signals: 1 })
    assert.equal(actual[27].value.time, 0.5)
    assert.deepEqual(actual[28].value.streaming.deferred, [{ chunk: 'west', asset: 'harbor' }])
    assert.deepEqual(
      actual[29].value.runs.map((row) => row.recording.through),
      [0.5, 0.5],
    )
    assert.equal(actual[30].error.code, 'trial.unhandled')
    assert.deepEqual(actual[30].locations[0].source, ['runs', 0, 'recording', 'inputs', 2])
    const byId = new Map(actual.map((response) => [response.requestId, response]))
    assert.deepEqual(
      byId.get('survey-timers').value.items.map(({ due }) => due),
      [1000020, 1016667],
    )
    assert.deepEqual(byId.get('rising-platform').value.value, {
      kind: 'quantity',
      unit: 'm',
      value: 0.625,
    })
    assert.equal(byId.get('platform-key').value.value.kind, 'convert')
    assert.equal(byId.get('platform-loop').value.mode, 'loop')
    assert.deepEqual(
      byId.get('stride-channels').value.map((c) => c.id),
      ['clearance', 'pitch'],
    )
    assert.deepEqual(byId.get('stride-track').value, byId.get('stride-clip').value.channels[1].track)
    assert.deepEqual(byId.get('stride-pose').value, {
      clearance: { kind: 'quantity', unit: 'm', value: 0.16 },
      pitch: { kind: 'quantity', unit: 'deg', value: 30 },
    })
    assert.deepEqual(byId.get('stride-pitch').value, byId.get('stride-preview').value.clip.pose.pitch)
    assert.equal(byId.get('stride-pitch').value.value, 5)
    const curve = byId.get('platform-curve').value.track.preview
    assert.equal(curve.position, 0.25)
    assert.deepEqual(curve.ticks, [0, 1000000])
    assert.deepEqual(curve.values, [0, 4])
    assert.deepEqual(byId.get('tree-pose').value.blendTree.stops, [0, 3, 7])
    assert.equal(byId.get('tree-pose').value.pose.angle.value, 40)
    assert.equal(byId.get('tree-heel').value.value, 0.125)
    const liftOps = byId.get('lift-operations').value
    assert.deepEqual(
      liftOps.map(({ kind }) => kind),
      ['play', 'pause', 'resume', 'seek', 'stop'],
    )
    assert.deepEqual(byId.get('lift-extract').value, liftOps[3].seconds)
    assert.deepEqual(byId.get('panel-hit').value.trigger, byId.get('panel-trigger').value)
    assert.deepEqual(
      byId.get('health-play').value.outputs.map((o) => o.value),
      [25, 5, 10, 5, 0],
    )
    const bell = byId.get('bell-due').value
    assert.equal(bell.due, 750000)
    const exact = byId.get('bell-exact').value
    assert.equal(exact.tick, bell.due)
    assert.deepEqual(
      exact.outputs.map((event) => event.value),
      [bell.due],
    )
    assert.deepEqual(bell.trigger, byId.get('build-deadline').value)
    assert.deepEqual(byId.get('cue-trigger').value, { kind: 'frequency', count: 3, window: 2 })
    assert.equal(byId.get('lift-control').value.state.values['Lift.position'], 375000)
    assert.deepEqual(byId.get('lift-clock').value.playhead.state, { playing: false, position: 250000 })
    assert.deepEqual(byId.get('lift-ui').value, JSON.parse(dial))
    const dialItems = byId.get('lift-dial').value.items
    assert.equal(dialItems.find((row) => row.id === 'needle').radians, Math.PI / 6)
    assert.equal(dialItems.find((row) => row.id === 'position').text, '0.5')
    assert.deepEqual(
      byId.get('walker-ankle').value.map((move) => move.kind),
      ['offset', 'slide', 'turn'],
    )
    assert.deepEqual(byId.get('ankle-rotation').value, byId.get('walker-ankle').value[2])
    assert.deepEqual(byId.get('deck-explicit').value, JSON.parse(await get(join(dir, deckHit))))
    assert.deepEqual(byId.get('deck-sampled').value, { ...dockSurface, seed: 0 })
    assert.deepEqual(byId.get('deck-shift').value, byId.get('deck-sampled').value)
    assert.equal(byId.get('brass-plan').value.sequence.peak, 24)
    assert.deepEqual(
      byId.get('shower-at').value.map((x) => [x.index, x.frame.time]),
      [
        [0, 0.25],
        [1, 0.1],
      ],
    )
    assert.deepEqual(
      byId.get('shower-gap').value.map((x) => x.index),
      [1],
    )
    assert.deepEqual(byId.get('watch-mix').value.pcm, byId.get('watch-pcm').value)
    assert.equal(byId.get('watch-mix').value.report.frames, 4)
    assert.deepEqual(byId.get('watch-log').value, recorded.outputs)
    assert.deepEqual(byId.get('plate-action-log').value, byId.get('plate-hit').value.outputs)
    assert.deepEqual(byId.get('plate-domain-log').value, byId.get('plate-action-log').value)
    assert.deepEqual(
      byId.get('beacon-log').value.map((o) => o.name),
      ['click'],
    )
    assert.deepEqual(byId.get('watch-swap').value, byId.get('watch-new').value)
    assert.deepEqual(byId.get('watch-cut').value.outputs, recorded.outputs.slice(0, 2))
    assert.deepEqual(byId.get('watch-plan').value.frame, byId.get('watch-frame').value)
    assert.deepEqual(
      byId.get('watch-plan').value.soundtrack.transitions,
      byId.get('watch-transitions').value,
    )
    assert.deepEqual(
      byId.get('valley-copy').value.parts[0].parts[2].bus,
      byId.get('valley-speaker').value,
    )
    assert.deepEqual(byId.get('valley-extend').value.parts.at(-1), byId.get('preview-bus').value)
    const valleyParts = byId.get('valley-copy').value.parts[0].parts
    assert.deepEqual(valleyParts[0].parts[0].stages[1], byId.get('valley-pan').value)
    assert.deepEqual(valleyParts[1].stages[0].value, byId.get('valley-control').value)
    assert.deepEqual(byId.get('valley-chain').value, valleyParts[1].stages)
    assert.deepEqual(byId.get('valley-out-source').value.source, ['parts', 2, 'bus'])
    assert.deepEqual(byId.get('valley-targets').value[2], byId.get('valley-control').value)
    assert.deepEqual(byId.get('valley-uses').value.uses[0].source.source, [
      'parts',
      1,
      'stages',
      0,
      'value',
    ])
    for (const [id, , expected] of visitorCommands.examples)
      assert.deepEqual(byId.get(id).value, expected)
    assert.deepEqual(byId.get('visitor-wall-origin').value.source, ['parts', 0, 'parts', 3, 'obstacle'])
    const movement = byId.get('visitor-path').value
    assert.deepEqual(movement, byId.get('visitor-check').value.movement)
    assert.deepEqual(movement.position, { space: { id: 'Deck', unit: 'm' }, x: 2.75, z: 4 })
    assert.deepEqual(movement.legs[0].hit, byId.get('visitor-first').value)
    assert.deepEqual(byId.get('visitor-where').value.movement.legs[0].hit.contacts[0].source.source, [
      'parts',
      0,
      'parts',
      3,
      'obstacle',
    ])
    const inputs = byId.get('valley-input-schema').value
    assert.deepEqual(inputs.required, ['high', 'wind', 'cutoff', 'side', 'water'])
    assert.equal(inputs.properties.cutoff.maximum, 9500)
    const soundscape = byId.get('valley-audio').value
    assert.deepEqual(soundscape.values, [4000, 0.4, 2150, -0.33, 0.7])
    assert.deepEqual(byId.get('valley-values').value, soundscape.values)
    assert.deepEqual(byId.get('valley-buses').value, soundscape.graph.buses)
    assert.deepEqual(byId.get('valley-paths').value.output.source.source, ['parts', 2, 'bus'])
    assert.deepEqual(byId.get('score-wrap').value.parts[0].parts[2], byId.get('score-alarm').value)
    assert.deepEqual(byId.get('score-quiet').value.parts.at(-1), { kind: 'removeRoute', id: 'alarm' })
    assert.deepEqual(byId.get('score-sources').value[1], byId.get('score-source').value)
    assert.deepEqual(byId.get('score-active').value[1], byId.get('score-route').value)
    assert.deepEqual(byId.get('score-route-span').value.source, ['parts', 3, 'route'])
    assert.deepEqual(byId.get('score-routes').value, byId.get('score-static').value.music.routes)
    assert.deepEqual(byId.get('score-steps').value.steps.at(-1).previous.source, [
      'parts',
      0,
      'parts',
      3,
    ])
    assert.deepEqual(byId.get('forms-alias').value, byId.get('forms-ref').value)
    assert.deepEqual(byId.get('forms-locate').value.source.source, ['parts', 2])
    assert.equal(byId.get('forms-check').value.key, 'game')
    assert.equal(byId.get('forms-select').value.key, 'music')
    assert.equal(byId.get('forms-export').value.properties.kind.const, 'music')
    for (const [id, , expected] of effectExamples) assertEffect(id, byId.get(id).value, expected)
    assert.deepEqual(byId.get('metal-water').value, streaks)
    assert.deepEqual(
      byId.get('metal-mix').value.parts.map((x) => x.id),
      ['Impact', 'Spray'],
    )
    assert.deepEqual(byId.get('metal-shift').value.parts.at(-1).layer, streaks)
    assert.deepEqual(byId.get('spray-source').value.layers[1].source.source, ['parts', 1])
    assert.equal(byId.get('spray-opacity').value.unit, 'normalized')
    assert.deepEqual(byId.get('spray-delay').value.vfx.order, ['water', 'ripple'])
    assert.deepEqual(byId.get('spray-delay').value.frame.layers, [])
    assert.deepEqual(byId.get('spray-columns').value.ages, [-1, 0.25])
    assert.equal(byId.get('spray-values').value.layers[0].id, 'ripple')
    assert.deepEqual(byId.get('dock-create').value, ramp)
    assert.deepEqual(byId.get('dock-edit').value, ramp)
    assert.equal(byId.get('dock-rows').value.inspection.values.at(-1).value, '0.1 m')
    assert.deepEqual(byId.get('ridge-value').value.value, byId.get('ridge-temperature').value)
    assert.equal(byId.get('dock-surface').value.surface.radius.value, 0.1)
    assert.deepEqual(byId.get('dock-at').value.position, [2, 0.5, 1])
    assert.deepEqual(byId.get('dock-path').value.heights, [0, 0.5, 1])
    assert.deepEqual(byId.get('dock-path').value.normals.slice(3, 6), byId.get('dock-at').value.normal)
    assert.deepEqual(byId.get('readout-new').value.content, [
      '북풍 ',
      { kind: 'valueAt', path: ['data', 1], labels: { 0: '고요' } },
      ' m/s',
    ])
    assert.equal(byId.get('readout-base').value.parts[0].id, 'Surface')
    const shortened = byId.get('readout-remove').value.parts
    assert.deepEqual(shortened.at(-1), { kind: 'removeReadout', id: 'speed' })
    assert.deepEqual(byId.get('readout-current').value, shortened[2].row)
    const panelHistory = byId.get('readout-history').value
    assert.equal(panelHistory.values[1].value, 'Scout · 3.2')
    assert.deepEqual(panelHistory.steps[3].previous.source, ['parts', 0, 'parts', 0])
    assert.deepEqual(byId.get('view-frame').value.pose.eye, [-42.5, 370, 1160])
    assert.equal(byId.get('view-frame').value.timecode, '00:15:00')
    assert.deepEqual(byId.get('view-declare').value.eye, byId.get('view-frame').value.pose.eye)
    assert.equal(byId.get('view-declare').value.label, '표지')
    assert.deepEqual(
      byId.get('view-key').value.camera.map((k) => k.at),
      [0, 1, 30],
    )
    assert.deepEqual(byId.get('view-key').value.camera[1].eye, lookout.eye)
    assert.equal(byId.get('view-recall').value.frame.t, 1)
    assert.deepEqual(byId.get('view-recall').value.frame.pose.eye, lookout.eye)
    const legFrames = byId.get('leg-timeline').value.frames
    assert.deepEqual(legFrames[0], legFrames[2])
    assert.equal(legFrames[1].contact.clearance, 0.09)
    assert.equal(legFrames[1].result.status, 'reached')
    assert.deepEqual(byId.get('leg-project').value, legGoal)
    assert.deepEqual(byId.get('leg-attach').value, linkedStep)
    assert.deepEqual(byId.get('leg-contact').value.contacts[0].position, [2, 0.5, 1])
    assert.equal(byId.get('leg-contact').value.contacts[0].clearance, 0.252)
    assert.deepEqual(byId.get('grip-chain').value, byId.get('grip-two').value)
    assert.deepEqual(byId.get('grip-preview').value.posture.pose.joints.Wrist.position, [1, 0, 0])
    assert.equal(byId.get('grip-preview').value.posture.constraints[0].target, 'Handle')
    assert.equal(byId.get('grip-clamp').value.constraints.results[0].residual, 1)
    assert.deepEqual(byId.get('step-link').value, JSON.parse(linkedRig))
    assert.deepEqual(byId.get('step-toe').value, byId.get('walker-toe').value)
    const steps = byId.get('step-trace').value.frames
    assert.deepEqual(steps[0].rotation, byId.get('walker-toe').value.rotation)
    assert.deepEqual(steps[2], steps[0])
    assert.notDeepEqual(steps[1], steps[0])
    assert.deepEqual(byId.get('walker-rest').value.rest.joints.Toe.position, [0, 0, 0.2])
    assert.ok(Math.abs(byId.get('walker-toe').value.position[1] - 0.1428732756031287) < 1e-12)
    assert.deepEqual(byId.get('lift-range').value.reads, ['Lift.elapsed'])
    assert.deepEqual(byId.get('lift-height').value, { kind: 'quantity', unit: 'm', value: 2 })
    assert.equal(byId.get('lift-marker').value.due, 1625000)
    assert.equal(byId.get('lift-open').value[0].name, 'open')
    const clock = byId.get('lift-preview').value.playhead.state
    assert.equal(clock.recent[0].name, 'bell')
    assert.deepEqual(clock.nextMarker, { index: 1, position: 750000, tick: 1250000 })
    assert.equal(byId.get('lift-alarms').value.items[0].due, clock.nextMarker.tick)
    const gaitLinks = byId.get('tree-rig').value
    assert.deepEqual(
      gaitLinks.map((link) => link.target.ref.component),
      ['height', 'pitch'],
    )
    for (const { signal } of gaitLinks) {
      assert.deepEqual(
        signal.steps.map(({ kind }) => kind),
        ['blendTracks', 'sample'],
      )
      assert.deepEqual(signal.steps[0].driver.steps, [{ kind: 'convert', to: 'm/s' }])
      assert.deepEqual(
        signal.steps[0].channel.stops.map(({ at }) => at),
        [0, 3, 7],
      )
    }
    assert.equal(byId.get('walk-speed').value.source.unit, 'km/h')
    assert.equal(byId.get('walk-speed').value.source.value, 10.8)
    assert.deepEqual(
      byId.get('tree-profile').value.blendTree.preview.channels[0].values,
      [0, 0.125, 0.375],
    )
    assert.deepEqual(byId.get('initial-component').value, {
      kind: 'component',
      id: 'started',
      initial: 0,
      bounds: { min: 0, max: 1 },
    })
    assert.deepEqual(byId.get('elapsed-component').value, {
      kind: 'derive',
      id: 'elapsed',
      value: parseYaml(await get(join(dir, rippleTime))),
    })
    const transition = byId.get('drive-blend').value.steps[1]
    assert.equal(transition.kind, 'blend')
    assert.equal(transition.other.steps[0].track.unit, 'm')
    assert.deepEqual(
      transition.weight.steps.map((step) => step.kind),
      ['convert', 'clamp', 'remap'],
    )
    const linkedPose = byId.get('stride-links').value
    assert.deepEqual(
      linkedPose.map((row) => row.target.ref.component),
      ['height', 'pitch'],
    )
    assert.deepEqual(linkedPose[1].signal.steps[0], byId.get('stride-drive').value.pitch.steps[0])
    assert.equal(linkedPose[0].signal.steps[1].clock.id, 'rig')
    assert.equal(byId.get('platform-driver').value.steps[0].kind, 'animate')
    assert.equal(byId.get('platform-driver').value.source.clock, 'simulation')
    assert.equal(byId.get('platform-formula').value.id, 'animation.sample')
    assert.deepEqual(byId.get('support-stone').value, JSON.parse(supported))
    const impact = byId.get('touchdown').value
    assert.equal(impact.state.values['Stone.grounded'], 1)
    assert.deepEqual(
      impact.outputs.map(({ time, name }) => [time, name]),
      [[1, 'land']],
    )
    assert.equal(byId.get('motion-overflow').error.code, 'math.nonFinite')
    assert.deepEqual(byId.get('motion-overflow').locations[0].source, ['height'])
    assert.equal(byId.get('first-shot').value.due, 33333)
    assert.equal(byId.get('new-music').value.analysis.kind, 'rms')
    assert.deepEqual(byId.get('binary-chorus').value, byId.get('measure-chorus').value)
    assert.deepEqual(
      byId.get('measure-chorus').value.inputs.map(({ at, value }) => [at, value.level]),
      [
        [0.5, 0.5],
        [1, 0],
      ],
    )
    assert.equal(byId.get('music-port').value.source.ref.component, 'amplitude')
    assert.equal(byId.get('survey-area').value.values[12], 312)
    const lookup = byId.get('ridge-lookup').value
    assert.equal(lookup.source.ref.component, 'x')
    assert.equal(lookup.steps[0].kind, 'lookup')
    assert.deepEqual(lookup.steps[0].z.steps, [{ kind: 'convert', to: 'm' }])
    assert.deepEqual(byId.get('ridge-readings').value, { unit: 'degC', values: [-10, 1.5, 8] })
    assert.deepEqual(byId.get('ridge-temperature').value, { kind: 'quantity', unit: 'degC', value: 1.5 })
    assert.deepEqual(byId.get('create-fall').value, fall)
    assert.equal(byId.get('seoul-time').value.elapsed, 2.5)
    assert.equal(byId.get('seoul-time').value.formatted, '10:30:00')
    assert.deepEqual(byId.get('wire-body').value, sound)
    assert.deepEqual(byId.get('wire-game').value, wiringDoc)
    assert.deepEqual(byId.get('create-inlet').value, sound.target)
    assert.equal(byId.get('publish-inlet').value.components[0].port.direction, 'input')
    assert.equal(byId.get('gravity-requirements').value.uses[0].rule, 'Link#physics')
    assert.equal(byId.get('linked-fall').value.links[0].target, 'Stone.gravity')
    assert.equal(byId.get('linked-fall').value.state.values['Stone.height'], 97.875)
    assert.ok(Math.abs(byId.get('free-fall').value.state.values['Stone.height'] - 98) < 1e-10)
    assert.equal(byId.get('checkpoint-scout').value.outputs[0].name, 'cold')
    assert.deepEqual(byId.get('formula-related').value, {
      kind: 'related',
      relation: 'guide',
      component: 'warmth',
    })
    assert.equal(byId.get('formula-scale').value.left.kind, 'divide')
    assert.equal(byId.get('predicate-negate').value.condition.kind, 'and')
    assert.equal(byId.get('predicate-false').value, false)
    assert.equal(byId.get('checkpoint-formula').value.value, 12.5)
    assert.equal(byId.get('camera-systems').value.items[0].matches, 1)
    assert.deepEqual(byId.get('scout-watches').value.watches, ['Scout.warmth'])
    assert.equal(byId.get('camera-rule').value.trigger.count, 60)
    assert.deepEqual(byId.get('signal-create').value.bindings, [sound])
    assert.deepEqual(byId.get('signal-compose').value, wiringDoc)
    assert.deepEqual(
      byId.get('signal-review').value.signals.values.map((v) => v.value),
      [11, 0.75],
    )
    assert.deepEqual(byId.get('measure-review').value.measure, byId.get('cruise-speed').value)
    assert.deepEqual(
      byId.get('signal-graph').value.links.map((l) => l.target),
      ['Body.gravity', 'Display.gauge'],
    )
    assert.deepEqual(
      byId.get('signal-samples').value.outputs.map((o) => o.value),
      Array(6).fill(11),
    )
    assert.deepEqual(byId.get('cruise-speed').value, { kind: 'quantity', unit: 'm/s', value: 20 })
    assert.equal(byId.get('cruise-mismatch').error.code, 'unit.conversion')
    assert.deepEqual(byId.get('pace-system').value, JSON.parse(paceBody))
    assert.deepEqual(
      byId.get('finish-system').value.rules.map((r) => r.id),
      ['sprint', 'bonus'],
    )
    assert.deepEqual(byId.get('walker-game').value.entities, [JSON.parse(walkBody)])
    assert.deepEqual(byId.get('idle-game').value.entities, [JSON.parse(idleBody)])
    assert.deepEqual(byId.get('compose-walker').value, JSON.parse(walkBody))
    assert.equal(byId.get('override-runner').value.rules[0].trigger.count, 2)
    const [requestRange] = byId.get('command-location').locations
    assert.deepEqual(requestRange.source, ['arguments', 'at'])
    assert.equal(malformedText.slice(requestRange.start.offset, requestRange.end.offset), '5')
    assert.deepEqual(byId.get('fourth-call').value, declared[3])
    assert.deepEqual(
      byId.get('drill-fragments').value.map((part) => part.id),
      ['Ranger', 'East', 'West', 'arrow', 'spark'],
    )
    assert.deepEqual(byId.get('bow-cost').value, bow.cost)
    assert.deepEqual(byId.get('bow-fire').value, {
      kind: 'atomic',
      effects: [{ kind: 'sequence', effects: [bow.cooldown, bow.cost] }],
    })
    assert.deepEqual(byId.get('bow-left').value, bow.left)
    assert.equal(byId.get('bow-allowed-249999').value, false)
    assert.equal(byId.get('bow-allowed-250000').value, true)
    assert.deepEqual(byId.get('batch-name').value, depot.qty)
    assert.deepEqual(byId.get('batch-bind').value, {
      kind: 'withValue',
      id: 'batch',
      value: depot.half,
      effects: [depot.reserve],
    })
    assert.deepEqual(byId.get('batch-rule').value, linked)
    assert.equal(batch.uses.length, 2)
    for (const i of batch.uses.keys()) {
      const targets = byId.get('batch-declaration-' + i).value
      assert.deepEqual(
        targets.map((x) => x.path),
        [[...batch.path, 'id']],
      )
    }
    assert.deepEqual(
      byId.get('batch-resume').value.outputs.map((e) => e.value),
      [50, 25],
    )
    assert.deepEqual(byId.get('batch-check').value, depot.whole)
    assert.equal(byId.get('batch-pairs').value, false)
    const flash = byId.get('gate-flash').value
    const rolls = flash.decisions.filter((x) => x.kind === 'chance')
    assert.equal(rolls.length, 63)
    assert.equal(flash.outputs.length, rolls.filter((x) => x.sample < 0.4).length)
    assert.deepEqual(byId.get('cart-stack').value, cart.mud)
    assert.deepEqual(byId.get('cart-right').value, cart.right.value)
    const brokenStock = byId.get('bread-references').value.diagnostics
    assert.deepEqual(
      brokenStock.map((x) => x.reference.access),
      ['read', 'read', 'write', 'read', 'read', 'write'],
    )
    assert.equal(brokenStock[5].reference.examples[0].subject, 'Bakery.starter')
    assert.equal(byId.get('bread-inspect').value.text, 'available')
    assert.equal(byId.get('bread-export').value, 'available')
    assert.equal(byId.get('bread-resolve').value.length, 2)
    assert.deepEqual(byId.get('bread-fallback').value, {
      kind: 'reported',
      id: 'available',
      fallback: 0,
    })
    assert.deepEqual(
      byId.get('bread-orders').value.outputs.map((o) => [o.name, o.value]),
      [
        ['missing', 2],
        ['missing', 1],
        ['baked', 2],
      ],
    )
    const early = byId.get('early-shot')
    assert.equal(early.error.code, 'ability.cooldown')
    assert.deepEqual(early.error.context.details, { readyAt: 250000, remainingTicks: 1 })
    assert.deepEqual(early.locations[0].details, early.error.context.details)
    const [archer] = byId.get('ranger-definition').value
    assert.deepEqual(archer.path, ['compose', 0, 'options', 'id'])
    assert.equal(rangeStory.slice(archer.start, archer.end), 'Ranger')
    const shots = byId.get('archery').value
    assert.equal(shots.state.values['Ranger.energy'], 0)
    assert.deepEqual(
      shots.outputs.map((o) => o.value),
      [4, 250000, 0, 375000, 0, 625000],
    )
    assert.deepEqual(byId.get('targeted-receipt').value, {
      kind: 'event',
      name: 'receive',
      target: 'required',
    })
    assert.deepEqual(byId.get('event-contract').value.valueSchema.required, ['crates', 'kg'])
    const westMessage = byId.get('west-message').value
    assert.deepEqual(westMessage.properties.entity.enum, ['West'])
    assert.deepEqual(westMessage.required, ['event', 'entity', 'value'])
    assert.deepEqual(westMessage.properties.value.required, ['crates', 'kg'])
    assert.equal(byId.get('unload').value.state.values['West.loaded'], 7.5)
    assert.equal(byId.get('unload').value.state.values['East.loaded'], 0)
    assert.deepEqual(byId.get('schedule-load').value, JSON.parse(shipment))
    assert.deepEqual(byId.get('freight-message').value, dispatch)
    assert.deepEqual(byId.get('first-message').value, dispatch)
    assert.deepEqual(byId.get('load-order').value.items, [dispatch])
    assert.deepEqual(byId.get('partial-load').value, JSON.parse(savedLoad))
    const adjusted = byId.get('adjust-load').value
    assert.deepEqual(adjusted.pending.items, [])
    assert.equal(adjusted.state.values['West.stock'], 3)
    assert.equal(adjusted.state.values['West.loaded'], -1.5)
    assert.equal(adjusted.state.waiting, 1)
    const [definition] = byId.get('shop-definition').value
    assert.deepEqual(definition.path, ['game', 'entities', 0, 'rules', 0, 'trigger', 'fields', 0, 'id'])
    assert.equal(sourceText.slice(definition.start, definition.end), 'quantity')
    const grant = byId.get('shop-grant').value
    assert.deepEqual(grant.required, ['quantity', 'freight'])
    assert.equal(grant.properties.quantity.maximum, 4)
    assert.equal(grant.additionalProperties, false)
    assert.doesNotMatch(JSON.stringify(grant), /unitCost|orderSigned/)
    const localSales = byId.get('shop-local').value
    const customer = byId.get('shop-reconnect').value
    assert.equal(localSales.outputs[0].value, 23.5)
    assert.equal(customer.values['Shop.sales'], localSales.state.values['Shop.sales'])
    assert.equal(customer.processed, 1)
    assert.equal(customer.steps[0].deliveries, 3)
    assert.doesNotMatch(JSON.stringify(customer), /unitCost|orderSigned/)
    return {
      version: browser.version(),
      responses: actual.length,
      speeds: actual.slice(0, 2).map((x) => x.value.status.values.speed),
    }
  } finally {
    await browser.close()
  }
}
