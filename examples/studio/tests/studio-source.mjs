import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { browserTest } from './browser.mjs'
import { checkGameplay, gameplayCases } from './studio-gameplay.mjs'
import { checkController } from './studio-controller.mjs'
import { checkAudioGraph } from './studio-audio.mjs'
import { checkMusic, checkParticles } from './studio-media.mjs'
import { launch } from '../../../tests/launch.mjs'
import { stringify } from 'yaml'
import {
  bind,
  atTick,
  signal,
  inlet,
  cadence,
  remap,
  lookup,
  signals,
  wire,
} from '../../../packages/engine/src/signals/index.ts'
import {
  audioMeter,
  verticalBody,
  floorAt,
  withFloor,
  domainFeatures,
  compileMeter,
  compileMotion,
} from '../../../packages/engine/src/domains/index.ts'
import {
  inspector,
  surfaceInspector,
  removeReadout,
  replaceReadout,
  readout as makeRow,
  valueAt,
} from '../../../packages/engine/src/inspection/index.ts'
import { scenario, cueAt } from '../../../packages/engine/src/scenario.ts'
import { clock, instant, rate } from '../../../packages/engine/src/chrono/index.ts'
import {
  quantity,
  per,
  normalized,
  accelerationRange,
  range,
} from '../../../packages/engine/src/units/index.ts'
import {
  channel,
  skeleton,
  rig,
  reach,
  footIK,
  twoBone,
  constrain,
  slide,
  joint,
  turn,
  offset,
  drive,
  clip,
  blendAt,
  blendTree,
  marker,
  playhead,
  playWhen,
  pauseWhen,
  resumeWhen,
  seekWhen,
  track,
  keyframe,
  pingPong,
  smoothStep,
  hold,
} from '../../../packages/engine/src/animation/index.ts'
import {
  axis,
  lattice,
  point,
  sample,
  scalarField,
  space,
  surface as groundSurface,
} from '../../../packages/engine/src/field/index.ts'
import { memoryStore } from '../../../packages/engine/src/persistence/index.ts'
import { trials, trial } from '../../../packages/engine/src/trials/index.ts'
import { streaming, meters, grid, asset, chunk } from '../../../packages/engine/src/streaming/index.ts'
import { counter } from '../../../tests/network-counter.ts'
import {
  network,
  compileNetwork,
  replica,
  replicate,
  serverOnly,
  visibleTo,
  replicationContract,
} from '../../../packages/engine/src/network/index.ts'
import {
  game,
  derive,
  increment,
  matching,
  related,
  relation,
  system,
  blend,
  library,
  frequency,
  entity,
  component,
  compileGame,
  ref,
  rule,
  cue,
  event,
  field,
  numberInput,
  payload,
  emit,
  when,
  at,
  seconds,
  reject,
  onError,
  fail,
  recover,
} from '../../../packages/engine/src/composition/index.ts'

const output = process.env.OUT ?? 'artifacts/studio-source'
await mkdir(output, { recursive: true })
const gameText = JSON.stringify(
  game(
    entity(
      'Gate',
      component('supply', 2),
      rule(
        'shelter',
        when(
          at(seconds(1)),
          recover(reject('gate.locked'), onError('gate.locked', fail('key.missing'))),
        ),
      ),
    ),
  ),
  null,
  2,
)
const duplicate =
  'version: 1\ncompose:\n  - use: traveller\n    options: { id: Scout, heat: 90, pace: 3 }\n  - use: traveller\n    options: { id: Scout, heat: 65, pace: 3 }\n'
const count = ref('Pack', 'count')
const shared = network(
  entity('Pack', component('count', 2)),
  replicate(count, serverOnly()),
  replicationContract('carry.pack', 2, replicate(count, serverOnly(), visibleTo('Ada'))),
)
const paused = compileGame(JSON.parse(gameText)).create()
paused.advanceTo(0.5)
const snapshot = paused.snapshot()
paused.dispose()
const camp = {
  kind: 'everlight.save',
  version: 1,
  id: 'freezingPass',
  slot: 'west',
  revision: 9,
  gameVersion: 3,
  snapshot,
}
const savedText = JSON.stringify(camp, null, 2)
const orders = await compileNetwork(counter()).rooms(memoryStore()).create('market')
assert.ok(orders.ok)
const server = orders.value
const ada = replica('Ada')
assert.ok(ada.accept((await server.exchange('Ada', { kind: 'join', version: 1 })).value).ok)
const bought = await server.exchange('Ada', ada.act('buy', 2).value)
assert.ok(bought.value.result.ok)
const room = server.archive()
const roomFile = join(output, 'market.json')
const roomText = JSON.stringify(room, null, 2)
await writeFile(roomFile, roomText)
await server.close()
const invalid = structuredClone(room)
invalid.history[0].deliveries[0].receipt.sequence = 259
const harbor = game(
  entity(
    'Harbor',
    component('stock', 3),
    when(at(seconds(0)), emit('ready')),
    when(event('dock'), recover(reject('dock.closed'), onError('dock.closed', fail('key.missing')))),
  ),
)
const study = trials(
  harbor,
  ref('Harbor', 'stock'),
  trial('calm', { through: 0.25 }),
  trial('storm', { through: 2, inputs: [cue(seconds(1), 'dock', 7)] }),
)
const studyFile = join(output, 'harbor.trials.json')
const studyText = JSON.stringify(study, null, 2)
await writeFile(studyFile, studyText)
const pulse = cadence('physics', frequency(60))
const amplitude = signal(ref('Audio', 'level'), normalized(), 'audio')
const gravity = inlet(ref('Body', 'gravity'), accelerationRange(2, 20), pulse)
const connected = (level) =>
  signals(
    'Link',
    game(
      entity('Audio', component('level', level)),
      entity('Body', component('gravity', 2), when(pulse.trigger, emit('gravity', ref('gravity')))),
    ),
    bind(gravity, remap(atTick(pulse, amplitude), normalized(), accelerationRange(2, 20))),
  )
const wiringText = JSON.stringify(connected(0.5), null, 2)
const wiringFile = join(output, 'gravity.signals.json')
await writeFile(wiringFile, wiringText)
const measureText = stringify(per(quantity('m', 100), quantity('s', 5)))
const measureFile = join(output, 'speed.measure.yaml')
await writeFile(measureFile, measureText)
const ridge = space('Ridge', 'm')
const stations = lattice(ridge, axis(-10, 10, 3), axis(0, 4, 2))
const breeze = scalarField(stations, 'degC', [-10, -5, 0, -2, 3, 8])
const survey = (south) =>
  signals(
    'Survey',
    game(
      entity('GPS', component('east', 5), component('south', south)),
      entity('Gauge', component('air', 0)),
    ),
    bind(
      inlet(ref('Gauge', 'air'), range('degC', -10, 8), pulse),
      atTick(
        pulse,
        lookup(
          breeze,
          signal(ref('GPS', 'east'), range('m', -10, 10), 'gps', 'Ridge'),
          signal(ref('GPS', 'south'), range('m', 0, 4), 'gps', 'Ridge'),
        ),
      ),
    ),
  )
const surveyFile = join(output, 'ridge.signals.json')
const surveyText = JSON.stringify(survey(2), null, 2)
await writeFile(surveyFile, surveyText)
const lift = pingPong(
  track(
    'm',
    keyframe(seconds(0), quantity('m', 0), smoothStep()),
    keyframe(seconds(0.5), quantity('m', 4), hold()),
    keyframe(seconds(0.75), quantity('m', 3)),
    keyframe(seconds(1), quantity('m', 0)),
  ),
)
const liftText = stringify(lift)
const liftFile = join(output, 'lift.track.yaml')
await writeFile(liftFile, liftText)
const ride = clip(
  channel('height', lift),
  channel(
    'pitch',
    track('deg', keyframe(seconds(0), quantity('deg', -20)), keyframe(seconds(2), quantity('deg', 40))),
  ),
)
const rideFile = join(output, 'ride.clip.json')
const rideText = JSON.stringify(ride, null, 2)
await writeFile(rideFile, rideText)
const fixed = (unit, value) =>
  track(unit, keyframe(seconds(0), quantity(unit, value)), keyframe(seconds(1), quantity(unit, value)))
