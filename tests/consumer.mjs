import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdtemp, realpath, readFile, writeFile, rm, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { parse as parseYaml } from 'yaml'
import { checkGameplay } from './gameplay-consumer.mjs'
import { exerciseLanguageServer } from './language-protocol.mjs'

const { name, version } = JSON.parse(await readFile('package.json', 'utf8'))
const tarball = resolve('artifacts', name + '-' + version + '.tgz')
const root = await realpath(await mkdtemp(join(tmpdir(), 'everlight-consumer-')))
try {
  await writeFile(join(root, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  const npm = (...args) =>
    execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd: root, encoding: 'utf8' })
  npm('install', '--ignore-scripts', '--no-audit', '--no-fund', tarball)
  const tree = JSON.parse(npm('ls', '--json', '--all'))
  await cp('tests/fixtures/semantic-kernel-worlds', join(root, 'fixtures/semantic-kernel-worlds'), {
    recursive: true,
  })
  await cp('tests/semantic-kernel-experiments.mjs', join(root, 'emergence.mjs'))
  const emergence = execFileSync(
    process.execPath,
    ['--permission', '--allow-fs-read=' + root, 'emergence.mjs'],
    { cwd: root, encoding: 'utf8' },
  )
  await writeFile(resolve('artifacts', 'semantic-kernel-experiments.json'), emergence)
  assert.deepEqual(
    JSON.parse(emergence),
    JSON.parse(await readFile('docs/measurements/semantic-kernel/experiments.json', 'utf8')),
  )
  console.log('Verified isolated cross-domain experiments, snapshots and observations')
  const blind = JSON.parse(await readFile('docs/measurements/semantic-kernel/blind.json', 'utf8'))
  const exercise = join(root, 'blind')
  await cp('tests/fixtures/semantic-kernel-blind', exercise, { recursive: true })
  for (const [file, expected] of Object.entries({ ...blind.beforeAssignment, ...blind.submission })) {
    const bytes = await readFile(join(exercise, file))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, file)
  }
  const assessment = execFileSync(
    process.execPath,
    ['--permission', '--allow-fs-read=' + root, 'judge.mjs'],
    { cwd: exercise, encoding: 'utf8' },
  )
  assert.deepEqual(JSON.parse(assessment), blind.result)
  console.log('Verified the original blind exercise against the installed package')
  npm('install', '--ignore-scripts', '--install-links', '--no-audit', '--no-fund',
    resolve('tests/fixtures/semantic-kernel-plugin'))
  execFileSync(process.execPath, ['--input-type=module'], {
    cwd: root,
    input: await readFile('tests/semantic-kernel-extension.mjs', 'utf8'),
    stdio: ['pipe', 'inherit', 'inherit'],
  })
  await cp('docs/features/entity-modeling-language/examples', join(root, 'examples'), {
    recursive: true,
  })
  const snippets = ['operation-consumer.mts']
  await cp('tests/fixtures/operation-consumer.mts', join(root, 'operation-consumer.mts'))
  const metricGuide = join('docs', 'features', 'metrics', 'api.ko.md')
  const metricText = await readFile(join(root, 'node_modules', name, metricGuide), 'utf8')
  assert.equal(metricText, await readFile(metricGuide, 'utf8'))
  const metricExamples = [...metricText.matchAll(/```ts\n([\s\S]*?)```/g)]
  assert.equal(metricExamples.length, 3)
  for (const [index, [, code]] of metricExamples.entries()) {
    const file = `metric-example-${index}.mts`
    await writeFile(join(root, file), code)
    snippets.push(file)
  }
  await cp('tests/context-package.mjs', join(root, 'context-package.mjs'))
  execFileSync(process.execPath, ['--permission', '--allow-fs-read=' + root, 'context-package.mjs'], {
    cwd: root,
    stdio: 'inherit',
  })
  const contextGuide = join('docs', 'features', 'reactive-context', 'api.ko.md')
  const installedGuide = await readFile(join(root, 'node_modules', name, contextGuide), 'utf8')
  assert.equal(installedGuide, await readFile(contextGuide, 'utf8'))
  const contexts = [...installedGuide.matchAll(/```ts\n([\s\S]*?)```/g)]
  assert.equal(contexts.length, 4)
  for (const [index, [, code]] of contexts.entries()) {
    const file = `context-example-${index}.mts`
    await writeFile(join(root, file), code)
    snippets.push(file)
  }
  for (const guideName of [
    'composition-algebra',
    'type-system',
    'fields-and-components',
    'entities-and-templates',
    'relations',
    'expressions-and-operations',
    'queries',
    'functions-and-packages',
  ]) {
    const guide = await readFile(`docs/features/entity-modeling-language/${guideName}.ko.md`, 'utf8')
    const blocks = [...guide.matchAll(/```ts\n([\s\S]*?)```/g)]
    assert.ok(blocks.length > 0, guideName)
    for (const [index, [, code]] of blocks.entries()) {
      const file = `examples/${guideName}-${index}.ts`
      await writeFile(join(root, file), code)
      snippets.push(file)
    }
  }
  execFileSync(
    process.execPath,
    [
      resolve('node_modules/typescript/bin/tsc'),
      '--noEmit',
      '--strict',
      '--module',
      'NodeNext',
      '--target',
      'es2023',
      '--types',
      'node',
      '--typeRoots',
      resolve('node_modules/@types'),
      '--allowImportingTsExtensions',
      'examples/verify.test.ts',
      'examples/measure.ts',
      ...snippets,
    ],
    { cwd: root, stdio: 'inherit' },
  )
  for (const file of snippets) execFileSync(process.execPath, [file], { cwd: root, stdio: 'inherit' })
  console.log('Verified', snippets.length, 'public TypeScript guide examples')
  execFileSync(process.execPath, ['--test', 'examples/verify.test.ts'], { cwd: root, stdio: 'inherit' })
  const examples = join(root, 'examples')
  for (const folder of ['character', 'inventory', 'equipment', 'guild', 'spaceship', 'factory']) {
    const guide = await readFile(join(examples, folder, 'README.md'), 'utf8')
    const blocks = [...guide.matchAll(/```js\n([\s\S]*?)```/g)]
    assert.equal(blocks.length, 1, folder)
    execFileSync(process.execPath, ['--input-type=module'], {
      cwd: examples,
      input: blocks[0][1],
      stdio: ['pipe', 'inherit', 'inherit'],
    })
    console.log('Verified public example', folder)
  }
  const session=await exerciseLanguageServer(join(root, 'node_modules', '.bin', 'everlight-lsp'),['--stdio'],root)
  assert.deepEqual(session.suggested,['traveller','shelterSeconds'])
  const customTypes = await exerciseLanguageServer(join(root,'node_modules','.bin','everlight-lsp'),['--stdio'],root,undefined,{
    kind:'schemaSet',version:1,id:'Deck',parts:[
      {kind:'useSchema',id:'arrangement',key:'music',tags:['music']},
      {kind:'useSchema',id:'lights',key:'vfx',tags:['vfx']},
      {kind:'useSchema',id:'schemaSet',key:'schemaSet',tags:['schemaSet']},
    ]
  })
  assert.deepEqual(customTypes.suggested,['id','kind','parts','version'])
  const chosen=await exerciseLanguageServer(join(root,'node_modules','.bin','everlight-lsp'),['--stdio'],root,{
    kind:'plugins',version:1,requires:[{id:'simulation.forest',version:1}]
  })
  assert.deepEqual(chosen.suggested,['grove'])
  const shot=await exerciseLanguageServer(join(root,'node_modules','.bin','everlight-lsp'),['--stdio'],root,{
    kind:'plugins',version:1,requires:[{id:'gameplay.abilities',version:1}]
  })
  assert.deepEqual(shot.suggested,['Ranger'])
  const notices=await readFile(join(root,'node_modules',name,'THIRD-PARTY-NOTICES.txt'),'utf8')
  for(const entry of ['vscode-jsonrpc','vscode-languageserver','vscode-languageserver-protocol','vscode-languageserver-types','vscode-languageserver-textdocument'])
    assert.ok(notices.includes(entry+' '),entry)
  assert.deepEqual(Object.keys(tree.dependencies), [name])
  assert.deepEqual(Object.keys(tree.dependencies[name].dependencies).sort(), [
    'jsonc-parser',
    'temporal-polyfill',
    'yaml',
    'zod',
  ])
  const guide = await readFile('docs/guides/architecture/core.ko.md', 'utf8')
  const guideExamples = [...guide.matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code)
  function exampleContaining(fragment) {
    const matches = guideExamples.filter((code) => code.includes(fragment))
    assert.equal(matches.length, 1, fragment)
    return matches[0]
  }
  const sample = exampleContaining('evaluate(world, 9)')
  await writeFile(join(root, 'survey.mjs'), sample)
  const run = (script) => execFileSync(process.execPath, [script], { cwd: root, encoding: 'utf8' })
  // Every example shipped in the isolated package must be usable without
  // renderer or repository-only authoring tools.
  assert.deepEqual((await readdir(join(root, 'node_modules', name, 'examples'))).sort(), [
    'check-world.mjs',
    'cloud-light.mjs',
    'compile.mjs',
    'headless.mjs',
    'metrics',
    'multi-world-runtime',
  ])
  const metrics = JSON.parse(run(join('node_modules', name, 'examples', 'metrics', 'headless.mjs')))
  assert.deepEqual(metrics.hunt, { lifetime: 48, progress: 30, grants: 1 })
  assert.deepEqual(metrics.menuUpdates, [[8], [8], [8]])
  assert.deepEqual(metrics.dps, [[0, 0], [10, 20], [12, 30], [15, 10], [17, 0]])
  await writeFile(
    join(root, 'start.mjs'),
    `
    import assert from 'node:assert/strict'
    import { readFile } from 'node:fs/promises'
    import { Runtime, analysisRegion, sampleTerrainGrid, analyzeTerrain } from 'everlight-engine/core'
    import { compileExample } from './node_modules/everlight-engine/examples/compile.mjs'
    const path = import.meta.resolve('everlight-engine/worlds/03-krossa.json')
    const source = await readFile(new URL(path),'utf8')
    const frames = []
    const host = {
      resize() {}, dispose() {},
      prepare() { return { draw: f => frames.push(f), dispose() {} } }
    }
    const engine = new Runtime(host,compileExample)
    await engine.load(source,{bookmark:'braids'})
    assert.equal(frames.length,1)
    assert.equal(frames[0].t,20)
    assert.deepEqual(frames[0].pose,engine.manual.pose())
    const grid = sampleTerrainGrid(engine.terrain.bed,analysisRegion(0,0,100),16)
    const fields = analyzeTerrain(grid,90)
    assert.equal(fields.slope.length,256)
    assert.equal(fields.accumulation.reduce((sum,count,i) =>
      fields.downstream[i] < 0 ? sum+count : sum,0),256)
    await engine.dispose()
  `,
  )
  run('start.mjs')
  const compositionGuide = await readFile(
    join(root, 'node_modules', name, 'docs/guides/language/composition.ko.md'),
    'utf8',
  )
  const blocks = compositionGuide.split('```js\n').slice(1)
  const expected = ['4.5\n3', 'Early light', 'Scout', '55']
  assert.equal(blocks.length, expected.length)
  for (const [i, block] of blocks.entries()) {
    const file = 'composition-' + i + '.mjs'
    await writeFile(join(root, file), block.split('```')[0])
    assert.equal(run(file).trim(), expected[i])
  }
  await writeFile(
    join(root, 'score.mts'),
    `
    import { component, compileGame, entity, game, boost, event, when, seconds, ref, chance } from 'everlight-engine/composition'
    import { clock, compileClock, instant, rate, duration } from 'everlight-engine/time'
    import { declarationReader } from 'everlight-engine/authoring'
    import { compileScenario, scenario, cueAt } from 'everlight-engine/scenario'
    import { indexedDBStore } from 'everlight-engine/persistence/indexeddb'
    import { compilePersistence, persistence, saveOnChange } from 'everlight-engine/persistence'
    import { primitive, algebra, magnitude, derive } from 'everlight-engine/composition'
    import {z} from 'zod'
    import { field, integerInput, numberInput, payload, emit, multiply, cue, type EventValue } from 'everlight-engine/composition'
    import {batch,message,cues,targeted,type EventBuffer} from 'everlight-engine/composition'
    import {detail, reason, reported, recover, onError, reject as refuse, reasonSchema, type Reason, type ErrorDetail} from 'everlight-engine/composition'
    const stockDetail: ErrorDetail = detail('available',ref('grain'))
    const shortage: Reason = reason('mill.short',stockDetail,detail('ordered',payload()))
    const refused = refuse(reasonSchema.parse(shortage))
    const recount = recover(refused,onError(shortage,emit('stock',reported('available',0))))
    import {withValue,local,type Local} from 'everlight-engine/composition'
    const heldBatch: Local = local('batch')
    const pack = withValue(heldBatch,ref('grain'),emit('shipped',heldBatch))
    // @ts-expect-error A binding is read-only and cannot be an ECS target.
    increment(heldBatch,1)
    // @ts-expect-error A component cannot declare a lexical variable.
    withValue(ref('grain'),3,pack)
    import { referenceReport, compileGameResult, type ReferenceReport, type ReferenceSite } from 'everlight-engine/composition'
    const checkReferences = compileGameResult(game(entity('Mill',derive('available',ref('lost')))))
    if (!checkReferences.ok) {
      const group: ReferenceReport | undefined = referenceReport(checkReferences.error)
      const entry: ReferenceSite | undefined = group?.sites[0]
      if (entry?.access !== 'read') throw new Error('lost origin')
    }
    // @ts-expect-error Fallbacks can read numeric expressions only.
    reported('available',refused)
    import {ability,spend,damage,cooldown,ready} from 'everlight-engine/gameplay'
    import {combatant, strike, abilities} from 'everlight-engine/gameplay'
    import {registry as pluginRegistry} from 'everlight-engine/plugins'
    pluginRegistry(abilities)
    const readyGame: Result<Game> = gameResult(
      combatant({id:'Tower',health:10}),combatant({id:'Scout',health:5,energy:4}),
      strike({id:'fire',actor:'Scout',cost:2,damage:3,cooldown:'1s'}))
    const useFuel = ability(spend(ref('fuel'),1),cooldown(ref('until'),seconds(2)),damage(ref('hull'),3))
    const land = when(targeted(event('land')),useFuel)
    const available = ready(ref('until'))
    // @ts-expect-error A cooldown needs an explicit duration.
    cooldown(ref('until'), 2)
    import { entityResult, systemResult, gameResult, composeResult, matching, frequency, increment, ok,
      type Game, type Result } from 'everlight-engine/composition'
    import {domainResult} from 'everlight-engine/domains'
    import {networkResult,replicate,serverOnly} from 'everlight-engine/network'
    import {meters, distance, elapsed, per, sum, measureResult, type Quantity} from 'everlight-engine/units'
    import {grid} from 'everlight-engine/streaming'
    const cruise = per(distance(meters(100)), elapsed(duration('5s')))
    const calculated: Result<Quantity<'m/s'>> = measureResult(cruise)
    import { celsius, kelvin, temperatureDelta, difference, convert, times } from 'everlight-engine/units'
    const rise: Result<Quantity<'deltaK'>> = measureResult(difference(celsius(15), celsius(-3)))
    const station: Result<Quantity<'K'>> = measureResult(convert(sum(celsius(-5), temperatureDelta(7)), 'K'))
    import { axis, compileField, lattice, point, sample, scalarField, space, type Field } from 'everlight-engine/field'
    import {valuesOf,readout,inspector,compileInspector,fieldInspector,removeReadout} from 'everlight-engine/inspection'
    const selectTick = valuesOf<{ frames: readonly { tick: number }[] }>()
    compileInspector(inspector('Log',readout('first','시각',selectTick('frames',0,'tick'))))
    compileInspector(inspector('Weather',fieldInspector(),removeReadout('grid')))
    // @ts-expect-error Array selection requires an integer index.
    selectTick('frames','0','tick')
    // @ts-expect-error A readout must end at a scalar.
    selectTick('frames',0)
    // @ts-expect-error The record does not declare this key.
    selectTick('frames',0,'time')
    const summit = space('Summit', 'm')
    import {controller, obstacles, enclosure, post, block, compileController, slide as slideAlong, type Movement} from 'everlight-engine/physics'
    const trailStart=point(summit,0,0)
    const trailEnd=point(summit,3,6)
    const hiking=compileController(controller('Hiker',summit,quantity('m',.26),slideAlong(),
      obstacles(enclosure('Clearing',trailStart,trailEnd),post('Oak',point(summit,2,3),quantity('m',.4)))))
    const stride:Result<Movement<typeof summit>>=hiking.move(point(summit,1,1),point(summit,2,4))
    // @ts-expect-error A point on a different deck must be transformed before movement.
    hiking.move(trailStart,point(space('Valley','m'),1,1))
    // @ts-expect-error Corners must share a coordinate system.
    block('beam',trailStart,point(space('Valley','m'),0,2))
    // @ts-expect-error Explicitly convert a radius in cm to the deck unit.
    controller('Hiker',summit,quantity('cm',26),slideAlong())
    // @ts-expect-error A post has a length, not a duration.
    post('Bad',trailStart,quantity('s',1))
    import {standardSchemas,compileSchemas,schemaSet,useSchema,schemaAlias, type SchemaPlan} from 'everlight-engine/schemas'
    const edition:SchemaPlan=compileSchemas(schemaSet('Desk',standardSchemas.ir,schemaAlias('tune',useSchema('music'))))
    edition.json('tune')
    // @ts-expect-error Serialized references are ids, not user callbacks.
    useSchema(()=>{})
    import {music,stem,onOutput,crossfade,soundtrack,compileSoundtrack,type MusicFrame} from 'everlight-engine/audio'
    import {audioGraph,bus,control,lowpass,pan,gain,looping,mix,speaker,compileAudioGraph,type AudioGraphPlan} from 'everlight-engine/audio'
    const audioPatch:AudioGraphPlan=compileAudioGraph(audioGraph('Pier',
      bus('air',looping('wind'),lowpass(quantity('Hz',4600)),pan(0),gain(control('wind',normalized(),seconds(.2)))),
      speaker('main',mix('air'))))
    const audioInput:Result<readonly number[]>=audioPatch.sample({wind:.3})
    import { connectAudio, type AudioPlayback, type AudioPort } from 'everlight-engine/audio'
    declare const context: BaseAudioContext
    declare const windBuffer: AudioBuffer
    const port:AudioPort<AudioBuffer>=context
    const attached:Result<AudioPlayback>=connectAudio(audioPatch,port,{wind:windBuffer})
    // @ts-expect-error A browser source needs a decoded AudioBuffer.
    connectAudio(audioPatch,context,{wind:new Float32Array(64)})
    if(attached.ok){
      const started:Result<void>=attached.value.start({wind:.5})
      if(started.ok) attached.value.update({wind:0},context.currentTime+1)
      // @ts-expect-error Fade duration is a game interval.
      attached.value.fade(2,.2)
      attached.value.close()
    }
    // @ts-expect-error A gain is normalized. A cutoff is measured in Hz.
    gain(control('high',range('Hz',300,5000)))
    // @ts-expect-error Stereo position requires a unitless ratio.
    pan(quantity('m',2))
    // @ts-expect-error Response time must have an explicit duration.
    control('wind',normalized(),.19)
    // @ts-expect-error A gain stage cannot be a source.
    bus('none',gain(.3))
    const themeMusic=music('Theme',stem('calm'),stem('alarm'),onOutput('ring',crossfade('alarm',seconds(2))))
    const levels:Result<MusicFrame>=compileSoundtrack(soundtrack(themeMusic)).read(.5)
    import {reviewer,musicReviewSchema,type MusicReview} from 'everlight-engine/review'
    import {sourceSpanSchema} from 'everlight-engine/authoring'
    import {controllerReviewSchema, controllerSummarySchema, movementSchema, type ControllerReview, type MoveQuery} from 'everlight-engine/review'
    const routeQuery:MoveQuery={from:point(summit,1,1),to:point(summit,2,4)}
    const walkReport=reviewer().preview({name:'deck.json',format:'json',text:JSON.stringify(hiking.ir),move:routeQuery})
    if(walkReport.ok){
      const selected:ControllerReview=controllerReviewSchema.parse(walkReport.controller)
      selected.movement?.legs[0]?.hit?.contacts[0].source.start.offset
    }
    if(stride.ok)movementSchema.parse(stride.value)
    // @ts-expect-error Plane coordinates must carry their frame.
    reviewer().preview({name:'deck.json',format:'json',text:'{}',move:{from:{x:1,z:1},to:trailEnd}})
    import { audioGraphReviewSchema, type AudioGraphReview } from 'everlight-engine/review'
    const audioRequest = {name:'pier.json',format:'json' as const,text:JSON.stringify(audioPatch.ir)}
    const audioReview = reviewer().preview({...audioRequest,controls:{wind:.3}})
    if(audioReview.ok){
      const report:AudioGraphReview=audioGraphReviewSchema.parse(audioReview.audioGraph)
      sourceSpanSchema.parse(report.output.inputs[0].source)
    }
    // @ts-expect-error Control targets are numbers in the declared ranges.
    reviewer().preview({...audioRequest,controls:{wind:'loud'}})
    const trackReport=reviewer().preview({name:'port.json',format:'json',text:JSON.stringify(themeMusic)})
    if(trackReport.ok){
      const mix:MusicReview=musicReviewSchema.parse(trackReport.music)
      sourceSpanSchema.parse(mix.stems[0].source)
    }
    import {pcm,type MixReport} from 'everlight-engine/audio'
    const stemInput = pcm(48000,new Float32Array(128))
    const renderedAudio:Result<MixReport> = compileSoundtrack(soundtrack(themeMusic)).mixInto(
      0,{calm:stemInput,alarm:stemInput},pcm(48000,new Float32Array(128)),'clip')
    // @ts-expect-error A mixer only accepts f32 channels.
    pcm(44100,new Float64Array(16))
    // @ts-expect-error Crossfades require explicit durations.
    crossfade('alarm',2)
    // @ts-expect-error A device handle is not a game output.
    soundtrack(themeMusic,{source:'wind'})
    import {vfx,compileVfx,impactVfx,removeLayer,spray,emission,delay,sparks,type VfxFrame} from 'everlight-engine/vfx'
    const mutedFlash = compileVfx(vfx('Metal',impactVfx(),removeLayer('flash')))
    import {type VfxProfile} from 'everlight-engine/vfx'
    const envelopes:Result<VfxProfile>=mutedFlash.sample(.1)
    import {type VfxReview,vfxReviewSchema} from 'everlight-engine/review'
    const reviewed=reviewer().preview({name:'metal.json',format:'json',text:JSON.stringify(mutedFlash.ir)})
    if(reviewed.ok) {
      const checked:VfxReview=vfxReviewSchema.parse(reviewed.vfx)
      if(checked.window?.nextTick === 0) throw Error('Expected the following change')
    }
    const metalHit = mutedFlash.spawn(emission(summit,[0,1,2],[0,1,0],111))
    if(metalHit.ok){
      const rush:Result<VfxFrame> = metalHit.value.read(.125)
      metalHit.value.readInto(mutedFlash.createBuffer(),0)
    }
    // @ts-expect-error The frame of emission is in meters.
    emission(space('Wall','cm'),[1,1,0],[0,0,1],1)
    // @ts-expect-error A wait uses a duration with a unit.
    delay(100, sparks())
    // @ts-expect-error The spread is an angle.
    spray(2,quantity('m/s',3),quantity('s',1),quantity('m/s2',0))
    // @ts-expect-error Convert speed to m/s first.
    spray(2,quantity('km/h',3),quantity('deg',1),quantity('m/s2',0))
    const sites = lattice(summit, axis(-10, 10, 3), axis(0,4,2))
    const weather: Field<typeof summit, 'degC'> = scalarField(sites,'degC',[-10,-5,0,-2,3,8])
    const spot = point(summit,5,2)
    const temperature: Result<Quantity<'degC'>> = compileField(weather).read(spot)
    import {coordinates,sampleAt} from 'everlight-engine/composition'
    const localAir=sampleAt(weather,coordinates(summit,ref('x'),ref('z')))
    compileGame(game(entity('Probe',component('x',5),component('z',2),derive('air',localAir))))
    // @ts-expect-error A dynamic reading also requires the frame used by the lattice.
    sampleAt(weather,coordinates(space('Coast','m'),ref('x'),ref('z')))
    const air: Result<Quantity<'K'>> = measureResult(convert(sample(weather,spot),'K'))
    import {elevationPatch, type Readings, surface, surfaceResult, compileSurface, type Surface, type SurfacePoint} from 'everlight-engine/field'
    // @ts-expect-error Height must have the length unit of the coordinate frame.
    surface(weather,distance(meters(1)))
    const survey = {id:'Summit' as const,side:3,heights:new Float32Array(9)}
    const patch=elevationPatch(survey,{column:0,row:0,columns:3,rows:3})
    if(patch.ok){
      const alpine:Surface<typeof summit>=surface(patch.value,distance(meters(1)))
      const grounded:Result<SurfacePoint<typeof summit>>=compileSurface(alpine).read(spot)
      const loaded:Result<Surface<typeof summit>>=surfaceResult(patch,ok(distance(meters(1))))
      // @ts-expect-error A footprint in another unit needs a conversion.
      surface(patch.value,elapsed(duration('1s')))
      // @ts-expect-error Surface coordinates belong to this patch.
      compileSurface(alpine).read(point(space('Coast','m'),0,0))
      const samples: Result<Readings<'m'>>=compileField(patch.value).readMany(summit,Float32Array.of(0),Float32Array.of(0))
      // @ts-expect-error The coordinates belong to another survey.
      sample(patch.value,point(space('Coast','m'),0,0))
    }
    // @ts-expect-error Coordinate systems are distinct even when both use metres.
    sample(weather,point(space('Coast','m'),5,2))
    // @ts-expect-error A field of temperatures cannot provide lengths.
    sum(distance(meters(10)),sample(weather,spot))
    // @ts-expect-error Add a change in temperature to a reading.
    sum(kelvin(10), kelvin(20))
    // @ts-expect-error A change is not an absolute temperature.
    convert(temperatureDelta(3), 'degC')
    // @ts-expect-error Change the temperature interval by a factor, not the temperature point.
    times(celsius(10), quantity('ratio', 0.5))
    grid(meters(20))
    import {bind, signal, inlet, cadence, atTick, remap, signals, compileSignals, type Signal, type Normalized} from 'everlight-engine/signals'
    import {normalized, accelerationRange} from 'everlight-engine/units'
    const physics = cadence('physics',frequency(60))
    import {lookup} from 'everlight-engine/signals'
    import {range} from 'everlight-engine/units'
    const east=signal(ref('Probe','x'),range('m',-10,10),'gps','Summit')
    const south=signal(ref('Probe','z'),range('m',0,4),'gps','Summit')
    const reading:Signal<'degC','gps'>=lookup(weather,east,south)
    const monitorAir=inlet(ref('Probe','air'),range('degC',-15,10),physics)
    compileSignals(signals('Survey',game(entity('Probe',component('x',5),component('z',2),component('air',0))),
      bind(monitorAir,atTick(physics,reading))))
    // @ts-expect-error Project the second position signal onto the same clock first.
    lookup(weather,east,atTick(physics,south))
    // @ts-expect-error The map expects both coordinates in metres.
    lookup(weather,east,signal(ref('Probe','z'),range('cm',0,400),'gps','Summit'))
    // @ts-expect-error Equal units do not imply equal frames.
    lookup(weather,signal(ref('Probe','x'),range('m',-10,10),'gps','Coast'),south)
    const level = signal(ref('Audio','amplitude'),normalized(),'audio')
    const gravity = inlet(ref('Body','gravity'),accelerationRange(0,20),physics)
    const gravityFrom = (x:Signal<Normalized>) => remap(atTick(physics,x),normalized(),accelerationRange(2,20))
    const wired = signals('Link',game(entity('Audio',component('amplitude',.5)),entity('Body',component('gravity',0))),bind(gravity,gravityFrom(level)))
    compileSignals(wired).game.create().advanceTo(1)
    // @ts-expect-error The normalized signal still has the wrong unit even after clock alignment.
    bind(gravity,atTick(physics,level))
    // @ts-expect-error The audio clock is not the physics clock.
    bind(gravity,remap(level,normalized(),accelerationRange(2,20)))
    // @ts-expect-error A distance cannot be added to a duration.
    sum(distance(meters(1)), elapsed(seconds(1)))
    import {audioMeter,compileMeter,compileMotion,verticalBody,rms,withFloor,floorAt} from 'everlight-engine/domains'
    import {track,keyframe,compileTrack,sampleTrack} from 'everlight-engine/animation'
    import {gameTime,gameTick,durationTicks,deadline} from 'everlight-engine/composition'
    const buzzer=when(deadline(ref('due')),emit('ring',gameTick()))
    import { changed, decreased, increased, type ChangeTrigger } from 'everlight-engine/composition'
    const decrease:ChangeTrigger=decreased(ref('health'))
    when(decrease, emit('oldHealth',payload('before')))
    when(changed(ref('level')), emit('newLevel',payload('after')))
    // @ts-expect-error Transition sources must be discrete component locations.
    increased(gameTime())
    // @ts-expect-error A continuously sampled expression cannot be an absolute deadline.
    deadline(gameTick())
    import {playhead,playWhen,pauseWhen,seekWhen,compilePlayhead,marker,type Marker} from 'everlight-engine/animation'
    const ring:Marker=marker(seconds(.5),emit('bell',gameTick()))
    playhead('Elevator',playWhen(event('rise')),ring)
    // @ts-expect-error Markers require a duration in seconds.
    marker(.5,emit('bell'))
    // @ts-expect-error A game trigger is not an effect.
    marker(seconds(.5),event('ring'))
    const cursorPlan=compilePlayhead(playhead('Rise',playWhen(event('start')),pauseWhen(event('hold')),seekWhen(event('scrub'),payload())))
    import {defineFeature, type FeatureSource} from 'everlight-engine/composition'
    const locateClosing:FeatureSource={sourcePath:(path,part)=>path[2]==='rules'?['closes',part]:undefined}
    const market=defineFeature(z.strictObject({name:z.string()}), ({name})=>entity(name),locateClosing)
    market({name:'Shop'})
    const cursorSignal:Signal<'s','simulation'>=cursorPlan.time
    const cursorGame=compileGame(game(cursorPlan.entity,entity('Metered',derive('timestamp',gameTick()),derive('ticks',durationTicks(.25)))))
    const cursorRun=cursorGame.create()
    const moved:Result<number>=cursorRun.tryAdvanceToTick(1234)
    import type { ScheduledTimer } from 'everlight-engine/composition'
    const nextTimers:Result<readonly ScheduledTimer[]>=cursorRun.timerQueue()
    // @ts-expect-error A scheduler observation is immutable.
    if (nextTimers.ok) nextTimers.value[0].due=0
    const exactInstant:number=cursorRun.tick
    // @ts-expect-error Controls require explicit game triggers.
    playWhen('land')
    // @ts-expect-error Position is a numeric expression, not a string-encoded action.
    seekWhen(event('scrub'),'reset')
    const liftTrack=track('m', keyframe(seconds(0),quantity('m',0)),keyframe(seconds(0.25),quantity('m',2)))
    const lift=compileTrack(liftTrack)
    const travel:Result<Quantity<'m'>>=lift.read(0.125)
    sampleTrack(lift.ir,gameTime())
    // @ts-expect-error Extending a track cannot change its units.
    track(lift.ir,keyframe(seconds(1),quantity('m/s',1)))
    import {quantity} from 'everlight-engine/units'
    const monitor = compileMeter(audioMeter('Radio',cadence('analysis',frequency(10)),rms()))
    const body = compileMotion(verticalBody('Body',physics,{height:distance(meters(100)),gravity:quantity('m/s2',2),accepts:accelerationRange(0,20)}))
    const floor=compileMotion(withFloor(body.ir,floorAt(quantity('m',10),range('m',0,100),'hit')))
    const contactClock:'physics'=floor.floor.clock.id
    import {animate} from 'everlight-engine/signals'
    const headSignal=signal(ref('Cabin','time'),range('s',0,60),'film')
    const cabinHeight:Signal<'m','film'>=animate(liftTrack,headSignal)
    import {Screen, type Rotation, readUIResult} from 'everlight-engine/ui'
    const staticTurn:Rotation=quantity('deg',60)
    const lens=new Screen({game:cursorGame})
    const blank: Result<void> = lens.tryCommit([])
    readUIResult([])
    // @ts-expect-error A length signal cannot be assigned to an icon rotation.
    const tilt:Rotation=cabinHeight
    import {observeSignal, type SignalObservation} from 'everlight-engine/signals'
    const projected:Result<SignalObservation<'m'>>=observeSignal(cursorGame, animate(liftTrack,cursorPlan.time))
    if(projected.ok) {
      const sampled:Result<number>=projected.value.evaluate(cursorRun)
      // @ts-expect-error The published track has a length unit.
      const degrees:'deg'=projected.value.output.unit
    }
    cursorRun.dispose()
    import {blend,clamp} from 'everlight-engine/signals'
    const amountSignal=signal(ref('Cabin','amount'),normalized(),'film')
    const blended:Signal<'m','film'>=blend(cabinHeight,cabinHeight,clamp(amountSignal,normalized()))
    // @ts-expect-error A blend weight has to be a normalized scalar.
    blend(cabinHeight,cabinHeight,headSignal)
    // @ts-expect-error Blend values must use the same clock.
    blend(cabinHeight,atTick(physics,cabinHeight),amountSignal)
    // @ts-expect-error Length and time cannot be mixed without a mapping.
    blend(cabinHeight,headSignal,amountSignal)
    // @ts-expect-error The clamp limits have the same unit as the input.
    clamp(cabinHeight,range('cm',0,100))
    import {channel,clip,clipResult,compileClip,type Pose} from 'everlight-engine/animation'
    const liftPart=clip(channel('height',liftTrack))
    const pitch=channel('tilt',track('deg',keyframe(seconds(0),quantity('deg',0)),keyframe(seconds(1),quantity('deg',20))))
    const rig=clip(liftPart,pitch)
    const rigPlan=compileClip(rig)
    const pose:Result<Pose<typeof rig>>=rigPlan.read(.5)
    const tiltSignal:Signal<'deg','film'>=rigPlan.signals(headSignal).tilt
    const rotation:Rotation=tiltSignal
    import {joint,skeleton,offset,drive,slide,turn,compileSkeleton,skeletonResult,type PoseInputs,type JointPose} from 'everlight-engine/animation'
    const foot=skeleton(space('Walker','m'),joint('Toe','Ankle',offset('m',0,-.08,.2)))
    const walker=skeleton(foot,joint('Ankle',null,slide('y',drive('height','m')),turn('x',drive('tilt','deg'))))
    const fk=compileSkeleton(walker)
    const stepPose:PoseInputs<typeof walker>={height:quantity('m',.1),tilt:quantity('deg',3)}
    const walking:Result<JointPose<typeof walker>>=fk.read(stepPose)
    const ankle:number=fk.rest.joints.Ankle.position[1]
    if (pose.ok) fk.read(pose.value)
    skeletonResult(ok(foot),ok(joint('Ankle',null)))
    // @ts-expect-error A linear channel cannot replace a rotation.
    fk.read({height:quantity('m',.1),tilt:quantity('m',3)})
    // @ts-expect-error Missing drives are not implicitly zero in a requested pose.
    fk.read({height:quantity('m',.1)})
    // @ts-expect-error Only declared joints are available on a pose.
    fk.rest.joints.Heel
    // @ts-expect-error Fragments from another coordinate space need an explicit conversion.
    skeleton(foot,skeleton(space('Summit','m'),joint('Root',null)))
    import {blendAt,blendTree,blendTreeResult,compileBlendTree} from 'everlight-engine/animation'
    const restStop=blendAt(quantity('normalized',0),rig)
    const motionStop=blendAt(quantity('normalized',1),rig)
    const walkCycle=blendTree('normalized',restStop,motionStop)
    const cyclePlan=compileBlendTree(walkCycle)
    const liftChannel:Signal<'m','film'>=cyclePlan.signals(headSignal,amountSignal).height
    const cyclePose:Result<Pose<typeof rig>>=cyclePlan.read(.25,quantity('normalized',1))
    import {rig as joinMotion, rigResult, compileRig, type Rig, type JointBuffer} from 'everlight-engine/animation'
    const strideRig:Rig<typeof walker,typeof walkCycle>=joinMotion(walker,walkCycle)
    const linkedRig=compileRig(strideRig)
    const frameBuffer:JointBuffer<typeof walker>=linkedRig.createBuffer()
    const movedJoints:Result<JointPose<typeof walker>>=linkedRig.read(.25,quantity('normalized',.4))
    linkedRig.readInto(frameBuffer,.25,quantity('normalized',.4))
    compileRig(joinMotion(walker,rig)).read(.25)
    import {constrain, constrainResult, twoBone, reach, type RigTrace} from 'everlight-engine/animation'
    const connected=skeleton(walker,joint('Sole','Toe',offset('m',0,0,.04)),joint('Target',null))
    const linkedBody=joinMotion(connected,walkCycle)
    const footGoal=reach(twoBone('Ankle','Toe','Sole','z'),'Target','clamp')
    const jointTrace:Result<RigTrace<typeof connected>>=compileRig(constrain(linkedBody,footGoal)).trace(.25,quantity('normalized',.5))
    const contact=constrainResult(ok(linkedBody),ok([footGoal]))
    import {projectOn,alignToNormal,footIK,type ContactSample} from 'everlight-engine/animation'
    const underfoot=surface(scalarField(lattice(walker.space,axis(-1,1,2),axis(-1,1,2)),'m',[0,.2,0,.2]),quantity('m',.1))
    const groundGoal=projectOn(footGoal,underfoot,drive('height','m'))
    const planted=constrain(linkedBody,alignToNormal(groundGoal,'y'))
    const stance=compileRig(planted).trace(.25,quantity('normalized',.5))
    if(stance.ok){const support:ContactSample|undefined=stance.value.contacts?.[0]}
    constrainResult(ok(linkedBody),ok(footIK(footGoal,underfoot,quantity('m',0))))
    // @ts-expect-error An offset in cm needs an explicit conversion.
    footIK(footGoal,underfoot,quantity('cm',3))
    // @ts-expect-error Tilt is an angle channel and cannot supply lift.
    constrain(linkedBody,footIK(footGoal,underfoot,drive('tilt','m')))
    // @ts-expect-error Unknown lift channels are detected at the call site.
    constrainResult(linkedBody,footIK(footGoal,underfoot,drive('missing','m')))
    const wrongFrame=surface(scalarField(sites,'m',[1,1,1,0,0,0]),quantity('m',.2))
    // @ts-expect-error The foot and surface frames must match even with the same unit.
    constrain(linkedBody,footIK(footGoal,wrongFrame,quantity('m',.1)))
    // @ts-expect-error The original skeleton does not declare Sole or Target.
    constrain(strideRig,footGoal)
    // @ts-expect-error Missing targets are caught for literal skeletons.
    constrainResult(linkedBody,reach(twoBone('Ankle','Toe','Sole','z'),'Guide'))
    const assembledRig=rigResult(ok(walker), ok(walkCycle))
    if(assembledRig.ok)compileRig(assembledRig.value).read(0,quantity('normalized',0))
    // @ts-expect-error The clip is missing the angular channel.
    joinMotion(walker,liftPart)
    // @ts-expect-error The driver uses normalized values.
    linkedRig.read(.25,quantity('rad',.4))
    // @ts-expect-error The blend tree cannot run without a driver.
    linkedRig.read(0)
    const mounted=blendTreeResult('normalized',ok(restStop),ok(motionStop))
    if(mounted.ok) {
      const tilt:Signal<'deg','film'>=compileBlendTree(mounted.value).signals(headSignal,amountSignal).tilt
    }
    // @ts-expect-error The driver has to use the declared axis unit.
    cyclePlan.read(0,quantity('deg',1))
    // @ts-expect-error Driver and playhead clocks have to match.
    cyclePlan.signals(headSignal,atTick(physics,amountSignal))
    // @ts-expect-error A spatial coordinate cannot drive the scalar axis directly.
    cyclePlan.signals(headSignal,signal(ref('Cabin','amount'),normalized(),'film','stage'))
    // @ts-expect-error Stop units cannot change on extension.
    blendTree(walkCycle,blendAt(quantity('s',1),rig))
    // @ts-expect-error The axis cannot introduce a new channel.
    blendTree(walkCycle,blendAt(quantity('normalized',1),clip(channel('roll',liftTrack))))
    const carried=clipResult(ok(liftPart),ok(pitch))
    if(carried.ok) {
      const typedHeight:Signal<'m','film'>=compileClip(carried.value).signals(headSignal).height
      // @ts-expect-error The group does not publish this channel.
      compileClip(carried.value).signals(headSignal).weight
    }
    // @ts-expect-error Each channel retains its own unit.
    const wrongHeight:Signal<'m','film'>=rigPlan.signals(headSignal).tilt
    // @ts-expect-error Channels are indexed by the names present in the original group.
    if(pose.ok)pose.value.speed
    bind(floor.floor,atTick(physics,cabinHeight))
    // @ts-expect-error An amplitude is not a time in seconds.
    animate(liftTrack,level)
    // @ts-expect-error A playhead has no spatial frame.
    animate(liftTrack,signal(ref('Cabin','time'),range('s',0,60),'film','stage'))
    // @ts-expect-error A height cannot feed an acceleration port.
    bind(floor.gravity,atTick(physics,cabinHeight))
    bind(inlet(ref('Lamp','lit'),normalized(),physics),floor.grounded)
    const recording=monitor.read(48000,new Float32Array(48000))
    const entered=signals('Wire',game(monitor.entity,body.entity),bind(body.gravity,gravityFrom(monitor.amplitude)))
    import {expose,exposeResult,requiresPortsResult} from 'everlight-engine/signals'
    expose(monitor.entity,monitor.amplitude)
    exposeResult(ok(body.entity),ok(body.gravity))
    const exactClock: 'physics' = body.gravity.clock.id
    const sourceClock: 'analysis' = monitor.ir.clock.id
    const reportLevel=when(event('inspect'),emit('level',ref('Radio','amplitude')))
    requiresPortsResult(ok(reportLevel),ok(monitor.amplitude))
    // @ts-expect-error Changing amplitude units does not move a reading onto a new clock.
    bind(body.gravity,remap(monitor.amplitude,normalized(),accelerationRange(2,20)))
    if(recording.ok)compileSignals(entered).game.create({inputs:recording.value.inputs}).advanceTo(1)
    // @ts-expect-error Velocity must be a speed.
    verticalBody('Drop',physics,{height:distance(meters(100)),velocity:quantity('m',1),gravity:quantity('m/s2',2),accepts:accelerationRange(0,20)})
    const meter = entityResult('Dock',component('ticks',0))
    const counter = systemResult('Pulse',matching('ticks'),when(frequency(60),increment('ticks',1)))
    const harbor: Result<Game> = gameResult(composeResult(meter,counter))
    networkResult(domainResult(harbor),replicate(ref('Dock','ticks'),serverOnly()))
    // @ts-expect-error A component is only a fragment of an entity.
    gameResult(ok(component('ticks',0)))
    const amount = field('quantity', integerInput(1,80)), price = field('price', numberInput(0,100))
    const cargo: EventValue = {quantity:2,price:3}
    const shipment = compileGame(game(entity('Shop',when(event('receive', amount, price),emit('receipt',multiply(payload(amount),payload(price)))))))
    const deliveries=batch(message('receive',cargo))
    const pending = shipment.create().eventBuffer(64)
    if (pending.ok) {
      const buffer:EventBuffer=pending.value
      buffer.append(deliveries)
      buffer.drain({onError:'continue'})
    }
    shipment.create({inputs:cues(seconds(2),deliveries)})
    shipment.create().trySend('receive', cargo)
    shipment.withInputs({inputs:[cue(seconds(1),'receive',cargo)]})
    import type {Sampling} from 'everlight-engine/composition'
    const samples: Sampling = {through:1, step:frequency(60000,duration('1001s'))}
    shipment.replay(samples)
    // @ts-expect-error An event is not a regular sampling interval.
    const invalidTiming: Sampling = {through:1, step:event('receive')}
    // @ts-expect-error Text is not a numeric event field.
    shipment.create().send('receive',{quantity:'2',price:3})
    const square=primitive({ id:'units.square',version:1,parameters:['input'],options:z.null(),bind:()=>input=>input*input })
    compileGame(game(entity('Cell',derive('area',square(null,magnitude(3,4))))),{algebra:algebra(square)})
    // @ts-expect-error The declared operation has exactly one numeric expression.
    square(null,3,4)
    // @ts-expect-error The parameter schema is null.
    square({factor:2},3)
    import { openCatalogs, byKey, follow } from 'everlight-engine/game-data'
    const parseGame = declarationReader(compileGame)
    const parseData = declarationReader(openCatalogs)
    const planned: ReturnType<typeof compileGame> = parseGame.yaml('')
    const tables: readonly string[] = parseData.json('').collections
    const day = compileClock(clock(instant('2026-12-19T00:00:00Z'), rate('1h')))
    day.timeAt(duration('1s500ms'))
    const spec = scenario({clock:day.ir},{use:'gauge',options:{id:'Snow'}},cueAt('20s','sample'))
    const whenOpen: number = compileScenario(spec).elapsedAt('20s')
    import {library} from 'everlight-engine/composition'
    import {domainFeatures} from 'everlight-engine/domains'
    import {wireResult} from 'everlight-engine/signals'
    import {scenarioResult, type Scenario} from 'everlight-engine/scenario'
    const domain = library(domainFeatures)
    domain.use('playhead',{id:'Lift',controls:cursorPlan.ir.controls})
    const falling: Result<Scenario> = scenarioResult({clock:day.ir},
      domain.use('audioMeter',{id:'Radio',clock:monitor.ir.clock}),
      domain.use('verticalBody',{id:'Body',clock:physics,height:body.ir.height,gravity:body.ir.gravity,accepts:body.ir.accepts}),
      wireResult('Wire',bind(body.gravity,gravityFrom(monitor.amplitude))))
    if (falling.ok) compileScenario(falling.value,{features:domain})
    // @ts-expect-error A cadence is required to place this feature on the measurement clock.
    domain.use('audioMeter',{id:'Radio'})
    // @ts-expect-error Require a branded duration, a text duration or a declared instant.
    cueAt(1, 'sample')
    // @ts-expect-error A raw number is not a duration.
    day.timeAt(1.5)
    function front(source: unknown) {
      return openCatalogs(source).one(follow(byKey('works','08-romsdalen'),'Front'))
    }
    const run = compileGame(game(entity('A',component('n',0),when(event('fire'),boost('n',4,seconds(2)))))).create()
    const read: () => number = run.reader(ref('A','n'))
    const db = await indexedDBStore('demo',{factory:indexedDB})
    if(db.ok){
      const saves = compilePersistence(persistence('lake',1,saveOnChange(ref('A','n'))),db.value)
      const autosave = saves.watch('north',run)
      if(autosave.ok)await autosave.value.close()
      db.value.close()
    }
    // @ts-expect-error A duration cannot be a probability, even across the tarball boundary.
    chance(seconds(1), boost('n', 1, seconds(1)))
  `,
  )
  const playbackGuide = await readFile(join(root,'node_modules',name,'docs/guides/presentation/audio.ko.md'),'utf8')
  await writeFile(join(root,'playback.mts'),playbackGuide.split('```ts\n')[1].split('```')[0])
  const persistenceGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/gameplay/persistence.ko.md'), 'utf8')
  await writeFile(join(root, 'persistence.mts'), persistenceGuide.split('```ts\n')[1].split('```')[0])
  execFileSync(
    process.execPath,
    [
      resolve('node_modules/typescript/bin/tsc'),
      '--noEmit',
      '--strict',
      '--module',
      'NodeNext',
      '--target',
      'es2023',
      '--skipLibCheck',
      'score.mts',
      'persistence.mts',
      'playback.mts',
    ],
    { cwd: root, stdio: 'inherit' },
  )
  await writeFile(
    join(root, 'schemas.mjs'),
    `
    import assert from 'node:assert/strict'
    import { readFile } from 'node:fs/promises'
    import { worldSchema, gameSchema, replaySchema, recordingSchema, changeSchema, snapshotSchema } from 'everlight-engine/core'
    import { clockSchema } from 'everlight-engine/time'
    import { bundleSchema, querySchema } from 'everlight-engine/game-data'
    import {domainSchema,meterSchema,motionSchema} from 'everlight-engine/domains'
    import {intentSchema,editSchema} from 'everlight-engine/intent'
    import {networkSchema,protocolSchema,roomSchema} from 'everlight-engine/network'
    import {behaviorSchema} from 'everlight-engine/ai'
    import {persistenceSchema,saveSchema} from 'everlight-engine/persistence'
    import {indexedDBStore} from 'everlight-engine/persistence/indexeddb'
    if(!globalThis.indexedDB)assert.equal((await indexedDBStore('browser')).error.code,'save.unavailable')
    import {failureReportSchema,eventBatchSchema,deliveryReportSchema} from 'everlight-engine/composition'
    import {pluginSchema,pluginLockSchema} from 'everlight-engine/plugins'
    import {streamingSchema} from 'everlight-engine/streaming'
    import {trialsSchema,trialReportSchema} from 'everlight-engine/trials'
    import {measureSchema} from 'everlight-engine/units'
    import {signalsSchema} from 'everlight-engine/signals'
    import {controllerSchema, compileController, inspectController} from 'everlight-engine/physics'
    import {controllerReviewSchema, controllerSummarySchema, reviewer as movementReviewer} from 'everlight-engine/review'
    const pier = compileController({kind:'controller',version:1,id:'Pier',space:{id:'Dock',unit:'m'},radius:{kind:'quantity',unit:'m',value:.26},response:{kind:'stop'},parts:[]})
    assert.deepEqual(controllerSummarySchema.parse(inspectController(pier)), inspectController(pier))
    const onDeck = (x,z) => ({space:pier.ir.space,x,z})
    const pierRun = movementReviewer().preview({name:'pier.json',format:'json',text:JSON.stringify(pier.ir),move:{from:onDeck(1,2),to:onDeck(4,6)}})
    assert.equal(controllerReviewSchema.parse(pierRun.controller).movement.distance,5)
    import {musicSchema,soundtrackSchema,audioGraphSchema} from 'everlight-engine/audio'
    import {schemaSetSchema,standardSchemas} from 'everlight-engine/schemas'
    import {vfxSchema,vfxSequenceSchema,emissionSchema} from 'everlight-engine/vfx'
    import {inspectorSchema} from 'everlight-engine/inspection'
    import {fieldSchema,surfaceSchema} from 'everlight-engine/field'
    import {trackSchema,clipSchema,blendTreeSchema,playheadSchema,skeletonSchema,rigSchema} from 'everlight-engine/animation'
    import {uiSchema,Screen} from 'everlight-engine/ui'
    import {taskSchema} from 'everlight-engine/tasks'
    const screen=new Screen()
    screen.commit([{kind:'panel',id:'check',children:[{kind:'text',value:'ok',id:'greeting'}]}])
    assert.equal(screen.item('greeting').text,'ok')
    assert.equal(typeof document,'undefined')
    assert.throws(()=>import.meta.resolve('react'))
    assert.throws(()=>import.meta.resolve('react-reconciler'))
    import { scenarioSchema } from 'everlight-engine/scenario'
    import {errorSchema} from 'everlight-engine/result'
    for (const [name, schema] of Object.entries({world: worldSchema, game: gameSchema, replay: replaySchema, recording: recordingSchema, batch:eventBatchSchema, delivery:deliveryReportSchema, clock: clockSchema, bundle: bundleSchema, query: querySchema, scenario: scenarioSchema, error:errorSchema, failures:failureReportSchema, changes:changeSchema, snapshot:snapshotSchema,task:taskSchema,domain:domainSchema,meter:meterSchema,motion:motionSchema,intent:intentSchema,edit:editSchema,network:networkSchema,protocol:protocolSchema,room:roomSchema,behavior:behaviorSchema,persistence:persistenceSchema,save:saveSchema,plugins:pluginSchema,pluginLock:pluginLockSchema,streaming:streamingSchema,trials:trialsSchema,trialReport:trialReportSchema,measure:measureSchema,signals:signalsSchema,field:fieldSchema,surface:surfaceSchema,music:musicSchema,soundtrack:soundtrackSchema,controller:controllerSchema,audioGraph:audioGraphSchema,vfx:vfxSchema,vfxSequence:vfxSequenceSchema,emission:emissionSchema,inspector:inspectorSchema,track:trackSchema,clip:clipSchema,blendTree:blendTreeSchema,playhead:playheadSchema,skeleton:skeletonSchema,rig:rigSchema,ui:uiSchema,schemaSet:schemaSetSchema})) {
      assert.equal(standardSchemas.validator(name),schema)
      assert.deepEqual(standardSchemas.json(name).value,schema.toJSONSchema({io:'input'}))
      const file = import.meta.resolve('everlight-engine/schemas/' + name + '.json')
      assert.deepEqual(JSON.parse(await readFile(new URL(file), 'utf8')), schema.toJSONSchema({io: 'input'}))
    }
  `,
  )
  run('schemas.mjs')
  const uiGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/presentation/game-ui.ko.md'), 'utf8')
  await writeFile(join(root, 'dial.mjs'), uiGuide.split('```js\n')[1].split('```')[0])
  run('dial.mjs')
  await writeFile(
    join(root, 'errors.mjs'),
    `
    import assert from 'node:assert/strict'
    import {writeFileSync} from 'node:fs'
    import {errorSchema,matchError} from 'everlight-engine/result'
    import {game,entity,when,event,rule,component,atomic,sequence,emit,increment,reject,fail,recover,onError,compileGame} from 'everlight-engine/composition'
    const action=recover(atomic(sequence(increment('n',1),emit('first'),reject('cabinet.closed'))),onError('cabinet.closed',fail('key.missing')))
    const ir=game(entity('Door',component('n',0),rule('unlock',when(event('open'),action))))
    const sim=compileGame(ir).create()
    sim.advanceTo(1)
    const result=sim.trySend('open')
    assert.equal(result.ok,false)
    assert.ok(matchError(result.error.cause,{code:'cabinet.closed',kind:'rejection'}))
    assert.equal(sim.inspect().values['Door.n'],0)
    writeFileSync('closed.json',JSON.stringify(ir))
    writeFileSync('open.json',JSON.stringify([{at:1,event:'open'}]))
    console.log(JSON.stringify(errorSchema.parse(result.error)))
  `,
  )
  const expectedFailure = JSON.parse(run('errors.mjs'))
  const failed = spawnSync(
    process.execPath,
    [
      process.env.npm_execpath,
      'exec',
      '--offline',
      '--',
      'everlight-inspect',
      'closed.json',
      '--replay=open.json',
      '--at=2',
      '--trace',
    ],
    { cwd: root, encoding: 'utf8' },
  )
  assert.equal(failed.status, 1, failed.stderr)
  const failure = JSON.parse(failed.stdout)
  assert.deepEqual(failure.error, expectedFailure)
  const original = await readFile(join(root, 'closed.json'), 'utf8')
  assert.deepEqual(
    failure.locations.map(({ file, start, end }) => [
      file, JSON.parse(original.slice(start.offset, end.offset)).code,
    ]),
    [['closed.json', 'key.missing'], ['closed.json', 'cabinet.closed']],
  )
  assert.deepEqual(failure.outputs, [])
  assert.equal(failure.state.time, 1)
  assert.equal(failure.state.values['Door.n'], 0)
  const toolsGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/language/time-and-data.ko.md'), 'utf8')
  for (const [i, block] of toolsGuide.split('```js\n').slice(1).entries()) {
    const script = 'tools-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    const text = run(script)
    if (block.includes('wireResult(')) await writeFile(join(root, 'drop.scenario.yaml'),text)
  }
  const domainGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/language/domains.ko.md'), 'utf8')
  for (const [i, block] of domainGuide.split('```js\n').slice(1).entries()) {
    const script = 'domain-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    run(script)
  }
  const intentGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/language/intent.ko.md'), 'utf8')
  for (const [i, block] of intentGuide.split('```js\n').slice(1).entries()) {
    const script = 'intent-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    run(script)
  }
  const networkGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/gameplay/network.ko.md'), 'utf8')
  for (const [i, block] of networkGuide.split('```js\n').slice(1).entries()) {
    const script = 'network-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    run(script)
  }
  const behaviorGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/gameplay/ai.ko.md'), 'utf8')
  for (const [i, block] of behaviorGuide.split('```js\n').slice(1).entries()) {
    const script = 'behavior-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    run(script)
  }
  for (const [i, block] of persistenceGuide.split('```js\n').slice(1).entries()) {
    const script = 'persistence-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    run(script)
  }
  const gameplayGuide = await readFile(join(root,'node_modules',name,'docs/guides/gameplay/gameplay.ko.md'),'utf8')
  for (const [i, block] of gameplayGuide.split('```js\n').slice(1).entries()) {
    const script = 'gameplay-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    run(script)
  }
  const pluginGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/language/plugins.ko.md'), 'utf8')
  for (const [i, block] of pluginGuide.split('```js\n').slice(1).entries()) {
    const script = 'plugins-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    run(script)
  }
  const streamingGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/gameplay/streaming.ko.md'), 'utf8')
  for (const [i, block] of streamingGuide.split('```js\n').slice(1).entries()) {
    const script = 'streaming-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    run(script)
  }
  const trialsGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/tools/trials.ko.md'), 'utf8')
  for (const [i, block] of trialsGuide.split('```js\n').slice(1).entries()) {
    const script = 'trials-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    run(script)
  }
  const measureGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/language/units.ko.md'), 'utf8')
  for (const [i, block] of measureGuide.split('```js\n').slice(1).entries()) {
    const script = 'measure-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    run(script)
  }
  const signalsGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/language/signals.ko.md'), 'utf8')
  for (const [i, block] of signalsGuide.split('```js\n').slice(1).entries()) {
    const script = 'signals-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    const text = run(script)
    if (i === 0) await writeFile(join(root,'gravity.signals.yaml'),text)
    if (i === 3) await writeFile(join(root,'stride.signals.json'),text)
  }
  const animationGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/presentation/animation.ko.md'), 'utf8')
  for (const [i, block] of animationGuide.split('```js\n').slice(1).entries()) {
    const script = 'animation-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    const text=run(script)
    if (i===0)await writeFile(join(root,'lift.track.json'),text)
    if (i===2)await writeFile(join(root,'ride.signals.json'),text)
    if (i===3)await writeFile(join(root,'stride.clip.json'),text)
    if (i===4)await writeFile(join(root,'gait.blendTree.json'),text)
    if (i===5)await writeFile(join(root,'lift.playhead.json'),text)
    if (i===6)await writeFile(join(root,'arrival.playhead.json'),text)
    if (i===7)await writeFile(join(root,'walker.skeleton.json'),text)
    if (i===8)await writeFile(join(root,'walker.rig.json'),text)
    if (i===9)await writeFile(join(root,'grab.rig.json'),text)
    if (i===10)await writeFile(join(root,'step.rig.json'),text)
  }
  const schemaGuide = await readFile(join(root,'node_modules',name,'docs/guides/language/schemas.ko.md'),'utf8')
  for (const [i,block] of schemaGuide.split('```js\n').slice(1).entries()){
    const script='schemas-'+i+'.mjs'
    await writeFile(join(root,script),block.split('```')[0])
    const text=run(script)
    if(i===0) await writeFile(join(root,'deck.schemaSet.json'),text)
  }
  const travelGuide = await readFile(join(root,'node_modules',name,'docs/guides/gameplay/physics.ko.md'),'utf8')
  await writeFile(join(root,'deck.mjs'),travelGuide.split('```js\n')[1].split('```')[0])
  await writeFile(join(root,'deck.controller.json'),run('deck.mjs'))
  const crossing=travelGuide.split('```yaml\n')[1].split('```')[0]
  await writeFile(join(root,'cross.yaml'),crossing)
  await writeFile(join(root,'wrong.cross.yaml'),crossing.replace('x: 1','x: 3'))
  await writeFile(join(root,'other.cross.yaml'),crossing.replace('Deck','Trail'))
  const audioGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/presentation/audio.ko.md'), 'utf8')
  for (const [i, block] of audioGuide.split('```js\n').slice(1).entries()) {
    const script = 'music-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    const text = run(script)
    if (!text.trim()) continue
    const target = {
      music: 'port.music.json', soundtrack: 'watch.soundtrack.json',
      inspector: 'listening.inspector.json', audioGraph: 'valley.audioGraph.json',
    }[JSON.parse(text).kind]
    assert.ok(target, 'Unexpected audio example output in ' + script)
    await writeFile(join(root, target), text)
  }
  const vfxGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/presentation/vfx.ko.md'), 'utf8')
  for (const [i, block] of vfxGuide.split('```js\n').slice(1).entries()) {
    const script = 'vfx-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    const text = run(script)
    const target = ['metal.vfx.json', 'hit.emission.json', null, 'parts.inspector.json', 'ricochet.vfxSequence.json'][i]
    if (target) await writeFile(join(root, target), text)
  }
  const toolGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/tools/inspection.ko.md'), 'utf8')
  for (const [i, block] of toolGuide.split('```js\n').slice(1).entries()) {
    const script = 'inspector-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    await writeFile(join(root, ['landing','clock'][i]+'.inspector.json'),run(script))
  }
  const fieldGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/world/field.ko.md'), 'utf8')
  for (const [i, block] of fieldGuide.split('```js\n').slice(1).entries()) {
    const script = 'field-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    const text=run(script)
    if (i===5)await writeFile(join(root,'ramp.surface.json'),text)
  }
  const algebraGuide = await readFile(join(root, 'node_modules', name, 'docs/guides/language/algebra.ko.md'), 'utf8')
  const languageGuide = await readFile(join(root,'node_modules',name,'docs/guides/tools/language-server.ko.md'),'utf8')
  for (const [i, block] of languageGuide.split('```js\n').slice(1).entries()) {
    const script = 'language-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    run(script)
  }
  for (const [i, block] of algebraGuide.split('```js\n').slice(1).entries()) {
    const script = 'algebra-' + i + '.mjs'
    await writeFile(join(root, script), block.split('```')[0])
    run(script)
  }
  const dataSource = join(root, 'node_modules', name, 'works/data')
  const bundle = join(root, 'catalog.json')
  const dataArgs = [
    'bundle',
    '--config',
    join(dataSource, 'game-data.yaml'),
    '--output',
    bundle,
    '--format',
    'json',
  ]
  const runData = (...args) => JSON.parse(npm('exec', '--offline', '--', 'everlight-data', ...args))
  const inspect = (...args) => JSON.parse(npm('exec', '--offline', '--', 'everlight-inspect', ...args))
  const wrongStock=JSON.stringify({
    version:1,systems:[],entities:[{kind:'entity',id:'Shop',rules:[],
      components:['cash','stock'].map(name=>({kind:'derive',id:name,value:{kind:'ref',component:name+'Missing'}}))}]
  })
  await writeFile(join(root,'stock.game.json'),wrongStock)
  const stockCheck=spawnSync(process.execPath,['node_modules/everlight-engine/scripts/inspect-game.mjs','stock.game.json'],{cwd:root,encoding:'utf8'})
  assert.equal(stockCheck.status,1,stockCheck.stderr)
  const stockErrors=JSON.parse(stockCheck.stdout)
  assert.equal(stockErrors.error.context.references.total,2)
  assert.deepEqual(stockErrors.locations.map(l=>wrongStock.slice(l.start.offset,l.end.offset)),['"cashMissing"','"stockMissing"'])
  assert.deepEqual(stockErrors.locations.map(l=>l.reference.access),['read','read'])
  await checkGameplay({root,name,inspect,run,guide:gameplayGuide})
  const liftPreview=inspect('lift.track.json','--at=250ms')
  assert.equal(liftPreview.kind,'track')
  assert.deepEqual(liftPreview.value,{kind:'quantity',unit:'m',value:0.625})
  assert.equal(liftPreview.track.keys,2)
  assert.equal(inspect('lift.track.json','--ir').mode,'pingPong')
  const ride=inspect('ride.signals.json','--at=1250ms')
  assert.equal(ride.state.values['Stone.floor'],3.375)
  assert.equal(ride.state.values['Stone.height'],3.75)
  assert.equal(ride.links[0].output.unit,'m')
  const stride=inspect('stride.clip.json','--at=250ms')
  assert.equal(stride.kind,'clip')
  assert.deepEqual(stride.pose.clearance,{kind:'quantity',unit:'m',value:0.16})
  assert.deepEqual(stride.pose.pitch,{kind:'quantity',unit:'deg',value:5})
  assert.equal(inspect('stride.clip.json','--ir').channels[0].track.mode,'pingPong')
  const restPose=inspect('walker.skeleton.json')
  assert.deepEqual(restPose.skeleton.order,['Ankle','Toe'])
  assert.deepEqual(restPose.rest.joints.Toe.position,[0,0,.2])
  assert.deepEqual(inspect('walker.skeleton.json','--ir'),JSON.parse(await readFile(join(root,'walker.skeleton.json'),'utf8')))
  await writeFile(join(root,'stride.pose.json'),JSON.stringify(stride.pose))
  const shipped=inspect('--schemas')
  const shippedFiles=(await readdir(join(root,'node_modules',name,'docs/schemas'))).filter(n=>n.endsWith('.schema.json')).sort()
  assert.deepEqual(shipped.entries.map(entry=>entry.id+'.schema.json').sort(),shippedFiles)
  assert.deepEqual(inspect('--schemas','--ir').parts.map(p=>p.id),shipped.entries.map(p=>p.id))
  assert.deepEqual(inspect('--schema=schemaSet'),JSON.parse(await readFile('docs/schemas/schemaSet.schema.json','utf8')))
  const desk=inspect('deck.schemaSet.json').schemas
  assert.equal(desk.entries.at(-1).id,'arrangement')
  assert.deepEqual(inspect('deck.schemaSet.json','--schema=arrangement'),inspect('--schema=music'))
  const unbound=inspect('deck.schemaSet.json','--ir')
  unbound.parts.at(-1).key='missing'
  await writeFile(join(root,'broken.schemaSet.json'),JSON.stringify(unbound,null,2))
  const passage=inspect('deck.controller.json').controller
  assert.deepEqual(passage.obstacles.map(item=>item.id),['rail','screen'])
  assert.equal(inspect('deck.controller.json','--ir').parts[0].parts.length,4)
  const pathAcross=inspect('deck.controller.json','--input=cross.yaml').movement
  assert.equal(pathAcross.state,'slid')
  assert.deepEqual(pathAcross.legs[0].hit.contacts[0].source,['parts',0,'parts',3,'obstacle'])
  assert.equal(pathAcross.position.x,2.75)
  assert.equal(pathAcross.position.z,4)
  const valley=inspect('valley.audioGraph.json').graph
  assert.deepEqual(valley.assets,['wind','water'])
  assert.deepEqual(valley.buses.map(n=>n.id),['air','river'])
  assert.deepEqual(valley.output.inputs,[0,1])
  const fieldControls='wind: 0.4\nhigh: 4000\nwater: 0.7\ncutoff: 2150\nside: -0.33\n'
  await writeFile(join(root,'levels.yaml'),fieldControls)
  await writeFile(join(root,'wrong.levels.yaml'),fieldControls.replace('-0.33','2'))
  assert.deepEqual(inspect('valley.audioGraph.json','--input=levels.yaml').values,[4000,.4,2150,-.33,.7])
  assert.equal(inspect('valley.audioGraph.json','--ir').kind,'audioGraph')
  const shore = inspect('port.music.json').music
  assert.deepEqual(shore.stems.map(s=>s.id),['ambient','battle','siren'])
  assert.equal(shore.routes[1].duration,3)
  assert.deepEqual(shore.steps.at(-1).previous,['parts',0,'parts',3])
  const heard = inspect('watch.soundtrack.json','--at=1s500ms')
  assert.equal(heard.frame.output,2)
  assert.equal(heard.frame.target,'ambient')
  assert.ok(Math.abs(heard.frame.gains[2]-Math.SQRT1_2)<1e-12)
  const meterView = inspect('watch.soundtrack.json','--inspector=listening.inspector.json')
  assert.deepEqual(meterView.inspection.values.map(v=>v.value),['3회','6.5초'])
  const badTheme = inspect('port.music.json','--ir')
  badTheme.parts[3].route.fade.target='missing'
  await writeFile(join(root,'broken.music.json'),JSON.stringify(badTheme,null,2))
  const lateTheme = inspect('watch.soundtrack.json','--ir')
  lateTheme.outputs[2].time=86400
  await writeFile(join(root,'late.soundtrack.json'),JSON.stringify(lateTheme,null,2))
  assert.equal(inspect('late.soundtrack.json','--at=24h2s500ms').frame.progress,.5)
  lateTheme.outputs[2].time=.25
  await writeFile(join(root,'reverse.soundtrack.json'),JSON.stringify(lateTheme,null,2))
  const metal = inspect('metal.vfx.json', '--emission=hit.emission.json', '--at=100ms')
  assert.equal(metal.vfx.capacity, 8)
  const profile=inspect('metal.vfx.json','--profile','--at=100ms').profile
  assert.deepEqual(profile,{time:.1,layers:metal.frame.layers.map(({id,radius,age,opacity,points})=>({id,radius,age,opacity,count:points.length}))})
  assert.equal(inspect('metal.vfx.json','--profile').profile.time,0)
  assert.deepEqual(metal.vfx.order, ['sparks', 'shockwave', 'decal'])
  assert.deepEqual(metal.frame.layers.map(l => [l.id, l.points.length]), [['sparks',6], ['shockwave',1], ['decal',1]])
  assert.deepEqual(metal.frame.space, {id:'Deck',unit:'m'})
  assert.equal(metal.frame.time, 0.1)
  assert.deepEqual(metal.vfx.steps.at(-1).previous, ['parts',0,'parts',0,'parts',0])
  assert.equal(inspect('metal.vfx.json','--ir').parts[0].id,'Impact')
  assert.equal(inspect('metal.vfx.json','--inspector=parts.inspector.json').inspection.values[0].value,'Metal · 8개')
  const chain = inspect('ricochet.vfxSequence.json', '--at=500ms')
  assert.deepEqual(chain.sequence, {effect:'Brass',bursts:2,duration:.75,peak:24})
  assert.deepEqual(chain.frames.map(r=>[r.index,r.at,r.frame.time]),[[0,.25,.25],[1,.4,.1]])
  const lateBurst = inspect('ricochet.vfxSequence.json','--ir')
  lateBurst.bursts[1].at = 86400
  await writeFile(join(root,'last.vfxSequence.json'),JSON.stringify(lateBurst))
  assert.equal(inspect('last.vfxSequence.json','--at=24h250ms').frames[0].frame.time,.25)
  const badSequence = structuredClone(lateBurst)
  badSequence.bursts[1].at=0
  await writeFile(join(root,'reverse.vfxSequence.json'),JSON.stringify(badSequence,null,2))
  for(const kind of ['controller','vfx','vfxSequence','emission','music','soundtrack'])
    assert.deepEqual(inspect('--schema='+kind),JSON.parse(await readFile('docs/schemas/'+kind+'.schema.json','utf8')))
  await writeFile(join(root,'wall.hit.yaml'),'space: {id: Wall, unit: m}\nposition: [1, 2, 3]\nnormal: [0, 0, 0]\nseed: 1\n')
  const invalidBurst = JSON.parse(await readFile(join(root,'metal.vfx.json'),'utf8'))
  invalidBurst.parts.at(-1).layer.after = ['dust']
  await writeFile(join(root,'broken.vfx.json'),JSON.stringify(invalidBurst,null,2))
  for(const [file, option, code, source] of [
    ['broken.schemaSet.json','--ir','schemas.binding','broken.schemaSet.json'],
    ['deck.schemaSet.json','--schema=emission','schemas.unknown'],
    ['deck.schemaSet.json','--at=0','schemas.option'],
    ['valley.audioGraph.json','--input=wrong.levels.yaml','audio.range','wrong.levels.yaml'],
    ['valley.audioGraph.json','--at=0','audio.option'],
    ['deck.controller.json','--at=0','controller.option'],
    ['deck.controller.json','--input=wrong.cross.yaml','controller.overlap','wrong.cross.yaml'],
    ['deck.controller.json','--input=other.cross.yaml','field.space','other.cross.yaml'],
    ['port.music.json','--at=0','music.option'],
    ['broken.music.json','--ir','music.target','broken.music.json'],
    ['reverse.soundtrack.json','--at=0','music.order','reverse.soundtrack.json'],
    ['metal.vfx.json','--emission=wall.hit.yaml','vfx.normal','wall.hit.yaml'],
    ['reverse.vfxSequence.json','--at=0','vfx.order','reverse.vfxSequence.json'],
    ['ricochet.vfxSequence.json','--emission=hit.emission.json','vfx.option'],
    ['broken.vfx.json','--emission=hit.emission.json','vfx.dependency','broken.vfx.json'],
    ['metal.vfx.json','--at=200ms','vfx.option'],
    ['walker.rig.json','--profile','vfx.option'],
    ['ricochet.vfxSequence.json','--profile','vfx.option'],
    ['walker.rig.json','--emission=hit.emission.json','vfx.option'],
  ]){
    const failed = spawnSync(process.execPath,['node_modules/everlight-engine/scripts/inspect-game.mjs',file,option],{cwd:root,encoding:'utf8'})
    assert.equal(failed.status,1,failed.stderr)
    const answer = JSON.parse(failed.stdout)
    assert.equal(answer.error.code,code)
    if(source){
      const [location] = answer.locations
      assert.equal(location.file,source)
      if (source === 'wrong.levels.yaml') {
        assert.equal(location.match,'generated')
        assert.deepEqual(location.path,['controls','side'])
        assert.deepEqual(location.origin,['side'])
        assert.deepEqual(location.source,location.origin)
        assert.deepEqual(location.start,{offset:51,line:5,column:7})
        assert.equal(location.end.offset,52)
        assert.equal((await readFile(join(root,source),'utf8')).slice(location.start.offset,location.end.offset),'2')
      } else assert.equal(location.match,'exact')
    }
  }
  const walking=inspect('walker.skeleton.json','--pose=stride.pose.json')
  assert.deepEqual(walking.pose.joints.Ankle.position,[0,.24,0])
  assert.deepEqual(inspect('--schema=skeleton'),JSON.parse(await readFile('docs/schemas/skeleton.schema.json','utf8')))
  const jointPreview=inspect('walker.rig.json','--at=250ms','--driver=5')
  assert.deepEqual(jointPreview.driver,{kind:'quantity',unit:'m/s',value:5})
  assert.deepEqual(jointPreview.rig.order,['Ankle','Toe'])
  assert.deepEqual(jointPreview.rig.driver.stops,[0,3,7])
  assert.equal(jointPreview.rig.bindings[0].channels.length,3)
  assert.ok(Math.abs(jointPreview.pose.joints.Ankle.position[1]-.3)<1e-14)
  assert.equal(inspect('walker.rig.json').driver.value,0)
  const stepping=inspect('step.rig.json','--at=500ms','--trace')
  assert.equal(stepping.contacts[0].clearance,.252)
  assert.deepEqual(stepping.contacts[0].position,[0,.25,0])
  assert.deepEqual(stepping.contacts[0].goal,stepping.pose.joints.Ankle.position)
  assert.equal(stepping.constraints.results[0].status,'reached')
  assert.ok(!('contacts' in inspect('step.rig.json','--at=500ms')))
  const held=inspect('grab.rig.json','--at=750ms','--trace')
  assert.ok(!('contacts' in held))
  assert.deepEqual(held.pose.joints.Wrist.position,[2,0,0])
  assert.deepEqual(held.constraints.steps[0].writes,['Shoulder','Elbow','Wrist'])
  assert.equal(held.constraints.results[0].status,'clamped')
  assert.equal(held.constraints.results[0].residual,1)
  assert.deepEqual(inspect('grab.rig.json','--at=750ms').pose,held.pose)
  assert.deepEqual(inspect('walker.rig.json','--driver=4','--trace').constraints,{steps:[],results:[]})
  const strict=inspect('grab.rig.json','--ir')
  strict.constraints[0].outside='reject'
  await writeFile(join(root,'strict.rig.json'),JSON.stringify(strict))

  assert.deepEqual(inspect('walker.rig.json','--ir'),JSON.parse(await readFile(join(root,'walker.rig.json'),'utf8')))
  assert.deepEqual(inspect('--schema=rig'),JSON.parse(await readFile('docs/schemas/rig.schema.json','utf8')))
  const fixedRig={kind:'rig',version:1,skeleton:inspect('walker.skeleton.json','--ir'),motion:inspect('stride.clip.json','--ir')}
  await writeFile(join(root,'fixed.rig.json'),JSON.stringify(fixedRig))
  assert.deepEqual(inspect('fixed.rig.json','--at=250ms').pose,walking.pose)
  const wrongPose='clearance: {kind: quantity, unit: m, value: 0.16}\npitch: {kind: quantity, unit: m, value: 5}\n'
  await writeFile(join(root,'bad.pose.yaml'),wrongPose)
  const rejectedPose=spawnSync(process.execPath,['node_modules/everlight-engine/scripts/inspect-game.mjs','walker.skeleton.json','--pose=bad.pose.yaml'],{cwd:root,encoding:'utf8'})
  assert.equal(rejectedPose.status,1,rejectedPose.stderr)
  const mismatch=JSON.parse(rejectedPose.stdout)
  assert.equal(mismatch.error.code,'unit.mismatch')
  assert.deepEqual(mismatch.error.path,['pose','pitch','unit'])
  const poseLocation=mismatch.locations[0]
  assert.equal(poseLocation.file,'bad.pose.yaml')
  assert.deepEqual(poseLocation.source,['pitch','unit'])
  assert.equal(poseLocation.start.line,2)
  assert.equal(wrongPose.slice(poseLocation.start.offset,poseLocation.end.offset),'m')
  const clockPreview=inspect('lift.playhead.json','--at=1s')
  assert.equal(clockPreview.kind,'playhead')
  assert.equal(clockPreview.state.values['Lift.elapsed'],0.5)
  assert.equal(clockPreview.state.values['Lift.playing'],1)
  const arrival=inspect('arrival.playhead.json','--at=1500ms')
  assert.deepEqual(arrival.outputs.map(o=>[o.name,o.value]),[['bell',1000000],['open',1250000]])
  const atBell=inspect('arrival.playhead.json','--at=1s','--snapshot')
  assert.deepEqual(atBell.timers.map(t=>t.due),[1250000])
  const atOpen=inspect('arrival.playhead.json','--at=1250ms','--ir')
  assert.equal(atOpen.entities[0].rules[0].trigger.kind,'deadline')
  assert.equal(inspect('lift.playhead.json','--ir').entities[0].id,'Lift')
  await writeFile(join(root,'scrub.json'),JSON.stringify([{event:'scrub',at:1,value:3}]))
  const scrubbed=inspect('lift.playhead.json','--at=1250ms','--replay=scrub.json')
  assert.equal(scrubbed.state.values['Lift.position'],3250000)
  assert.deepEqual(inspect('--schema=playhead'),JSON.parse(await readFile('docs/schemas/playhead.schema.json','utf8')))
  const {id:clockId,controls}=JSON.parse(await readFile(join(root,'lift.playhead.json'),'utf8'))
  const seekIndex=controls.findIndex(x=>x.kind==='seek')
  controls[seekIndex].trigger.fields=[{kind:'field',id:'targetTime',input:{kind:'number',min:0,max:8}}]
  controls[seekIndex].seconds={kind:'payload',field:'wrongName'}
  await writeFile(join(root,'missing.compose.json'),JSON.stringify({
    version:1,compose:[{use:'playhead',options:{id:clockId,controls}}],
  }))
  const seekError=spawnSync(process.execPath,['node_modules/everlight-engine/scripts/inspect-game.mjs','missing.compose.json','--ir'],{cwd:root,encoding:'utf8'})
  assert.equal(seekError.status,1,seekError.stderr)
  const badSeek=JSON.parse(seekError.stdout)
  assert.equal(badSeek.error.code,'input.unknownField')
  assert.deepEqual(badSeek.locations[0].source,['compose',0,'options','controls',seekIndex,'seconds','field'])
  const treePreview=inspect('gait.blendTree.json','--at=500ms','--driver=5')
  assert.deepEqual(treePreview.blendTree.stops,[0,3,7])
  assert.deepEqual(treePreview.driver,{kind:'quantity',unit:'m/s',value:5})
  assert.deepEqual(treePreview.pose.heel,{kind:'quantity',unit:'m',value:0.25})
  assert.deepEqual(treePreview.pose.angle,{kind:'quantity',unit:'deg',value:40})
  assert.equal(inspect('gait.blendTree.json','--ir').stops[1].clip.kind,'clip')
  assert.deepEqual(inspect('--schema=blendTree'),JSON.parse(await readFile('docs/schemas/blendTree.schema.json','utf8')))
  for(const [file,flag,code] of [
    ['strict.rig.json','--at=750ms','animation.unreachable'],
    ['gait.blendTree.json','--trace','animation.option'],
    ['walker.rig.json','--driver=0x10','animation.driver'],
    ['fixed.rig.json','--driver=5','animation.option'],
    ['gait.blendTree.json','--driver=0x10','animation.driver'],
    ['gait.blendTree.json','--driver=1e500','animation.driver'],
    ['stride.clip.json','--driver=1','animation.option'],
    ['stride.clip.json','--pose=stride.pose.json','animation.option'],
    ['--schema=clip','--driver=0','animation.option'],
  ]) {
    const result=spawnSync(process.execPath,['node_modules/everlight-engine/scripts/inspect-game.mjs',file,flag],{cwd:root,encoding:'utf8'})
    assert.equal(result.status,1,result.stderr)
    assert.equal(JSON.parse(result.stdout).error.code,code)
  }
  await writeFile(join(root, 'harbor.mjs'), `
    import { game, entity, component, ref } from 'everlight-engine/composition'
    import { trial, trials } from 'everlight-engine/trials'
    import { writeFileSync } from 'node:fs'
    const source = trials(game(entity('Harbor', component('stock', 4))),
      ref('Harbor', 'stock'), trial('rest', { through: 2, step: 1 }))
    writeFileSync('harbor.trials.json', JSON.stringify(source))
  `)
  run('harbor.mjs')
  await writeFile(join(root, 'cruise.yaml'),
    'kind: per\nleft: {kind: quantity, unit: m, value: 100}\nright: {kind: quantity, unit: s, value: 5}\n')
  assert.deepEqual(inspect('cruise.yaml'), {ok:true,kind:'measure',value:{kind:'quantity',unit:'m/s',value:20}})
  assert.equal(inspect('cruise.yaml','--ir').left.unit,'m')
  await writeFile(join(root, 'freezing.yaml'),
    'kind: convert\nsource: {kind: quantity, unit: degC, value: 0}\nto: K\n')
  assert.deepEqual(inspect('freezing.yaml'), {ok:true,kind:'measure',value:{kind:'quantity',unit:'K',value:273.15}})
  const ridge = {id:'Ridge',unit:'m'}
  const lattice = {space:ridge,x:{min:-10,max:10,count:3},z:{min:0,max:4,count:2}}
  const breeze = {kind:'scalarField',version:1,lattice,unit:'degC',filter:'linear',edge:'reject',values:[-10,-5,0,-2,3,8]}
  await writeFile(join(root,'wind.field.json'),JSON.stringify(breeze))
  assert.deepEqual(inspect('wind.field.json').field,{lattice,filter:'linear',edge:'reject',bounds:{unit:'degC',min:-10,max:8}})
  assert.deepEqual(inspect('wind.field.json','--ir'),breeze)
  await writeFile(join(root,'ridge.point.json'),JSON.stringify({space:ridge,x:5,z:2}))
  assert.deepEqual(inspect('wind.field.json','--point=ridge.point.json').value,{kind:'quantity',unit:'degC',value:1.5})
  assert.deepEqual(inspect('--schema=surface'),JSON.parse(await readFile('docs/schemas/surface.schema.json','utf8')))
  const dock='space: {id: Dock, unit: m}\nx: 2\nz: 1\n'
  await writeFile(join(root,'dock.point.yaml'),dock)
  const contact=inspect('ramp.surface.json','--point=dock.point.yaml')
  assert.equal(contact.kind,'surface')
  assert.deepEqual(contact.surface.radius,{kind:'quantity',unit:'m',value:.1})
  assert.deepEqual(contact.value.position,[2,.5,1])
  assert.ok(Math.abs(contact.value.normal[0]/contact.value.normal[1]+.25)<1e-12)
  assert.equal(inspect('ramp.surface.json','--ir').radius.kind,'convert')
  assert.deepEqual(inspect('--schema=inspector'),JSON.parse(await readFile('docs/schemas/inspector.schema.json','utf8')))
  const tool=inspect('landing.inspector.json').inspection
  assert.equal(tool.rows.length,7)
  assert.equal(tool.steps.length,10)
  const deck=inspect('ramp.surface.json','--inspector=landing.inspector.json').inspection
  assert.deepEqual(deck.steps,tool.steps)
  assert.deepEqual(deck.values.at(-1),{id:'radius',label:'접촉 반경',value:'0.1 미터'})
  assert.deepEqual(inspect('landing.inspector.json','--ir').parts[0].id,'Surface')
  await writeFile(join(root,'record.yaml'),'frames: [{tick: 0}]\n')
  assert.equal(inspect('clock.inspector.json','--input=record.yaml').inspection.values[0].value,'0 틱')
  await writeFile(join(root,'bad.inspector.yaml'),'kind: inspector\nversion: 1\nid: Radar\nparts: [{kind: readout, id: t, label: 온도, content: [{kind: valueAt, path: [bounds, average]}]}]\n')
  for(const [file,option,toolFile] of [['wind.field.json','--inspector=bad.inspector.yaml','bad.inspector.yaml'],['clock.inspector.json','--input=wind.field.json','clock.inspector.json']]){
    const failure=spawnSync(process.execPath,['node_modules/everlight-engine/scripts/inspect-game.mjs',file,option],{cwd:root,encoding:'utf8'})
    assert.equal(failure.status,1,failure.stderr)
    const record=JSON.parse(failure.stdout)
    assert.equal(record.error.code,'inspector.missing')
    assert.equal(record.locations[0].file,toolFile)
    assert.equal(record.locations[0].match,'exact')
  }
  await writeFile(join(root,'far.point.yaml'),dock.replace('x: 2','x: 5'))
  const outside=spawnSync(process.execPath,['node_modules/everlight-engine/scripts/inspect-game.mjs','ramp.surface.json','--point=far.point.yaml'],{cwd:root,encoding:'utf8'})
  assert.equal(outside.status,1,outside.stderr)
  const outsideHit=JSON.parse(outside.stdout)
  assert.equal(outsideHit.error.code,'field.outside')
  assert.equal(outsideHit.locations[0].file,'far.point.yaml')
  assert.equal(outsideHit.locations[0].start.line,2)
  await writeFile(join(root,'ridge.measure.json'),JSON.stringify({kind:'sample',field:breeze,at:{space:ridge,x:5,z:2}}))
  assert.deepEqual(inspect('ridge.measure.json').value,{kind:'quantity',unit:'degC',value:1.5})
  assert.deepEqual(inspect('--schema=measure'), JSON.parse(await readFile('docs/schemas/measure.schema.json','utf8')))
  await writeFile(join(root,'stopped.yaml'), (await readFile(join(root,'cruise.yaml'),'utf8')).replace('value: 5','value: 0'))
  const stopped = spawnSync(process.execPath,['node_modules/everlight-engine/scripts/inspect-game.mjs','stopped.yaml','--ir'],{cwd:root,encoding:'utf8'})
  assert.equal(stopped.status,1,stopped.stderr)
  const zeroTime = JSON.parse(stopped.stdout)
  assert.equal(zeroTime.error.code,'math.divideByZero')
  assert.deepEqual(zeroTime.error.path,['right'])
  assert.equal(zeroTime.locations[0].start.line,3)
  const gravityPreview=inspect('gravity.signals.yaml','--at=1s')
  assert.equal(gravityPreview.kind,'signals')
  assert.equal(gravityPreview.state.values['Body.gravity'],11)
  assert.equal(gravityPreview.links[0].output.unit,'m/s2')
  assert.ok(inspect('gravity.signals.yaml','--verify','--at=1s').ok)
  const gait=inspect('stride.signals.json','--at=500ms')
  assert.equal(gait.state.values['Foot.height'],0.2)
  assert.deepEqual(gait.links[0].sources,['Actor.elapsed','Actor.elapsed','Actor.speed'])
  assert.ok(inspect('gravity.signals.yaml','--failures','--rule=Link#physics').rules[0].unhandled.some(item=>item.code==='signal.outOfRange'))
  await writeFile(join(root,'gravity.game.json'), JSON.stringify(inspect('gravity.signals.yaml','--ir')))
  assert.deepEqual(inspect('gravity.game.json','--at=1s').state,gravityPreview.state)
  const rawLink=parseYaml(await readFile(join(root,'gravity.signals.yaml'),'utf8'))
  rawLink.game.entities[0].components[0].initial=2
  await writeFile(join(root,'unbounded.signals.json'), JSON.stringify(rawLink))
  const rejectedLink=spawnSync(process.execPath,['node_modules/everlight-engine/scripts/inspect-game.mjs','unbounded.signals.json','--at=1s','--trace'],{cwd:root,encoding:'utf8'})
  assert.equal(rejectedLink.status,1,rejectedLink.stderr)
  const badLevel = JSON.parse(rejectedLink.stdout)
  assert.equal(badLevel.error.code,'signal.outOfRange')
  assert.deepEqual(badLevel.locations[0].source,['bindings',0,'signal','source'])
  assert.deepEqual(badLevel.diagnosticLocations[0][0].source,badLevel.locations[0].source)
  const physicsClock={kind:'cadence',id:'physics',trigger:{kind:'frequency',count:60,window:1}}
  const instrument={kind:'meter',version:1,id:'Air',clock:physicsClock,analysis:{kind:'rms'}}
  await writeFile(join(root,'air.meter.json'),JSON.stringify(instrument))
  await writeFile(join(root,'level.json'),JSON.stringify([{at:.5,event:'amplitudeSample',entity:'Air',value:{level:.75}}]))
  assert.equal(inspect('air.meter.json','--replay=level.json','--at=1s').state.values['Air.amplitude'],.75)
  const amount=(unit,value)=>({kind:'quantity',unit,value})
  const fall={kind:'verticalBody',version:1,id:'Cargo',clock:physicsClock,height:amount('m',100),velocity:amount('m/s',0),
    gravity:{kind:'per',left:amount('N',12),right:amount('kg',3)},accepts:{unit:'m/s2',min:0,max:20}}
  await writeFile(join(root,'fall.motion.json'),JSON.stringify(fall))
  const drop=inspect('fall.motion.json','--at=2s')
  assert.equal(drop.kind,'verticalBody')
  assert.ok(Math.abs(drop.state.values['Cargo.height']-92)<1e-9)
  assert.deepEqual(inspect('fall.motion.json','--ir').entities.map(item=>item.id),['Cargo'])
  const connected = inspect('drop.scenario.yaml','--at=1s','--trace')
  assert.equal(connected.kind,'scenario')
  assert.equal(connected.links[0].target,'Rock.gravity')
  assert.equal(connected.state.values['Rock.gravity'],11)
  assert.ok(Math.abs(connected.state.values['Rock.height']-97.875)<1e-9)
  const dropProgram = inspect('drop.scenario.yaml','--ir')
  assert.ok(!('wiring' in dropProgram) && !('compose' in dropProgram))
  assert.equal(dropProgram.game.entities[1].components[0].port.direction,'output')
  assert.equal(dropProgram.game.entities[2].components[2].port.range.unit,'m/s2')
  assert.deepEqual(dropProgram.game.entities[0].rules[0].ports.map(p=>p.direction),['output','input'])
  await writeFile(join(root,'drop.json'),JSON.stringify(dropProgram))
  assert.deepEqual(inspect('drop.json','--at=1s').state,connected.state)
  assert.equal(inspect('drop.json','--verify').ok,true)
  const harborReport = inspect('harbor.trials.json')
  assert.equal(harborReport.ok, true)
  assert.deepEqual(harborReport.runs[0].result.value.values['Harbor.stock'], [4, 4, 4])
  assert.deepEqual(inspect('harbor.trials.json', '--workers=2'), harborReport)
  assert.deepEqual(
    inspect('harbor.trials.json', '--at=750ms', '--workers=2').runs[0].result.value.ticks,
    [0, 750000],
  )
  await writeFile(join(root, 'route.streaming.json'),JSON.stringify({
    kind:'streaming',version:1,id:'Route',grid:{kind:'grid',size:64,radius:1},
    chunks:[{kind:'chunk',id:'north',x:0,z:1,source:{kind:'asset',id:'boats'}}],
  }))
  const routePreview=inspect('route.streaming.json', '--at=1s')
  assert.deepEqual(routePreview.streaming.deferred,[{chunk:'north',asset:'boats'}])
  assert.equal(routePreview.time,0)
  assert.equal(inspect('route.streaming.json','--ir').id,'Route')
  assert.equal(inspect('harbor.trials.json', '--ir').runs[0].id, 'rest')
  const project = join(root, 'node_modules', name, 'works')
  await writeFile(join(root,'save.mjs'),`
    import {game,entity,component,compileGame,when,event,after,seconds,emit} from 'everlight-engine/composition'
    import {persistence,compilePersistence,memoryStore} from 'everlight-engine/persistence'
    import {writeFileSync}from 'node:fs'
    const saves=compilePersistence(persistence('ridge',1),memoryStore())
    const run=compileGame(game(entity('Pack',component('n',1),when(event('buy'),after(seconds(2),emit('receipt')))))).create()
    run.send('buy')
    run.advanceTo(1)
    await saves.save('camp',run)
    writeFileSync('camp.json',JSON.stringify((await saves.load('camp')).value))
    run.dispose()
  `)
  run('save.mjs')
  const resumedSave = inspect('camp.json','--at=3s','--trace')
  assert.equal(resumedSave.slot,'camp')
  assert.equal(resumedSave.revision,1)
  assert.equal(resumedSave.state.time,3)
  assert.deepEqual(resumedSave.outputs.map(o=>o.name),['receipt'])
  assert.equal(inspect('--help').output, 'JSON')
  assert.ok(inspect('--operations').some((op) => op.id === 'math.magnitude' && op.pure))
  const grove='--plugins='+join(project,'grove.plugins.yaml')
  const orchard='--plugins='+join(project,'orchard.plugins.yaml')
  const season=join(project,'orchard.scenario.yaml')
  assert.deepEqual(inspect('--packages','--search=grove.empty').map(x=>x.id),['gameplay.harvest'])
  assert.deepEqual(inspect(orchard,'--lock').packages.map(x=>x.id),['simulation.forest','gameplay.harvest','genre.orchard'])
  assert.equal(inspect(grove,'--search=harvest').length,0)
  assert.deepEqual(inspect(grove,'--search=grove').map(x=>x.use),['grove'])
  assert.deepEqual(inspect(join(project,'grove.compose.yaml'),grove,'--at=3s').state.values,
    {'Pear.trees':6,'Pear.seedlings':4,'Pear.fruit':8})
  const paths=inspect(season,orchard,'--failures','--rule=Harvest/Pear#0')
  assert.equal(paths.kind,'game.failures')
  assert.equal(paths.rules.length,1)
  assert.ok(paths.rules[0].unhandled.some(x=>x.code==='grove.empty' && x.kind==='rejection'))
  const picked=inspect(season,orchard,'--at=3s')
  assert.equal(picked.state.values['Pear.fruit'],6)
  assert.deepEqual(picked.outputs.map(x=>x.time),[1.5,2.5])
  const detached=inspect(season,orchard,'--ir')
  await writeFile(join(root,'fruit.json'),JSON.stringify(detached))
  assert.deepEqual(inspect('fruit.json','--at=3s'),picked)
  assert.equal(inspect('fruit.json','--verify','--at=3s').ok,true)
  const doc = join(project, 'expedition.compose.yaml')
  const clock = join(project, 'expedition.clock.yaml')
  const replay = join(project, 'expedition.replay.json')
  const wire = {
    version:1,kind:'network',
    game:{version:1,entities:[{id:'Lift',kind:'entity',components:[
      {kind:'component',id:'x',initial:2},{kind:'component',id:'privateValue',initial:17}
    ],rules:[]}],systems:[]},
    fields:[{kind:'replicate',signal:{kind:'ref',entity:'Lift',component:'x'},authority:{kind:'server'},policies:[]}]
  }
  await writeFile(join(root,'lift.json'),JSON.stringify(wire))
  assert.deepEqual(inspect('lift.json','--failures').rules,[])
  const packet=inspect('lift.json','--peer=Ada','--at=1s')
  assert.equal(packet.value.tick,1000000)
  assert.deepEqual(packet.value.fields.map(f=>f.field),['Lift.x'])
  assert.doesNotMatch(JSON.stringify(packet),/privateValue/)
  await writeFile(join(root,'lift-game.json'),JSON.stringify(wire.game))
  const {game:baseGame,...policy}=wire
  const lobby={kind:'everlight.room',version:1,slot:'relay',revision:1,policy,
    snapshot:inspect('lift-game.json','--snapshot'),history:[],outbox:[]}
  await writeFile(join(root,'lobby.json'),JSON.stringify(lobby))
  const summary=inspect('lobby.json')
  assert.deepEqual(summary.room,{slot:'relay',revision:1,peers:0,receipts:0,pending:0})
  assert.equal(summary.entities,baseGame.entities.length)
  assert.doesNotMatch(JSON.stringify(summary),/Lift|privateValue/)
  const projection=inspect('lobby.json','--peer=Ada')
  assert.deepEqual(projection.value.fields.map(f=>f.field),['Lift.x'])
  assert.doesNotMatch(JSON.stringify(projection),/privateValue|outbox|history/)
  const platform={
    version:1,kind:'domain',bindings:[],bodies:[],routes:[],
    game:{version:1,entities:[{...wire.game.entities[0],rules:[
      {kind:'when',trigger:{kind:'event',name:'depart'},effects:[{kind:'reject',code:'door.open'}]},
      {kind:'when',trigger:{kind:'event',name:'secure'},effects:[{kind:'emit',name:'closed',value:1}]}
    ]}],systems:[]},
    commands:['depart','secure'].map(id=>({kind:'command',entity:'Lift',event:id,id,value:1})),
  }
  await writeFile(join(root,'platform.json'),JSON.stringify(platform))
  await writeFile(join(root,'driver.yaml'),`kind: behavior
version: 1
entity: Lift
root:
  kind: onRejection
  code: door.open
  action: {kind: perform, command: depart}
  fallback: {kind: perform, command: secure}
`)
  const liftPaths=inspect('platform.json','--failures','--rule=Lift#0')
  assert.deepEqual(liftPaths.rules[0].unhandled,[{code:'door.open',kind:'rejection',path:['entities',0,'rules',0,'effects',0]}])
  const staticGame={...platform.game,entities:[{...platform.game.entities[0],rules:[
    {kind:'when',trigger:{kind:'at',time:0},effects:[{kind:'fail',code:'paused'}]}
  ]}]}
  await writeFile(join(root,'paused.json'),JSON.stringify(staticGame))
  assert.equal(inspect('paused.json','--failures').rules[0].unhandled[0].code,'paused')
  assert.equal(inspect(join(project,'..','worlds','01-boreal.json'),'--failures').kind,'game.failures')
  const pilot=inspect('platform.json','--behavior=driver.yaml','--at=500ms','--trace')
  assert.equal(pilot.value.receipt.command,'secure')
  assert.deepEqual(pilot.value.attempts.map(a=>a.command),['depart','secure'])
  assert.deepEqual(pilot.outputs.map(o=>[o.name,o.time]),[['closed',.5]])
  assert.equal(pilot.diagnostics[0].context.committed,false)
  const goal = join(project,'scout.intent.yaml')
  assert.equal(inspect('--search=cooling')[0].use,'crosswind')
  const planned = inspect(goal,'--solve')
  assert.ok(planned.ok)
  assert.equal(planned.value.source.compose[1].options.cooling,5)
  assert.equal(planned.value.report.outputs[0].time,8)
  assert.equal(planned.value.verification.outputs,1)
  await writeFile(join(root,'planned.json'),JSON.stringify(planned.value.source))
  await writeFile(join(root,'undo.json'),JSON.stringify(planned.value.undo))
  assert.equal(inspect('planned.json','--edit=undo.json').compose[1].options.cooling,3)
  assert.deepEqual(inspect(goal,'--solve','--ir'),planned.value.ir)
  const runScore = inspect(doc, '--clock=' + clock, '--replay=' + replay, '--at=5.5', '--trace')
  assert.equal(runScore.state.values['Scout.speed'], 3.2)
  assert.deepEqual(
    runScore.outputs.map((output) => output.name),
    ['cold'],
  )
  assert.deepEqual(inspect(doc, '--ir'), inspect(join(project, 'expedition.yaml'), '--ir'))
  assert.equal(inspect('meridian').kind, 'game')
  assert.equal(inspect('polar-relay').kind, 'game')
  const contacts = inspect(
    join(project, 'deformation.compose.yaml'),
    '--replay=' + join(project, 'deformation.replay.json'),
  )
  assert.deepEqual(
    contacts.outputs.map(({ entity, value }) => [entity, value]),
    [
      ['boot', 450],
      ['tire', 790],
      ['ellipse', 790],
    ],
  )
  assert.equal(contacts.state.values['tire.contactTime'], 0.5)
  assert.equal(inspect(join(project, '../worlds/08-romsdalen.json'), '--at=8.25').frame.t, 8.25)
  assert.equal(runData(...dataArgs).Change, 'written')
  assert.equal(runData(...dataArgs, '--check').Change, 'unchanged')
  assert.equal(await readFile(bundle, 'utf8'), await readFile(join(dataSource, 'catalog.json'), 'utf8'))
  const story = join(project, 'expedition.scenario.yaml')
  const exported = join(root, 'expedition.json')
  const program = inspect(story, '--data=' + bundle, '--ir')
  await writeFile(exported, JSON.stringify(program))
  assert.equal(program.game.entities.length, 2)
  const offline = inspect(exported, '--at=5.5', '--trace')
  assert.deepEqual(
    offline,
    inspect(story, '--data=' + bundle, '--at=2026-12-19T13:30:00+09:00', '--trace'),
  )
  assert.equal(offline.state.values['Scout.speed'], 3.2)
  const saved=inspect(exported,'--at=3','--snapshot')
  assert.equal(saved.cursor,1)
  const checkpoint=join(root,'saved.json')
  await writeFile(checkpoint,JSON.stringify(saved))
  const resumed=inspect(checkpoint,'--at=5.5','--trace')
  assert.deepEqual(resumed.state,offline.state)
  assert.deepEqual(resumed.outputs,offline.outputs.filter(o=>o.time>3))
  const verified=inspect(exported,'--at=5.5','--verify')
  assert.equal(verified.ok,true)
  assert.ok(verified.value.frames>=4)
  assert.deepEqual(failure.diagnostics.map(e=>e.code),['cabinet.closed','key.missing'])
  const closed=inspect('closed.json','--replay=open.json','--verify')
  assert.ok(closed.ok)
  assert.equal(closed.value.errors,2)
  assert.equal(closed.value.interruptions,1)
  assert.deepEqual(
    offline.inputs.map((input) => input.at),
    [2.5, 4.5],
  )
  assert.equal(
    inspect(bundle, '--query=' + join(dataSource, 'romsdalen.query.yaml')).rows[0].id,
    'ValleyOpening',
  )
  assert.deepEqual(
    runData('schema', 'json-schema'),
    JSON.parse(await readFile('tools/game-data/schemas/declaration.schema.json', 'utf8')),
  )
  const output = run('survey.mjs')
  assert.match(output, /Boreal Reach/)
  assert.match(output, /294912 3351/)
  const relief = exampleContaining('surveyCamera(w, terrain)')
  await writeFile(join(root, 'relief.mjs'), relief)
  assert.match(run('relief.mjs'), /Landmannalaugar 721 5\.679/)
  const line = exampleContaining('lineFromTrack(world.camera)')
  await writeFile(join(root, 'line.mjs'), line)
  assert.deepEqual(JSON.parse(run('line.mjs')).terrain.elevation.detailLine, {
    from: [-52, 62],
    to: [1011, -260],
    radius: 256,
  })
  const wide = exampleContaining('field.surround = true')
  await writeFile(join(root, 'wide.mjs'), wide)
  assert.match(run('wide.mjs'), /추가 정점 38512/)
  const both = run('node_modules/everlight-engine/examples/headless.mjs')
  assert.match(both, /Boreal Reach/)
  assert.match(both, /Solace Basin/)
  assert.match(both, /Krossá Highlands/)
  assert.match(both, /Stokksnes/)
  assert.match(both, /Landmannalaugar/)
  assert.match(both, /Namib Sand Sea/)
  assert.match(both, /Jungfrau/)
  assert.match(both, /Romsdalen/)
  assert.match(both, /Matterhorn/)
  assert.match(both, /Brimvík/)
  const sky = run('node_modules/everlight-engine/examples/cloud-light.mjs')
  assert.match(sky, /Krossá Highlands/)
  assert.match(sky, /0\.815.*0\.993.*0\.703/)
  assert.match(sky, /102.*19.*0\.818.*0\.463.*0\.232/)
  const check = (...args) =>
    spawnSync(process.execPath, ['node_modules/everlight-engine/examples/check-world.mjs', ...args], {
      cwd: root,
      encoding: 'utf8',
    })
  const boreal = 'node_modules/everlight-engine/worlds/01-boreal.json'
  const good = check(boreal, '--frame=216', '--json')
  assert.equal(good.status, 0, good.stderr)
  const survey = JSON.parse(good.stdout)
  assert.equal(survey.seconds, 9)
  assert.deepEqual(survey.pose.eye, [-361, 265, 1160])
  assert.equal(survey.sections, 3351)
  assert.equal(survey.triangles, 294912)
  assert.equal(survey.path.submerged, null)
  assert.equal(survey.path.noDirection, null)
  assert.equal(survey.path.outside, null)
  const terrainOnly = check(
    'node_modules/everlight-engine/worlds/03-krossa.json',
    '--frame=192',
    '--json',
  )
  assert.equal(terrainOnly.status, 0, terrainOnly.stderr)
  const scenery = JSON.parse(terrainOnly.stdout)
  assert.ok(scenery.plants > 0 && scenery.rocks > 0 && scenery.path.minimum.meters > 0)
  for (const id of ['04-stokksnes', '05-landmannalaugar']) {
    const trial = check('node_modules/everlight-engine/worlds/' + id + '.json', '--frame=156', '--json')
    assert.equal(trial.status, 0, trial.stderr)
    const { path, rocks } = JSON.parse(trial.stdout)
    assert.ok(rocks > 0 && path.minimum.meters > 3)
    assert.equal(path.submerged, null)
  }
  const desert = check('node_modules/everlight-engine/worlds/06-namib.json', '--frame=360', '--json')
  assert.equal(desert.status, 0, desert.stderr)
  const namib = JSON.parse(desert.stdout)
  assert.ok(namib.plants > 0 && namib.path.minimum.meters >= 3)
  assert.equal(namib.path.submerged, null)
  const range = check(boreal, '--frame=900000')
  assert.equal(range.status, 1)
  assert.match(range.stderr, /프레임 번호/)
  await writeFile(join(root, '잘못된 월드.json'), '{\n  "version": 2\n}')
  const bad = check('잘못된 월드.json')
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /2행 .*열 · version/)
  console.log('PASS isolated ESM consumer with schema, JSON diagnostics and time support')
} finally {
  await rm(root, { recursive: true, force: true })
}