const stand = blendAt(
  quantity('m/s', 0),
  clip(channel('height', fixed('m', 0)), channel('pitch', fixed('deg', -20))),
)
const jog = blendAt(quantity('m/s', 2), ride)
const sprint = blendAt(
  quantity('m/s', 6),
  clip(channel('pitch', fixed('deg', 35)), channel('height', fixed('m', 6))),
)
const gaitText = stringify(blendTree('m/s', stand, jog, sprint))
const gaitFile = join(output, 'run.blendTree.yaml')
await writeFile(gaitFile, gaitText)
const explorer = skeleton(
  space('Explorer', 'm'),
  joint('Pelvis', null, offset('m', 0, 0.933, -0.013)),
  joint('Chest', 'Pelvis', offset('m', 0, 0.337, 0.013)),
  joint('Neck', 'Chest', offset('m', 0, 0.21, 0)),
  joint('Head', 'Neck', offset('m', 0, 0.193, 0)),
  [-1, 1].flatMap((s) => {
    const side = s < 0 ? 'Left' : 'Right'
    return [
      joint(
        side + 'Hip',
        'Pelvis',
        offset('m', s * 0.111, 0, 0),
        turn([s, 0, 0], drive('stride', 'deg')),
      ),
      joint(
        side + 'Knee',
        side + 'Hip',
        offset('m', s * 0.015, -0.42, 0.049),
        turn('x', drive('bend', 'deg')),
      ),
      joint(side + 'Ankle', side + 'Knee', offset('m', s * 0.009, -0.348, -0.032)),
      joint(side + 'Toe', side + 'Ankle', offset('m', 0, -0.155, 0.19)),
      joint(
        side + 'Shoulder',
        'Chest',
        offset('m', s * 0.213, 0.088, 0.004),
        turn([-s, 0, 0], drive('stride', 'deg')),
      ),
      joint(side + 'Elbow', side + 'Shoulder', offset('m', s * 0.097, -0.292, -0.05)),
      joint(side + 'Hand', side + 'Elbow', offset('m', s * -0.015, -0.232, 0.137)),
    ]
  }),
)
function strideAt(speed, amplitude) {
  const stride = track(
    'deg',
    keyframe(seconds(0), quantity('deg', -amplitude)),
    keyframe(seconds(0.5), quantity('deg', amplitude)),
  )
  return blendAt(
    quantity('m/s', speed),
    clip(channel('stride', stride), channel('bend', fixed('deg', amplitude / 2))),
  )
}
const walker = rig(explorer, blendTree('m/s', strideAt(0, 0), strideAt(3, 20), strideAt(7, 40)))
const walkerFile = join(output, 'explorer.rig.yaml')
const walkerText = stringify(walker)
const slopeRig = rig(
  skeleton(
    explorer,
    joint('LeftGuide', null, offset('m', -0.145, 0, 0)),
    joint('RightGuide', null, offset('m', 0.145, 0, 0)),
  ),
  walker.motion,
)
const landingSlope = groundSurface(
  scalarField(lattice(explorer.space, axis(-1, 1, 2), axis(-1, 1, 2)), 'm', [-0.13, 0.37, -0.13, 0.37]),
  quantity('m', 0.125),
)
const slopeFeet = constrain(
  slopeRig,
  ['Left', 'Right'].map((side) =>
    footIK(
      reach(twoBone(side + 'Hip', side + 'Knee', side + 'Ankle', 'z'), side + 'Guide', 'clamp'),
      landingSlope,
      quantity('m', 0.155),
    ),
  ),
)
const slopeRigText = stringify(slopeFeet, { aliasDuplicateObjects: false })
const slopeRigFile = join(output, 'planted.rig.yaml')
await writeFile(slopeRigFile, slopeRigText.replaceAll('\n', '\r\n'))
const grabBody = skeleton(
  space('Workshop', 'm'),
  joint('Shoulder', null),
  joint('Elbow', 'Shoulder', offset('m', 1, 0, 0)),
  joint('Wrist', 'Elbow', offset('m', 1, 0, 0)),
  joint('Handle', null, slide('x', drive('distance', 'm'))),
)
const grab = constrain(
  rig(
    grabBody,
    clip(
      channel(
        'distance',
        track('m', keyframe(seconds(0), quantity('m', 0)), keyframe(seconds(1), quantity('m', 4))),
      ),
    ),
  ),
  reach(twoBone('Shoulder', 'Elbow', 'Wrist', 'y'), 'Handle', 'clamp'),
)
const grabFile = join(output, 'reach.rig.yaml')
const grabText = stringify(grab)
await writeFile(grabFile, grabText.replaceAll('\n', '\r\n'))
const bodyFile = join(output, 'explorer.skeleton.json')
const bodyText = JSON.stringify(explorer, null, 2)
await writeFile(walkerFile, walkerText.replaceAll('\n', '\r\n'))
await writeFile(bodyFile, bodyText)
const playback = playhead(
  'Lift',
  playWhen(at(seconds(0))),
  pauseWhen(at(seconds(0.25))),
  resumeWhen(at(seconds(0.75))),
)
const playbackText = JSON.stringify(playback, null, 2)
const playbackFile = join(output, 'lift.playhead.json')
await writeFile(playbackFile, playbackText)
const marked = playhead(
  playback,
  marker(seconds(0.75), emit('open')),
  marker(seconds(0.5), emit('bell', 3)),
)
const markedText = stringify(marked)
const markedFile = join(output, 'arrive.playhead.yaml')
await writeFile(markedFile, markedText)
const badSeek = seekWhen(event('scrub', field('targetTime', numberInput(0, 5))), payload('otherTime'))
const fieldText = stringify(breeze)
const fieldFile = join(output, 'wind.field.yaml')
const incline = groundSurface(scalarField(stations, 'm', [0, 1, 2, 0, 1, 2]), quantity('m', 0.125))
const inclineText = stringify(incline)
const inclineFile = join(output, 'deck.surface.yaml')
await writeFile(inclineFile, inclineText)
const landingTool = inspector(
  'Landing',
  surfaceInspector(),
  removeReadout('grid'),
  replaceReadout(makeRow('radius', '발판 간격', valueAt('radius', 'value'), ' 미터')),
)
const landingFile = join(output, 'landing.inspector.yaml')
const landingText = stringify(landingTool)
const landingWindows = landingText.replaceAll('\n', '\r\n')
await writeFile(landingFile, landingWindows)
const stationText = JSON.stringify(sample(breeze, point(ridge, 5, 2)), null, 2)
const stationFile = join(output, 'station.measure.json')
await writeFile(fieldFile, fieldText)
await writeFile(stationFile, stationText)
const sound = cadence('recording', frequency(2))
const music = audioMeter('Music', sound)
const shape = {
  height: quantity('m', 100),
  gravity: per(quantity('N', 12), quantity('kg', 3)),
  accepts: accelerationRange(0, 20),
}
const falling = verticalBody('Stone', pulse, shape)
const ground = (level) => floorAt(quantity('m', level), range('m', -200, 200), 'impact')
const contactText = stringify(withFloor(falling, ground(99.5)))
const contactFile = join(output, 'landing.motion.yaml')
await writeFile(contactFile, contactText)
const overflow = verticalBody('Stone', cadence('physics', frequency(1)), {
  ...shape,
  height: quantity('m', Number.MAX_VALUE),
  velocity: quantity('m/s', Number.MAX_VALUE),
})
const tools = library(domainFeatures)
const adjusted = remap(
  atTick(pulse, compileMeter(music).amplitude),
  normalized(),
  accelerationRange(2, 20),
)
const drop = scenario(
  { clock: clock(instant('2026-12-20T00:00:00Z'), rate('1h')) },
  tools.use('audioMeter', { id: 'Music', clock: sound }),
  tools.use('verticalBody', { id: 'Stone', clock: pulse, ...shape }),
  wire('Link', bind(compileMotion(falling).gravity, adjusted)),
  cueAt('250ms', 'amplitudeSample', { level: 0.5 }, 'Music'),
)
const misplaced = scenario(
  drop,
  tools.use('playhead', {
    id: 'Lift',
    controls: [...playback.controls, badSeek],
  }),
)
const wrong = structuredClone(drop)
wrong.wiring.bindings[0].target.range.unit = 'm'
const meterText = stringify(music)
const motionText = stringify(falling)
const storyText = JSON.stringify(drop, null, 2)
const meterFile = join(output, 'music.meter.yaml')
const motionFile = join(output, 'stone.motion.yaml')
const storyFile = join(output, 'fall.scenario.json')
await writeFile(meterFile, meterText)
await writeFile(motionFile, motionText)
await writeFile(storyFile, storyText)
const coast = streaming(
  'Route',
  grid(meters(32)),
  chunk('east', 0, 0, harbor),
  chunk('far', 2, 1, asset('mountain')),
  chunk('west', -1, 0, JSON.parse(gameText)),
)
const coastText = stringify(coast)
const customer = (name, account) =>
  entity(name, component('customer', 1), ...(account ? [relation('wallet', account)] : []))
const ledger = game(
  customer('Rin', 'Purse'),
  customer('Bea', 'Empty'),
  customer('Cole', 'View'),
  customer('Day', 'Empty'),
  customer('Eli'),
  entity('Purse', component('coins', 6)),
  entity('Empty'),
  entity('View', derive('coins', 5)),
  system(
    'Checkout',
    matching('customer'),
    when(event('buy'), increment(related('wallet', 'coins'), -2)),
  ),
)
const samples = [
  ['checkout.game.yaml', stringify(ledger)],
  ['coast.streaming.yaml', coastText],
  ['gate.json', gameText],
  ['camp.json', savedText],
  ['damaged.yaml', stringify({ ...camp, snapshot: { ...snapshot, cursor: 77 } })],
  ['storage.yaml', stringify(shared), '--peer=Ada'],
  ['broken-order.json', JSON.stringify(invalid, null, 2)],
  ['route.yaml', duplicate],
  ['missed.signals.json', JSON.stringify(survey(5), null, 2)],
  ['bad-level.signals.json', JSON.stringify(connected(2), null, 2)],
  ['wrong.scenario.json', JSON.stringify(wrong, null, 2)],
  ['overflow.motion.json', JSON.stringify(overflow, null, 2)],
  ['below.motion.yaml', stringify(withFloor(falling, ground(110)))],
  ['unknown.playhead.yaml', stringify(playhead(playback, badSeek))],
  ['denied.playhead.yaml', stringify(playhead(marked, marker(seconds(0.5), reject('bell.muted'))))],
  [
    'weight.playhead.json',
    JSON.stringify(playhead(playback, seekWhen(at(seconds(0.9)), blend(0, 1, 2))), null, 2),
  ],
  ['misplaced.scenario.json', JSON.stringify(misplaced, null, 2)],
  ['order.track.yaml', stringify(track(lift, keyframe(seconds(0.75), quantity('m', 2))))],
  ['duplicate.clip.json', JSON.stringify(clip(ride, channel('pitch', lift)), null, 2)],
  ['unbound.rig.yaml', walkerText.replace('id: stride', 'id: missingStride')],
  ['orphan.skeleton.json', bodyText.replace('"parent": "Pelvis"', '"parent": "Unknown"')],
  [
    'order.blendTree.yaml',
    stringify(blendTree('m/s', stand, jog, blendAt(quantity('m/s', 2), sprint.clip))),
  ],
  ['fast.meter.yaml', stringify({ ...music, clock: cadence('recording', frequency(1001)) })],
  ['zero.motion.yaml', stringify({ ...falling, gravity: per(quantity('N', 12), quantity('kg', 0)) })],
  ['zero.measure.yaml', stringify(per(quantity('m', 100), quantity('s', 0))), '--ir'],
  ['zero.surface.yaml', stringify({ ...incline, radius: quantity('m', 0) })],
  ['cold.field.yaml', stringify({ ...breeze, values: [-10, -5, 0, -301, 3, 8] })],
  ['edge.measure.json', JSON.stringify(sample(breeze, point(ridge, 12, 2)), null, 2)],
]
const orchard = await readFile('works/orchard.scenario.yaml', 'utf8')
const tooMany = orchard.replace('trees: 2,', 'trees: 20,')
const selection = await readFile('works/orchard.plugins.yaml', 'utf8')
const missing = selection.replace('genre.orchard', 'genre.unknown').replaceAll('\n', '\r\n')
async function inspectPlugins(plugins, source, expected, name = 'orchard', at = '3s') {
  const scenario = join(output, name + '.scenario.yaml')
  const path = join(output, name + '.plugins.yaml')
  await writeFile(scenario, source)
  await writeFile(path, plugins)
  const run = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/inspect-game.ts', scenario, '--plugins=' + path, '--at=' + at],
    { encoding: 'utf8' },
  )
  assert.equal(run.status, expected, run.stderr)
  return JSON.parse(run.stdout)
}
const gameplayFiles = await gameplayCases(inspectPlugins)
const unlinked = await inspectPlugins(missing, orchard, 1)
const failed = await inspectPlugins(selection, tooMany, 1)
const linked = await inspectPlugins(selection, orchard, 0)
assert.equal(unlinked.error.code, 'plugin.missing')
assert.equal(failed.error.cause?.code, 'grove.capacity')
assert.deepEqual(
  linked.outputs.map((o) => o.time),
  [1.5, 2.5],
)
const references = []
for (const [name, text, ...args] of samples) {
  const file = join(output, name)
  await writeFile(file, text)
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'scripts/inspect-game.ts',
      file,
      ...(/\.(?:measure|field|surface|skeleton)\.(?:json|yaml)$/.test(name) ? [] : ['--at=1s']),
      ...args,
    ],
    { encoding: 'utf8' },
  )
  assert.equal(run.status, 1, run.stderr)
  const result = JSON.parse(run.stdout)
  if (name === 'checkout.game.yaml') {
    assert.deepEqual(
      result.locations.map((x) => [x.reference.access, x.reference.affected]),
      [
        ['write', 3],
        ['write', 1],
      ],
    )
    assert.deepEqual(
      result.locations.map((x) => text.slice(x.start.offset, x.end.offset)),
      ['coins', 'wallet'],
    )
  }
  if (name === 'missed.signals.json') {
    assert.equal(result.error.code, 'signal.outOfRange')
    assert.deepEqual(result.locations[0].source, ['bindings', 0, 'signal', 'steps', 0, 'z', 'source'])
  }
  if (name === 'zero.surface.yaml') {
    assert.equal(result.error.code, 'field.radius')
    assert.deepEqual(result.locations[0].source, ['radius', 'value'])
  }
  if (name === 'cold.field.yaml') {
    assert.equal(result.error.code, 'unit.absoluteZero')
    assert.deepEqual(result.locations[0].source, ['values', 3])
  }
  if (name === 'edge.measure.json') {
    assert.equal(result.error.code, 'field.outside')
    assert.deepEqual(result.locations[0].source, ['at', 'x'])
  }
  if (name === 'misplaced.scenario.json') {
    assert.equal(result.error.code, 'input.unknownField')
    const [field] = result.locations
    assert.deepEqual(field.source, ['compose', 2, 'options', 'controls', 3, 'seconds', 'field'])
    assert.equal(text.slice(field.start.offset, field.end.offset), '"otherTime"')
  }
  if (name === 'weight.playhead.json') {
    assert.equal(result.error.code, 'math.weight')
    const [site, cause] = result.locations
    assert.deepEqual(site.source, ['controls', 3, 'seconds'])
    assert.deepEqual(cause.source, [...site.source, 'args', 2])
    assert.deepEqual(cause.path, ['weight'])
    assert.equal(text.slice(cause.start.offset, cause.end.offset), '2')
  }
  if (name === 'unknown.playhead.yaml') {
    assert.equal(result.error.code, 'input.unknownField')
    assert.deepEqual(result.locations[0].source, ['controls', 3, 'seconds', 'field'])
  }
  if (name === 'denied.playhead.yaml') {
    assert.equal(result.error.code, 'bell.muted')
    assert.deepEqual(result.locations[0].source, ['markers', 2, 'effects', 0])
    assert.match(
      text.slice(result.locations[0].start.offset, result.locations[0].end.offset),
      /bell.muted/,
    )
  }
  if (name === 'order.track.yaml') {
    assert.equal(result.error.code, 'animation.order')
    assert.deepEqual(result.locations[0].source, ['keys', 4, 'at'])
  }
  if (name === 'duplicate.clip.json') {
    assert.equal(result.error.code, 'animation.duplicate')
    assert.deepEqual(result.locations[0].source, ['channels', 2, 'id'])
  }
  if (name === 'unbound.rig.yaml') {
    assert.equal(result.error.code, 'animation.missingInput')
    assert.deepEqual(result.locations[0].source, ['skeleton', 'joints', 4, 'steps', 1, 'value', 'id'])
  }
  if (name === 'orphan.skeleton.json') {
    assert.equal(result.error.code, 'animation.parent')
    assert.deepEqual(result.locations[0].source, ['joints', 1, 'parent'])
  }
  if (name === 'order.blendTree.yaml') {
    assert.equal(result.error.code, 'animation.stopOrder')
    assert.deepEqual(result.locations[0].source, ['stops', 2, 'at'])
  }
  if (name === 'below.motion.yaml') {
    assert.equal(result.error.code, 'motion.penetration')
    assert.deepEqual(result.locations[0].source, ['height'])
  }
  if (name === 'overflow.motion.json') {
    assert.equal(result.error.code, 'math.nonFinite')
    assert.deepEqual(result.locations[0].source, ['height'])
  }
  if (name === 'wrong.scenario.json')
    assert.deepEqual(result.locations[0].source, ['wiring', 'bindings', 0, 'target', 'range', 'unit'])
  if (name === 'zero.motion.yaml') assert.deepEqual(result.locations[0].source, ['gravity', 'right'])
  if (name === 'fast.meter.yaml')
    assert.deepEqual(result.locations[0].source, ['clock', 'trigger', 'count'])
  if (name === 'camp.json') {
    assert.deepEqual(
      result.locations.map((x) => x.code),
      ['key.missing', 'gate.locked'],
    )
    assert.deepEqual(result.locations[0].source.slice(0, 3), ['snapshot', 'game', 'entities'])
  }
  if (name === 'damaged.yaml') {
    assert.deepEqual(result.locations[0].source, ['snapshot', 'cursor'])
    assert.equal(result.locations[0].code, 'snapshot.invalid')
  }
  if (name === 'broken-order.json') {
    assert.deepEqual(result.error.path, ['history', 0, 'deliveries', 0, 'receipt', 'sequence'])
    assert.equal(result.locations[0].code, 'network.invalidRoom')
    assert.equal(text.slice(result.locations[0].start.offset, result.locations[0].end.offset), '259')
  }
  if (name === 'storage.yaml')
    assert.deepEqual(
      result.locations.map((l) => l.code),
      ['network.contractScope', 'network.contract'],
    )
  references.push(
    result.locations.map((x) => ({
      code: x.code,
      match: x.match,
      selection: text.slice(x.start.offset, x.end.offset),
      line: x.start.line,
      column: x.start.column,
    })),
  )
}

async function check(page, app) {
  const errors = []
  const workers = new Set()
  let started = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 240))
  })
  page.on('worker', (worker) => {
    if (!/review|source/i.test(worker.url().split('/').at(-1))) return
    workers.add(worker)
    started++
    worker.on('close', () => workers.delete(worker))
  })
  page.setDefaultTimeout(12000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  async function saveFile(title, target) {
    if (app) {
      await app.evaluate(
        ({ session }, filename) => {
          globalThis.copySaved = new Promise((resolve) => {
            session.defaultSession.once('will-download', (_event, download) => {
              download.setSavePath(filename)
              download.once('done', (_e, state) => resolve(state))
            })
            setTimeout(() => resolve('timeout'), 15000).unref()
          })
        },
        resolve(output, target),
      )
      await button(title).click()
      assert.equal(await app.evaluate(() => globalThis.copySaved), 'completed')
    } else {
      const [asset] = await Promise.all([page.waitForEvent('download'), button(title).click()])
      await asset.saveAs(join(output, target))
    }
  }
  const opener = button('선언 검사')
  await button('속성 (I)').waitFor({ timeout: 90000 })
  await page.waitForFunction(
    () => document.querySelector('[aria-label="선언 검사"]')?.disabled === false,
    undefined,
    { timeout: 90000 },
  )
  const current = await button('월드 선택').innerText()
  assert.match(current, /Boreal Reach/)
  await opener.click()
  const panel = page.getByRole('dialog', { name: '선언 검사' })
  const editor = panel.getByRole('textbox', { name: '선언 원문' })
  const time = panel.getByRole('spinbutton', { name: '검사 시각 (초)' })
  const start = button('검사 실행')
  const report = panel.getByRole('status')
  const select = async (index) => {
    const row = panel.locator('[data-diagnostic]').nth(index)
    await row.click()
    return editor.evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd))
  }
  await panel.waitFor()
  const original = JSON.parse(await editor.inputValue())
  assert.ok(original.terrain)
  await time.fill('1')
  await start.click()
  await report.filter({ hasText: '검사 통과' }).waitFor()
  await time.fill('')
  const mainFile = panel.getByLabel('검사할 선언 파일')
  await mainFile.setInputFiles(join(output, 'camp.json'))
  await page.waitForFunction(
    (text) => document.querySelector('dialog textarea')?.value === text,
    savedText,
  )
  await start.click()
  await report.filter({ hasText: '검사 통과' }).waitFor()
  const preview = await panel.locator('.source-report dd').allTextContents()
  assert.deepEqual(preview, [
    '게임 저장 파일',
    'freezingPass',
    '3',
    'west',
    '9',
    '0.5초',
    '1',
    '1',
    '0',
    '0',
  ])
  await page.screenshot({ path: join(output, 'saved.png') })
  await mainFile.setInputFiles(roomFile)
  await page.waitForFunction(
    (text) => document.querySelector('dialog textarea')?.value === text,
    roomText,
  )
  await start.click()
  await report.filter({ hasText: '검사 통과' }).waitFor()
  const roomPreview = await panel.locator('.source-report dd').allTextContents()
  assert.deepEqual(roomPreview, [
    '서버 저장 파일',
    'market',
    '2',
    '1',
    '1',
    '1',
    '0초',
    '1',
    '2',
    '0',
    '0',
  ])
  await page.screenshot({ path: join(output, 'room.png') })
  await time.fill('0.5')
  async function summary(path, text) {
    await mainFile.setInputFiles(path)
    await page.waitForFunction((text) => document.querySelector('dialog textarea')?.value === text, text)
    await start.click()
    await report.filter({ hasText: '검사 통과' }).waitFor()
    return panel.locator('.source-report dd').allTextContents()
  }
  const controller = await checkController({ page, panel, editor, time, summary, output })
  const audioGraph = await checkAudioGraph({ page, panel, editor, time, summary, output })
  const mix = await checkMusic({ page, panel, editor, time, summary, output })
  const bursts = await checkParticles({ page, panel, editor, time, summary, output })
  const calculated = await summary(measureFile, measureText)
  assert.deepEqual(calculated, ['단위 계산', '20 m/s'])
  await page.screenshot({ path: join(output, 'speed.png') })
  const headView = await summary(playbackFile, playbackText)
  assert.deepEqual(headView, ['재생 시계', 'Lift', '멈춤', '0.25초', '0.5초', '1', '3', '0', '0'])
  await page.screenshot({ path: join(output, 'playhead.png') })
  await time.fill('0.875')
  const markedView = await summary(markedFile, markedText)
  assert.ok(markedView.includes('0.375초'))
  assert.ok(markedView.includes('0.5초'))
  const scheduled = (t) => panel.getByRole('button', { name: '예약 시각 ' + t + '초 검사' })
  await scheduled(1).click()
  await scheduled(1.25).waitFor()
  assert.equal(await time.inputValue(), '1')
  const pulses = panel.locator('[data-marker-event]')
  assert.deepEqual(await pulses.allTextContents(), ['1초bell3'])
  await page.screenshot({ path: join(output, 'arrival.png') })
  await scheduled(1.25).click()
  await pulses.nth(1).waitFor()
  assert.deepEqual(await pulses.allTextContents(), ['1초bell3', '1.25초open1'])
  assert.equal(await panel.getByRole('button', { name: /예약 시각/ }).count(), 0)
  assert.equal(await time.inputValue(), '1.25')
  await time.fill('0.5')
  const trackPreview = await summary(liftFile, liftText)
  assert.deepEqual(trackPreview.slice(0, -1), ['키프레임 트랙', '왕복', '4개', '0.5초', '4 m'])
  const slider = panel.getByRole('slider', { name: '구간 탐색' })
  const readout = panel.locator('[data-track-readout]')
  const recordStart = started
  assert.equal(await readout.innerText(), '0.5초 · 4 m')
  await panel.getByRole('button', { name: '다음 키' }).click()
  assert.equal(await readout.innerText(), '0.75초 · 3 m')
  await slider.press('End')
  assert.equal(await readout.innerText(), '1초 · 0 m')
  await slider.press('Home')
  assert.equal(await readout.innerText(), '0초 · 0 m')
  await slider.press('ArrowRight')
  assert.equal(await slider.getAttribute('aria-valuetext'), '0.01초 · 0.004736 m')
  const rectangle = await slider.boundingBox()
  await slider.click({ position: { x: rectangle.width / 2, y: rectangle.height / 2 } })
  assert.ok(Math.abs(Number(await slider.inputValue()) - 500000) < 8000)
  await slider.press('End')
  await panel.getByRole('button', { name: '이전 키' }).click()
  assert.equal(await readout.innerText(), '0.75초 · 3 m')
  assert.equal(started, recordStart)
  assert.equal(await time.inputValue(), '0.5')
  await page.screenshot({ path: join(output, 'track.png') })
  if (!app) {
    const previous = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 790 })
    const mobilePlot = panel.locator('.source-curve')
    await mobilePlot.scrollIntoViewIfNeeded()
    const axes = await mobilePlot.locator('.source-curve-axis').boundingBox()
    const chartArea = await panel.locator('.source-report dl').boundingBox()
    assert.ok(axes.y + axes.height <= chartArea.y + chartArea.height + 1)
    assert.ok(await panel.locator('.source-curve').evaluate((n) => n.scrollWidth <= n.clientWidth + 1))
    await page.screenshot({ path: join(output, 'track-narrow.png') })
    await page.setViewportSize(previous)
  }
  const clipPreview = await summary(rideFile, rideText)
  assert.deepEqual(clipPreview.slice(0, -1), ['애니메이션 클립', '2개', '2초', '0.5초'])
  assert.deepEqual(await panel.locator('[data-channel]').allTextContents(), [
    'height · 4 m',
    'pitch · -5 °',
  ])
  await page.screenshot({ path: join(output, 'clip.png') })
  const blendView = await summary(gaitFile, gaitText)
  assert.deepEqual(blendView.slice(0, 4), ['블렌드 트리', '3개', '2개', '0.5초'])
  const workersBeforeScrub = started
  const driver = panel.getByRole('slider', { name: '기준점 사이 탐색' })
  const readPose = () => panel.locator('[data-blended]').allTextContents()
  assert.deepEqual(await readPose(), ['height0 m', 'pitch-20 °'])
  await panel.getByRole('button', { name: '다음 기준점' }).click()
  assert.equal(await driver.getAttribute('aria-valuetext'), '2 m/s · height 4 m')
  assert.deepEqual(await readPose(), ['height4 m', 'pitch-5 °'])
  await driver.press('End')
  assert.deepEqual(await readPose(), ['height6 m', 'pitch35 °'])
  await panel.getByRole('button', { name: '이전 기준점' }).click()
  assert.deepEqual(await readPose(), ['height4 m', 'pitch-5 °'])
  await driver.press('Shift+ArrowRight')
  assert.deepEqual(await readPose(), ['height6 m', 'pitch35 °'])
  await driver.press('Shift+ArrowLeft')
  assert.deepEqual(await readPose(), ['height4 m', 'pitch-5 °'])
  await driver.press('Home')
  await driver.press('ArrowRight')
  assert.equal(await driver.getAttribute('aria-valuetext'), '0.06 m/s · height 0.12 m')
  await panel.locator('[data-blended="pitch"]').click()
  const driverRect = await driver.boundingBox()
  await driver.click({ position: { x: driverRect.width / 2, y: driverRect.height / 2 } })
  assert.ok(
    Math.abs(Number(await panel.locator('[data-driver-value]').getAttribute('data-driver-value')) - 3) <
      0.06,
  )
  assert.equal(await panel.locator('[data-blended="pitch"]').getAttribute('aria-pressed'), 'true')
  assert.match(await driver.getAttribute('aria-valuetext'), /pitch/)
  await panel.getByRole('button', { name: '이전 기준점' }).click()
  assert.equal(await driver.getAttribute('aria-valuetext'), '2 m/s · pitch -5 °')
  assert.equal(await time.inputValue(), '0.5')
  assert.equal(await panel.getByLabel('선언 원문').inputValue(), gaitText)
  assert.equal(started, workersBeforeScrub)
  await page.screenshot({ path: join(output, 'blend.png') })
  if (!app) {
    const previous = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 790 })
    await panel.locator('.source-curve').scrollIntoViewIfNeeded()
    assert.ok(
      await panel.locator('.source-report dl').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
    const plot = await panel.locator('.source-curve').boundingBox()
    const list = await panel.locator('.source-channel-list').boundingBox()
    const reportBox = await panel.locator('.source-report dl').boundingBox()
    assert.ok(
      plot.y >= reportBox.y - 1 && list.y + list.height <= reportBox.y + reportBox.height + 1,
      'graph and channel controls fit vertically',
    )
    await page.screenshot({ path: join(output, 'blend-narrow.png') })
    await page.setViewportSize(previous)
  }
  const restJoints = await summary(bodyFile, bodyText)
  assert.equal(restJoints[0], '관절 계층')
  const diagram = panel.locator('[data-joint-plot]')
  const coordinate = (axis) => numberFrom(diagram.locator('[data-axis="' + axis + '"]'), 'data-value')
  async function numberFrom(handle, key) {
    const raw = await handle.getAttribute(key)
    assert.notEqual(raw, null)
    return Number(raw)
  }
  assert.equal(await diagram.locator('[data-joint-node]').count(), 18)
  assert.equal(await diagram.locator('[data-bone]').count(), 17)
  const chosen = panel.getByRole('combobox', { name: '관절 선택' })
  await chosen.selectOption('RightKnee')
  assert.ok(Math.abs((await coordinate('y')) - 0.513) < 1e-12)
  await panel.getByRole('button', { name: '관절 원문으로 이동' }).click()
  const selectedText = () => editor.evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd))
  assert.equal(await selectedText(), '"RightKnee"')
  await page.screenshot({ path: join(output, 'skeleton.png') })
  const rigView = await summary(walkerFile, walkerText)
  assert.equal(rigView[0], '관절 애니메이션')
  const speed = panel.getByRole('spinbutton', { name: '혼합 입력 (m/s)' })
  assert.equal(await speed.inputValue(), '0')
  await panel.getByRole('button', { name: '옆면' }).click()
  await speed.fill('5')
  await panel.getByRole('button', { name: '혼합값 적용' }).click()
  await panel.locator('[data-joint-driver="5"]').waitFor()
  assert.equal(await panel.getByRole('button', { name: '옆면' }).getAttribute('aria-pressed'), 'true')
  const workersBeforeSelect = started
  await diagram.locator('[data-joint-node="RightKnee"]').click()
  assert.equal(await selectedText(), 'RightKnee')
  assert.equal(await chosen.inputValue(), 'RightKnee')
  const y = 0.933 - 0.42 * Math.cos(Math.PI / 6) - 0.049 * Math.sin(Math.PI / 6)
  const z = -0.013 - 0.42 * Math.sin(Math.PI / 6) + 0.049 * Math.cos(Math.PI / 6)
  assert.ok(Math.abs((await coordinate('y')) - y) < 1e-12)
  assert.ok(Math.abs((await coordinate('z')) - z) < 1e-12)
  assert.ok(Math.abs((await coordinate('x')) - 0.126) < 1e-12)
  assert.equal(await editor.inputValue(), walkerText)
  await page.screenshot({ path: join(output, 'rig.png') })
  if (!app) {
    const previous = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 790 })
    await diagram.scrollIntoViewIfNeeded()
    assert.ok(
      await panel.locator('.source-report dl').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
    await page.waitForFunction(
      () => {
        const input = document.querySelector('dialog textarea')
        if (!input || input.selectionStart === input.selectionEnd) return false
        const css = getComputedStyle(input)
        const lines = input.value.slice(0, input.selectionStart).split('\n').length - 1
        const height = parseFloat(css.lineHeight)
        const start = parseFloat(css.paddingTop) + lines * height - input.scrollTop
        return start >= 0 && start + height <= input.clientHeight
      },
      undefined,
      { timeout: 2500 },
    )
    assert.equal(await selectedText(), 'RightKnee')
    await page.screenshot({ path: join(output, 'rig-narrow.png') })
    await page.setViewportSize(previous)
  }
  for (const plane of ['윗면', '정면', '옆면']) {
    await panel.getByRole('button', { name: plane }).click()
    assert.equal(await chosen.inputValue(), 'RightKnee')
  }
  assert.equal(started, workersBeforeSelect)
  await time.fill('0.25')
  await start.click()
  await panel.locator('[data-joint-driver="5"]').waitFor()
  assert.equal(await chosen.inputValue(), 'RightKnee')
  assert.ok(Math.abs((await coordinate('y')) - 0.513) < 1e-12)
  const reachView = await summary(grabFile, grabText)
  assert.equal(reachView[0], '관절 애니메이션')
  const grasp = diagram.locator('[data-constraint="0"]')
  assert.equal(await grasp.getAttribute('data-result'), 'reached')
  assert.equal(await diagram.locator('[data-reach-gap]').count(), 0)
  await time.fill('0.75')
  await start.click()
  await diagram.locator('[data-result="clamped"]').waitFor({ timeout: 4000 })
  assert.match(await grasp.innerText(), /1 m 남음/)
  const gap = diagram.locator('[data-reach-gap]')
  assert.equal(await gap.count(), 1)
  assert.equal(Number(await gap.getAttribute('data-residual')), 1)
  const beforeJump = started
  await grasp.click()
  assert.equal(await chosen.inputValue(), 'Wrist')
  assert.equal(await coordinate('x'), 2)
  assert.equal(await selectedText(), 'Handle')
  assert.equal(await editor.evaluate((e) => e.selectionStart), grabText.lastIndexOf('Handle'))
  assert.equal(started, beforeJump)
  await page.screenshot({ path: join(output, 'grip.png') })
  const slopeView = await summary(slopeRigFile, slopeRigText)
  assert.equal(slopeView[0], '관절 애니메이션')
  const beforeContact = started
  assert.equal(await diagram.locator('[data-contact-point]').count(), 2)
  assert.equal(await diagram.locator('[data-contact-normal]').count(), 2)
  for (const [index, side] of ['Left', 'Right'].entries()) {
    const contact = diagram.locator('[data-contact-info="' + index + '"]')
    assert.match(await contact.innerText(), /0\.155 m/)
    await contact.click()
    assert.match(await selectedText(), /value: 0\.155/)
    assert.equal(await chosen.inputValue(), side + 'Ankle')
    const marker = diagram.locator('[data-reach-target="' + index + '"]')
    const slope = diagram.locator('[data-contact-point="' + index + '"]')
    const du = (await numberFrom(marker, 'cx')) - (await numberFrom(slope, 'cx'))
    const dv = (await numberFrom(slope, 'cy')) - (await numberFrom(marker, 'cy'))
    assert.ok(dv > 0 && Math.abs(du / dv + 0.25) < 1e-8)
    assert.ok(
      Math.abs(
        (await coordinate('x')) -
          ((index === 0 ? -0.145 : 0.145) - (0.155 * 0.25) / Math.hypot(1, 0.25)),
      ) < 1e-10,
    )
  }
  assert.equal(started, beforeContact)
  await page.screenshot({ path: join(output, 'footing.png') })
  await time.fill('0.5')
  const mapPreview = await summary(fieldFile, fieldText)
  assert.deepEqual(mapPreview, [
    '공간 필드',
    'Ridge · m',
    '3 × 2',
    '-10 ~ 10 m',
    '0 ~ 4 m',
    '-10 ~ 8 °C',
    '쌍선형',
    '거부',
  ])
  await page.screenshot({ path: join(output, 'field.png') })
  const surfaceView = await summary(inclineFile, inclineText)
  assert.deepEqual(surfaceView, [
    '지면',
    'Ridge · m',
    '3 × 2',
    '-10 ~ 10 m',
    '0 ~ 4 m',
    '0 ~ 2 m',
    '쌍선형',
    '거부',
    '0.125 m',
  ])
  await page.screenshot({ path: join(output, 'surface.png') })
  const inspectorPanel = panel.locator('[data-inspector-tool]')
  const toolbar = inspectorPanel.locator('summary')
  await toolbar.click()
  const originalTool = inspectorPanel.getByRole('textbox', { name: '검사 도구 원문' })
  assert.deepEqual(JSON.parse(await originalTool.inputValue()), surfaceInspector())
  await saveFile('도구 저장', 'built.inspector.json')
  assert.deepEqual(
    JSON.parse(await readFile(join(output, 'built.inspector.json'), 'utf8')),
    surfaceInspector(),
  )
  await inspectorPanel.getByLabel('검사 도구 파일').setInputFiles(landingFile)
  await toolbar.filter({ hasText: 'Landing' }).waitFor()
  const editedSurface = await panel.locator('.source-report dd').allTextContents()
  assert.deepEqual(editedSurface, [
    surfaceView[0],
    surfaceView[1],
    ...surfaceView.slice(3, -1),
    '0.125 미터',
  ])
  assert.equal(await originalTool.inputValue(), landingText)
  await saveFile('도구 저장', 'unedited.inspector.yaml')
  assert.equal(await readFile(join(output, 'unedited.inspector.yaml'), 'utf8'), landingWindows)
  const selectedToolText = () =>
    originalTool.evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd))
  await button('radius 이전 정의').click()
  assert.match(await selectedToolText(), /표본 반경/)
  await button('radius 교체 위치').click()
  assert.match(await selectedToolText(), /발판 간격/)
  await page.screenshot({ path: join(output, 'tool.png') })
  if (!app) {
    const previous = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 790 })
    await button('radius 이전 정의').click()
    assert.match(await selectedToolText(), /표본 반경/)
    assert.equal(await inspectorPanel.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), true)
    await page.waitForFunction(
      () => {
        const area = document.querySelector('[data-inspector-tool] textarea')
        const box = area?.closest('.readout-report')?.getBoundingClientRect()
        const bounds = area?.getBoundingClientRect()
        return box && bounds && bounds.top >= box.top - 1 && bounds.bottom <= box.bottom + 1
      },
      undefined,
      { timeout: 2000 },
    )
    await page.screenshot({ path: join(output, 'tool-narrow.png') })
    await page.setViewportSize(previous)
  }
  await originalTool.fill(landingText.replaceAll('    - value', '    - wrong'))
  assert.notEqual(await originalTool.inputValue(), landingText)
  await originalTool.press('Control+Enter')
  await inspectorPanel.getByRole('alert').filter({ hasText: 'inspector.missing' }).waitFor()
  await button('오류 위치').click()
  assert.equal(await selectedToolText(), 'wrong')
  assert.deepEqual(await panel.locator('.source-report dd').allTextContents(), editedSurface)
  assert.equal(await editor.inputValue(), inclineText)
  await originalTool.fill(landingText.replace('미터', 'm'))
  await button('도구 적용').click()
  await panel.locator('.source-report dd').filter({ hasText: '0.125 m' }).waitFor()
  await saveFile('도구 저장', 'applied.inspector.yaml')
  assert.equal(
    await readFile(join(output, 'applied.inspector.yaml'), 'utf8'),
    landingText.replace('미터', 'm'),
  )
  await start.click()
  await report.filter({ hasText: '검사 통과' }).waitFor()
  await toolbar.filter({ hasText: 'Landing' }).waitFor()
  assert.equal((await panel.locator('.source-report dd').allTextContents()).length, 8)
  await toolbar.click()
  await button('기본값 복원').click()
  assert.deepEqual(await panel.locator('.source-report dd').allTextContents(), surfaceView)
  await toolbar.click()
  const stationPreview = await summary(stationFile, stationText)
  assert.deepEqual(stationPreview, ['단위 계산', '1.5 °C'])
  await page.screenshot({ path: join(output, 'station.png') })
  const positionPreview = await summary(surveyFile, surveyText)
  assert.deepEqual(positionPreview, [
    '신호 연결',
    '1',
    '1',
    '0.5초',
    '3',
    '1',
    '0',
    '0',
    'Gauge.air · 1.5 °C',
  ])
  await page.screenshot({ path: join(output, 'lookup.png') })
  const signalPreview = await summary(wiringFile, wiringText)
  assert.deepEqual(signalPreview, [
    '신호 연결',
    '1',
    '1',
    '0.5초',
    '3',
    '2',
    '30',
    '0',
    'Body.gravity · 11 m/s²',
  ])
  await page.screenshot({ path: join(output, 'gravity.png') })
  const meterPreview = await summary(meterFile, meterText)
  assert.deepEqual(meterPreview, [
    '음량계',
    'recording',
    '1초에 2회',
    'RMS',
    '0.5초',
    '1',
    '1',
    '0',
    '0',
    'Music.amplitude · 0 (정규화)',
  ])
  assert.match(await panel.innerText(), /초깃값 · 소리 입력 없음/)
  await page.screenshot({ path: join(output, 'meter.png') })
  const motionPreview = await summary(motionFile, motionText)
  assert.deepEqual(motionPreview.slice(0, -1), [
    '수직 운동',
    'physics',
    '1초에 60회',
    '0.5초',
    '1',
    '1',
    '0',
    '0',
  ])
  const motionValues = await panel.locator('[data-signal]').allTextContents()
  assert.deepEqual(motionValues, [
    'Stone.height · 99.5 m',
    'Stone.velocity · -2 m/s',
    'Stone.gravity · 4 m/s²',
  ])
  await page.screenshot({ path: join(output, 'motion.png') })
  const contactPreview = await summary(contactFile, contactText)
  assert.deepEqual(contactPreview.slice(0, -1), [
    '수직 운동',
    'physics',
    '1초에 60회',
    '0.5초',
    '1',
    '1',
    '1',
    '0',
  ])
  const contactValues = await panel.locator('[data-signal]').allTextContents()
  assert.deepEqual(contactValues, [
    'Stone.height · 99.5 m',
    'Stone.velocity · 0 m/s',
    'Stone.gravity · 4 m/s²',
    'Stone.floor · 99.5 m',
    'Stone.grounded · 1 (정규화)',
  ])
  await page.screenshot({ path: join(output, 'landing.png') })
  const storyPreview = await summary(storyFile, storyText)
  assert.deepEqual(storyPreview, [
    '시나리오',
    '1',
    '1',
    '0.5초',
    '3',
    '3',
    '0',
    '0',
    'Stone.gravity · 11 m/s²',
  ])
  await page.screenshot({ path: join(output, 'scenario.png') })
  const coastPreview = await summary(join(output, 'coast.streaming.yaml'), coastText)
  assert.deepEqual(coastPreview, [
    '구역 선언',
    '3',
    '2',
    '1',
    'far · mountain',
    '0.5초',
    '2',
    '3',
    '1',
    '0',
  ])
  await page.screenshot({ path: join(output, 'coast.png') })
  const studyPreview = await summary(studyFile, studyText)
  assert.deepEqual(studyPreview, ['반복 실험', '2', '1', '0.5초', '1', '2', '2', '0'])
  await page.screenshot({ path: join(output, 'trials.png') })
  await time.fill('1')
  await start.click()
  await panel.locator('[data-diagnostic]').first().waitFor()
  assert.deepEqual(JSON.parse(await select(0)), study.runs[1].recording.inputs[0])
  assert.match(await panel.innerText(), /trial.unhandled/)
  assert.equal(JSON.parse(await select(1)).code, 'key.missing')
  assert.equal(JSON.parse(await select(2)).code, 'dock.closed')
  await page.screenshot({ path: join(output, 'trial-cause.png') })
  const selected = []
  for (const [i, [name]] of samples.entries()) {
    await mainFile.setInputFiles(join(output, name))
    await page.waitForFunction(
      (text) => document.querySelector('dialog textarea')?.value === text,
      samples[i][1],
    )
    await start.click()
    await panel.locator('[data-diagnostic]').first().waitFor()
    assert.equal(await panel.locator('[data-diagnostic]').count(), references[i].length)
    for (const [n, expected] of references[i].entries()) {
      const row = panel.locator('[data-diagnostic]').nth(n)
      assert.ok((await row.innerText()).includes(expected.code))
      assert.ok((await row.innerText()).includes(expected.line + '행 ' + expected.column + '열'))
      const range = await select(n)
      assert.equal(range, expected.selection)
      const marker = await editor.evaluate((area) => {
        const row = document.querySelector('dialog .marked')
        const { lineHeight, paddingTop } = getComputedStyle(area)
        const line = area.value.slice(0, area.selectionStart).split('\n').length
        const start =
          area.getBoundingClientRect().top +
          parseFloat(paddingTop) +
          parseFloat(lineHeight) * (line - 1) -
          area.scrollTop
        return {
          line: Number(row.textContent),
          difference: Math.abs(row.getBoundingClientRect().top - start),
        }
      })
      assert.equal(marker.line, expected.line)
      assert.ok(marker.difference < 1, JSON.stringify(marker))
      selected.push({ ...expected, selection: range })
    }
    if (name === 'checkout.game.yaml') {
      const summary = panel.locator('[data-reference-access="write"]')
      assert.equal(await summary.count(), 1)
      assert.match(await summary.innerText(), /쓰기.*개체 3개/)
      const missing = await summary.locator('[data-reference-reason="missing"]').innerText()
      const locked = await summary.locator('[data-reference-reason="readOnly"]').innerText()
      assert.match(missing, /Bea 외 1개/)
      assert.match(missing, /Empty.coins/)
      assert.match(locked, /Cole/)
      assert.match(locked, /View.coins/)
      assert.match(locked, /읽기 전용/)
      assert.equal(await select(0), 'coins')
      const address = panel.locator('[data-diagnostic]').first().locator('code')
      assert.equal(await address.textContent(), 'systems[0].rules[0].effects[0].target.component')
      if (!app) {
        const previous = page.viewportSize()
        await page.setViewportSize({ width: 390, height: 790 })
        await summary.scrollIntoViewIfNeeded()
        assert.ok(await summary.evaluate((n) => n.scrollWidth <= n.clientWidth + 1))
        assert.ok(await address.evaluate((n) => n.scrollWidth <= n.clientWidth + 1))
        await page.screenshot({ path: join(output, 'checkout-narrow.png') })
        await page.setViewportSize(previous)
        await select(0)
      }
    }
    await page.screenshot({ path: join(output, name + '.png') })
  }
  const crowded = JSON.stringify(
    {
      version: 1,
      systems: [],
      entities: Array.from({ length: 3 }, (_, i) => ({
        kind: 'entity',
        id: 'Group' + i,
        components: Array.from({ length: 81 }, (_, j) => i * 81 + j),
        rules: [],
      })),
    },
    null,
    2,
  )
  await editor.fill(crowded)
  await start.click()
  await report.filter({ hasText: '문제 243건' }).waitFor()
  const omitted = await panel.locator('[data-omitted]').innerText()
  assert.match(omitted, /200건.*43건/)
  assert.equal(await panel.locator('[data-diagnostic]').count(), 200)
  await page.screenshot({ path: join(output, 'truncation.png') })
  assert.equal(await select(199), '199')
  // Editing discards stale locations. Ctrl/Cmd+Enter checks a fresh worker.
  const fixed = duplicate.replace('Scout, heat: 65', 'Porter, heat: 65')
  await editor.fill(fixed)
  assert.equal(await panel.locator('[data-diagnostic]').count(), 0)
  await panel.getByRole('combobox', { name: '선언 형식' }).selectOption('yaml')
  await editor.press('Control+Enter')
  await report.filter({ hasText: '검사 통과' }).waitFor()
  assert.match(await panel.innerText(), /엔티티\s*2/)
  await saveFile('사본 저장', 'fixed.yaml')
  assert.equal(await readFile(join(output, 'fixed.yaml'), 'utf8'), fixed)
  await page.screenshot({ path: join(output, 'fixed.png') })
  await editor.press('End')
  await editor.press('Space')
  await page.keyboard.type('h')
  assert.ok(await panel.isVisible())
  await editor.fill('speed: 4\nspeed: 6')
  await start.click()
  await report.filter({ hasText: '문제' }).waitFor()
  assert.equal(await select(0), 'speed')
  const show = async (expected) =>
    page.waitForFunction(
      (text) => document.querySelector('dialog textarea')?.value === text,
      expected.replaceAll('\r\n', '\n'),
    )
  const assertSource = async (result, text) => {
    await report.filter({ hasText: '문제' }).waitFor()
    const ranges = []
    for (const [index, entry] of result.locations.entries()) {
      const range = await select(index)
      assert.equal(range, text.slice(entry.start.offset, entry.end.offset).replaceAll('\r\n', '\n'))
      const row = panel.locator('[data-diagnostic]').nth(index)
      assert.ok((await row.innerText()).includes(entry.code))
      assert.ok((await row.innerText()).includes(entry.start.line + '행 ' + entry.start.column + '열'))
      ranges.push(range)
    }
    return ranges
  }
  const mainTab = panel.getByRole('button', { name: '게임 원문' })
  const selectionTab = panel.getByRole('button', { name: '플러그인 원문' })
  await mainFile.setInputFiles(join(output, 'orchard.scenario.yaml'))
  await show(orchard)
  await time.fill('3')
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    button('플러그인 연결').click(),
  ])
  await chooser.setFiles({
    name: 'orchard.plugins.yaml',
    mimeType: 'text/yaml',
    buffer: Buffer.from(missing),
  })
  await show(missing)
  await mainTab.click()
  await show(orchard)
  await start.click()
  const missingRanges = await assertSource(unlinked, missing)
  assert.match(await panel.locator('.source-report').innerText(), /genre\.unknown@1/)
  await show(missing)
  assert.equal(await selectionTab.getAttribute('aria-pressed'), 'true')
  await page.screenshot({ path: join(output, 'missing.png') })
  await editor.fill(selection)
  await mainTab.click()
  await editor.fill(tooMany)
  await selectionTab.click()
  await start.click()
  const rejected = await assertSource(failed, tooMany)
  assert.equal(rejected[1], '20')
  assert.equal(await report.innerText(), '문제 1건 · 원인 1건')
  assert.match(await panel.locator('.source-report').innerText(), /최대 15그루/)
  await show(tooMany)
  assert.equal(await mainTab.getAttribute('aria-pressed'), 'true')
  await page.screenshot({ path: join(output, 'rejected.png') })
  await editor.fill(orchard)
  await start.click()
  await report.filter({ hasText: '검사 통과' }).waitFor()
  const packages = await panel.locator('[data-plugin]').allTextContents()
  assert.deepEqual(packages, ['simulation.forest@1', 'gameplay.harvest@1', 'genre.orchard@1'])
  assert.match(await panel.innerText(), /출력\s*2/)
  await page.screenshot({ path: join(output, 'orchard.png') })
  if (!app) {
    const previous = page.viewportSize()
    for (const width of [830, 686, 390]) {
      await page.setViewportSize({ width, height: 760 })
      const overflow = await panel.evaluate((el) =>
        [
          el,
          ...el.querySelectorAll(
            '.source-controls,.source-tabs,.source-top,.source-report dl,.source-body',
          ),
        ]
          .map((row) => [row.className, row.scrollWidth - row.clientWidth])
          .filter(([, extra]) => extra > 1),
      )
      if (width === 390 || overflow.length) await page.screenshot({ path: join(output, 'narrow.png') })
      assert.deepEqual(overflow, [], 'Viewport ' + width + ': ' + JSON.stringify(overflow))
    }
    await page.setViewportSize(previous)
  }
  await selectionTab.click()
  await button('플러그인 연결 해제').click()
  await show(orchard)
  assert.equal(await panel.locator('[data-plugin]').count(), 0)
  await start.click()
  await report.filter({ hasText: '문제' }).waitFor()
  assert.equal(await select(0), 'grove')
  assert.equal(await selectionTab.count(), 0)
  const gameplay = await checkGameplay({
    page,
    panel,
    editor,
    time,
    output,
    mainFile,
    mainTab,
    selectionTab,
    show,
    start,
    report,
    assertSource,
    files: gameplayFiles,
  })
  const plugins = { missingRanges, rejected, packages, gameplay }
  await editor.fill(fixed)
  // The worker can finish before a second Playwright round trip on a busy GPU.
  // Cancel in the same task, after React's discrete update and before delivery.
  const stopping = await start.evaluate(async (run) => {
    run.click()
    await Promise.resolve()
    const stop = document.querySelector('dialog .source-run')
    const action = stop?.textContent.trim()
    stop?.click()
    return { action, replaced: run !== stop }
  })
  assert.deepEqual(stopping, { action: '검사 중지', replaced: true })
  await report.filter({ hasText: '중지' }).waitFor()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await button('월드 선택').innerText(), current)
  await opener.click()
  assert.deepEqual(JSON.parse(await editor.inputValue()), original)
  await start.click()
  await button('검사 닫기').click()
  await panel.waitFor({ state: 'hidden' })
  assert.ok(started >= 5, 'Check the real worker lifecycle')
  for (let i = 0; workers.size && i < 100; i++) await page.waitForTimeout(30)
  assert.equal(workers.size, 0)
  assert.deepEqual(errors, [])
  await writeFile(
    join(output, 'result.json'),
    JSON.stringify(
      {
        current,
        preview,
        roomPreview,
        coastPreview,
        studyPreview,
        selected,
        calculated,
        controller,
        audioGraph,
        mix,
        bursts,
        trackPreview,
        clipPreview,
        restJoints,
        rigView,
        reachView,
        slopeView,
        mapPreview,
        surfaceView,
        editedSurface,
        stationPreview,
        positionPreview,
        signalPreview,
        meterPreview,
        motionPreview,
        motionValues,
        contactValues,
        storyPreview,
        plugins,
        started,
        workers: workers.size,
        omitted,
        errors,
      },
      null,
      2,
    ),
  )
  console.log(
    'PASS Studio source selection and CLI parity',
    current,
    selected.map((s) => s.code).join(','),
    workers.size,
    'workers left',
  )
}
if (process.env.ASAR) {
  const app = await launch([process.env.ASAR, '--world=01-boreal.json'])
  try {
    await check(await app.firstWindow(), app)
  } finally {
    await app.close()
  }
} else
  await browserTest(async (browser, url) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, acceptDownloads: true })
    await page.goto(
      url + '/examples/studio/index.html?world=01-boreal.json' + (process.env.GL ? '&gl' : ''),
    )
    await check(page)
  })
