import * as sc from '../packages/engine/src/scene/index.ts'
import { kernelExamples } from './semantic-kernel-schemas.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { z } from 'zod'
import { model, mirrorX, translate, cone } from '../packages/engine/src/modeling/index.ts'
import {
  defineFeature,
  library,
  entity,
  component,
  game,
  gameTime,
  gameTick,
  reason,
  detail,
  recover,
  onError,
  reported,
  local,
  withValue,
  sequence,
  wait,
  ensure,
  atLeast,
  add,
  reject as refuse,
  fail,
  compileGame,
  when,
  deadline,
  decreased,
  emit,
  event,
  targeted,
  payload,
  derive,
  ref,
  frequency,
  seconds,
  issue,
} from '../packages/engine/src/composition/index.ts'
import {
  channel,
  clip,
  blendAt,
  blendTree,
  compileBlendTree,
  playhead as makePlayhead,
  marker,
  playWhen,
  seekWhen,
  compilePlayhead,
  joint,
  offset,
  turn,
  slide,
  drive,
  skeleton,
  rig,
  constrain,
  reach,
  footIK,
  twoBone,
  track,
  keyframe,
  pingPong,
  sampleTrack,
  smoothStep,
} from '../packages/engine/src/animation/index.ts'
import { clock, instant, rate } from '../packages/engine/src/chrono/index.ts'
import { compileMotion, floorAt, verticalBody, withFloor } from '../packages/engine/src/domains/index.ts'
import {
  axis,
  lattice,
  scalarField,
  space,
  point,
  sample,
  surface as terrainSurface,
} from '../packages/engine/src/field/index.ts'
import { expectValue, intent, evaluateIntent } from '../packages/engine/src/intent/index.ts'
import { compileScenario, scenario } from '../packages/engine/src/scenario.ts'
import {
  animate,
  atTick,
  blend,
  bind,
  cadence,
  clamp,
  inlet,
  lookup,
  reframe,
  signal,
  signals,
  wire,
  compileSignals,
} from '../packages/engine/src/signals/index.ts'
import {
  inspector,
  surfaceInspector,
  readout,
  removeReadout,
  replaceReadout,
  valueAt,
} from '../packages/engine/src/inspection/index.ts'
import {
  impactVfx,
  vfx,
  vfxSequence,
  burstAt,
  sparks,
  removeLayer,
  replaceLayer,
  emission,
} from '../packages/engine/src/vfx/index.ts'
import {
  controller,
  enclosure,
  block,
  post,
  obstacles,
  replaceObstacle,
  removeObstacle,
  slide as slideAlong,
} from '../packages/engine/src/physics/index.ts'
import {
  audioGraph,
  bus,
  speaker,
  mix,
  looping,
  control,
  lowpass,
  pan,
  gain,
  replaceBus,
  music,
  stem,
  onOutput,
  crossfade,
  replaceRoute,
  soundtrack,
} from '../packages/engine/src/audio/index.ts'
import { range, quantity } from '../packages/engine/src/units/index.ts'
import {
  standardSchemas,
  schemaAlias,
  schemaSet,
  useSchema,
  removeSchema,
  replaceSchema,
} from '../packages/engine/src/schemas/index.ts'
import { testingExamples } from './testing-schemas.mjs'
import { contextExamples } from './context-schemas.mjs'
import { metricExamples } from './metrics-schemas.mjs'
import { worldExamples } from './multi-world-schemas.mjs'

import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
const cases = []
function accept(schema, input, label = 'portable') {
  cases.push({ schema, input, label, valid: true })
}
function reject(schema, input, label, mutate) {
  const invalid = structuredClone(input)
  mutate(invalid)
  cases.push({ schema, input: invalid, label, valid: false })
}

const sampleProject = castellaProject()
const giraffe = JSON.parse(sampleProject.files.find((f) => f.path === sampleProject.entry).text)
accept('modelProject', giraffe, 'morph inputs and animation in a single project')
const { presentation: display, ...staticProject } = giraffe
accept('modelProject', staticProject, 'original v1 model without presentation')
reject('modelProject', giraffe, 'unknown animation schema version', (p) => {
  p.presentation.version = 2
})
reject('modelProject', giraffe, 'invalid reference', (p) => {
  p.presentation.outputs.width = { from: 'broken' }
})
reject('modelProject', giraffe, 'reserved input binding', (p) => {
  p.inputs.tick = p.inputs.widthPct
})
contextExamples(accept, reject)
metricExamples(accept, reject)
{
  const { project, inputs } = JSON.parse(
    await readFile('docs/features/execution-policy/03/baseline/serial.json', 'utf8'),
  )
  project.executionPolicy = {
    kind: 'execution.policy',
    version: 1,
    rules: [{ op: 'reserve', count: 1 }, { op: 'adaptive' }, { op: 'balance' }],
  }
  accept('runtime', project, 'CPU policy data')
  reject('runtime', project, 'unrecognized worker field', (value) => {
    value.executionPolicy.maxWorkers = 3
  })
  accept('executionBatchRequest', inputs, 'closed batch')
  reject('executionBatchRequest', inputs, 'external input', (rows) => {
    rows[0].inputs.push(1)
  })
}
await worldExamples(accept, reject)

// The second axis is itself a lookup. Each exported schema has a different
// root, so a misplaced recursive reference can silently validate the wrong type.
const hill = space('Hill', 'm')
const map = lattice(hill, axis(0, 4, 2), axis(0, 4, 2))
const height = scalarField(map, 'm', [0, 2, 2, 4])
const wind = scalarField(map, 'm/s', [10, 10, 14, 14])
const actor = skeleton(
  space('Actor', 'm'),
  joint('Chest', null, slide('z', drive('forward', 'm'))),
  joint('Arm', 'Chest', offset('m', 0.2, 1.4, 0), turn([1, 0, 0], drive('swing', 'deg'))),
  joint('Hand', 'Arm', offset('m', 0, -0.6, 0), turn('z', quantity('rad', 0))),
)
accept('skeleton', actor, 'named hierarchy with typed channel slots and fixed transforms')
reject('skeleton', actor, 'a root must declare null parent', (doc) => {
  delete doc.joints[0].parent
})
reject('skeleton', actor, 'three axis coordinates are required', (doc) => {
  doc.joints[1].steps[1].axis.pop()
})
reject('skeleton', actor, 'unknown motion input unit', (doc) => {
  doc.joints[0].steps[0].value.unit = 'watts'
})
reject('skeleton', actor, 'rotation inputs require an angular unit', (doc) => {
  doc.joints[1].steps[1].value.unit = 'm'
})
reject('skeleton', actor, 'linear inputs require a length unit', (doc) => {
  doc.joints[0].steps[0].value.unit = 'rad'
})
reject('skeleton', actor, 'a rotation cannot reference a transform', (doc) => {
  doc.joints[1].steps[1].value = doc.joints[2].steps[0]
})
reject('skeleton', actor, 'unknown transform', (doc) => {
  doc.joints[1].steps[1].kind = 'resize'
})
const timer = game(entity('Meter', derive('seconds', gameTime())))
accept('game', timer, 'simulation clock')
const addressed = game(entity('Bell', when(targeted(event('press')), emit('ring'))))
accept('game', addressed, 'an input must bind one recipient')
reject('game', addressed, 'unknown event target policy', (doc) => {
  doc.entities[0].rules[0].trigger.target = 'random'
})
const cost = reason(
  'grain.low',
  detail('available', ref('grain')),
  detail('required', add(payload(), 1)),
)
const bakery = game(
  entity(
    'Bakery',
    component('grain', 2),
    when(event('bake'), ensure(atLeast(ref('grain'), add(payload(), 1)), cost)),
    when(event('close'), refuse(cost)),
    when(event('burn'), fail(cost)),
    when(
      event('check'),
      recover(refuse(cost), onError(cost, emit('stock', reported('available', reported('prior', 0))))),
    ),
  ),
)
accept('game', bakery, 'failure data uses ordinary field expressions')
const kitchen = compileGame(bakery).create()
const shortage = kitchen.trySend('bake', 3)
assert.equal(shortage.ok, false)
assert.deepEqual(shortage.error.context.details, { available: 2, required: 4 })
accept('error', shortage.error, 'a rejection with snapshot values')
accept('snapshot', kitchen.snapshot(), 'explanations survive serialization')
assert.equal(kitchen.send('check')[0].value, 2)
kitchen.dispose()
const detailsAt = (doc, i = 0) => doc.entities[0].rules[i].effects[0].details
reject('game', bakery, 'empty detail list', (doc) => {
  detailsAt(doc).length = 0
})
reject('game', bakery, 'the observation count exceeds the detail budget', (doc) => {
  const details = detailsAt(doc, 2)
  while (details.length < 33) details.push({ id: 'sample' + details.length, value: 0 })
})
reject('game', bakery, 'empty detail key', (doc) => {
  detailsAt(doc, 1)[0].id = ''
})
reject('game', bakery, 'a side effect is not an observation', (doc) => {
  detailsAt(doc)[1].value = emit('leak')
})
reject('game', bakery, 'wrong nested operand', (doc) => {
  detailsAt(doc, 2)[1].value.right = 'one'
})
const observed = (doc) => doc.entities[0].rules[3].effects[0].handlers[0].effects[0].value
reject('game', bakery, 'unknown reported key syntax', (doc) => {
  observed(doc).id = 'context.tick'
})
reject('game', bakery, 'a fallback cannot run effects', (doc) => {
  observed(doc).fallback = emit('leak')
})
reject('game', bakery, 'a reported value cannot traverse causes', (doc) => {
  observed(doc).cause = true
})
const batchSize = local('batchSize')
const pack = withValue(batchSize, ref('grain'), sequence(wait(seconds(1)), emit('batch', batchSize)))
const mill = game(entity('Mill', component('grain', 4), when(event('pack'), pack)))
accept('game', mill, 'a lexical value shared after a wait')
const milling = compileGame(mill).create()
milling.send('pack')
const order = milling.snapshot()
accept('snapshot', order, 'suspended value stored by declaration path')
reject('snapshot', order, 'binding must contain a number', (doc) => {
  doc.flow.nodes.find((node) => node.kind === 'binding').value = '4'
})
reject('game', mill, 'a binding needs an identifier', (doc) => {
  delete doc.entities[0].rules[0].effects[0].id
})
reject('game', mill, 'a binding initializer is an expression', (doc) => {
  doc.entities[0].rules[0].effects[0].value = emit('reenter')
})
reject('game', mill, 'a local cannot address a component path', (doc) => {
  doc.entities[0].rules[0].effects[0].effects[0].effects[1].value.id = 'Mill.grain'
})
milling.dispose()
const integerClock = game(entity('Watch', derive('elapsed', gameTick())))
const bell = game(entity('Bell', component('ringAt', 15), when(deadline(ref('ringAt')), emit('ring'))))
accept('game', bell, 'one replaceable absolute deadline')
const damage = game(
  entity(
    'Hull',
    component('strength', 5),
    when(decreased(ref('strength')), emit('hurt', payload('before'))),
  ),
)
accept('game', damage, 'directional effective value change')
reject('game', damage, 'invalid change direction', (doc) => {
  doc.entities[0].rules[0].trigger.direction = 'always'
})
reject('game', damage, 'continuous change expression', (doc) => {
  doc.entities[0].rules[0].trigger.source = gameTick()
})
reject('game', bell, 'a deadline must refer to a discrete location', (doc) => {
  doc.entities[0].rules[0].trigger.tick = gameTick()
})
accept('game', integerClock, 'integer simulation clock')
reject('game', integerClock, 'tick cannot carry a second clock', (data) => {
  data.entities[0].components[0].value.tick = 1
})
reject('game', timer, 'clock payload', (data) => {
  data.entities[0].components[0].value.time = 5
})
const cursor = makePlayhead('Studio', playWhen(event('start')), seekWhen(event('position'), payload()))
accept('playhead', cursor, 'event-controlled clock')
reject('playhead', cursor, 'missing position', (doc) => {
  delete doc.controls[1].seconds
})
reject('playhead', cursor, 'event name is a string', (doc) => {
  doc.controls[0].trigger.name = 2
})
accept('game', game(compilePlayhead(cursor).entity), 'lowered clock with output ports')
const strike = makePlayhead(cursor, marker(seconds(0.25), emit('note', gameTick())))
accept('playhead', strike, 'a timed marker with a clock read')
accept('game', game(compilePlayhead(strike).entity), 'marker lowered to a discrete deadline')
reject('playhead', strike, 'a marker cannot be empty', (doc) => {
  doc.markers[0].effects = []
})
reject('playhead', strike, 'a marker effect is a command', (doc) => {
  doc.markers[0].effects[0] = gameTick()
})
const gauge = ref('Gauge', 'speed')
const body = entity('Gauge', component('east', 3), component('south', 1), component('speed', 0))
const x = signal(ref('Gauge', 'east'), range('m', 0, 4), 'locate', 'Hill')
const zed = signal(ref('Gauge', 'south'), range('m', 0, 4), 'locate', 'Hill')
const atHeight = reframe(lookup(height, x, zed), 'scalar', 'Hill', quantity('m', 0))
const tick = cadence('read', frequency(2))
const curve = pingPong(
  track(
    'm',
    keyframe(seconds(0), sample(height, point(hill, 3, 1)), smoothStep()),
    keyframe(seconds(2), quantity('m', 5)),
  ),
)
accept('track', curve, 'animated altitude')
const animation = clip(channel('altitude', curve))
accept('clip', animation, 'motion clip')
reject('clip', animation, 'missing channel id', (data) => {
  delete data.channels[0].id
})
reject('clip', animation, 'invalid keyframe kind in clip', (data) => {
  data.channels[0].track.keys[0].kind = 'time'
})
const playhead = signal(ref('Meter', 'seconds'), range('s', 0, 30), 'simulation')
const dialTurn = track(
  'deg',
  keyframe(seconds(0), quantity('deg', 0)),
  keyframe(seconds(1), quantity('deg', 90)),
)
const gesture = clip(channel('swing', dialTurn), channel('forward', curve))
const performanceRig = rig(
  actor,
  blendTree('m/s', blendAt(quantity('m/s', 0), gesture), blendAt(quantity('m/s', 3), gesture)),
)
const reachRig = constrain(
  rig(skeleton(actor, joint('Sign', null, offset('m', 1, 1, 0))), performanceRig.motion),
  reach(twoBone('Chest', 'Arm', 'Hand', [1, 0, 1]), 'Sign', 'clamp'),
)
const ramp = terrainSurface(
  scalarField(lattice(actor.space, axis(-2, 2, 2), axis(-2, 2, 2)), 'm', [0, 1, 0, 1]),
  quantity('m', 0.1),
)
const placing = constrain(
  rig(reachRig.skeleton, reachRig.motion),
  footIK(reachRig.constraints[0], ramp, drive('forward', 'm')),
)
accept('rig', placing, 'surface projection and alignment with a driven clearance')
reject('rig', placing, 'unknown alignment mode', (doc) => {
  doc.constraints[0].projection.alignment.kind = 'alignToScreen'
})
reject('rig', placing, 'absent surface radius', (doc) => {
  delete doc.constraints[0].projection.surface.radius
})
reject('rig', placing, 'invalid clearance drive unit', (doc) => {
  doc.constraints[0].projection.clearance.unit = 'deg'
})
reject('rig', placing, 'no implicit offset', (doc) => {
  delete doc.constraints[0].projection.clearance
})
accept('rig', reachRig, 'linked chain with an explicit bend direction and outside policy')
reject('rig', reachRig, 'missing bend direction', (doc) => {
  delete doc.constraints[0].chain.pole
})
reject('rig', reachRig, 'invalid bend direction', (doc) => {
  doc.constraints[0].chain.pole = 'spin'
})
reject('rig', reachRig, 'invalid reach policy', (doc) => {
  doc.constraints[0].outside = 'stretch'
})
reject('rig', reachRig, 'target is a reference', (doc) => {
  doc.constraints[0].target = 42
})
reject('rig', reachRig, 'unexpected constraint kind', (doc) => {
  doc.constraints[0].kind = 'slide'
})
reject('rig', reachRig, 'empty constraint sequence', (doc) => {
  doc.constraints = []
})
accept('rig', rig(actor, gesture), 'skeleton animated by a clip')
accept('rig', performanceRig, 'skeleton animated by a blend tree')
reject('rig', performanceRig, 'missing motion source', (doc) => {
  delete doc.motion
})
reject('rig', performanceRig, 'a whole rig cannot stand in for a clip', (doc) => {
  doc.motion.stops[1].clip = rig(actor, gesture)
})
reject('rig', performanceRig, 'malformed joint inside a rig', (doc) => {
  doc.skeleton.joints[0].steps[0].axis = 'w'
})
const dial = [
  {
    kind: 'panel',
    id: 'HUD',
    children: [
      {
        kind: 'icon',
        id: 'needle',
        path: 'M12 2V20',
        rotation: animate(dialTurn, playhead),
        motion: 'essential',
      },
      { kind: 'icon', path: 'M12 2V20', rotation: quantity('rad', 1) },
    ],
  },
]
accept('ui', dial, 'typed animation track and fixed angle')
reject('ui', dial, 'rotation needs units', (d) => {
  d[0].children[1].rotation = 42
})
reject('ui', dial, 'screen angle is not a length', (d) => {
  d[0].children[1].rotation.unit = 'm'
})
reject('ui', dial, 'untyped clock', (d) => {
  delete d[0].children[0].rotation.source.range
})
reject('ui', dial, 'foreign animation ease', (d) => {
  d[0].children[0].rotation.steps[0].track.keys[0].ease.kind = 'unknown'
})
const lift = signals(
  'Lift',
  game(timer.entities, entity('Cabin', component('height', 0))),
  bind(inlet(ref('Cabin', 'height'), range('m', 0, 5), tick), atTick(tick, animate(curve, playhead))),
)
accept('signals', lift, 'clock-driven track')
const level = signal(ref('Control', 'amount'), range(0, 1), 'simulation')
const cycle = blendTree(
  'normalized',
  blendAt(quantity('normalized', 0), animation),
  blendAt(quantity('normalized', 1), animation),
)
accept('blendTree', cycle, 'speed-dependent altitude')
reject('blendTree', cycle, 'missing axis value', (data) => {
  delete data.stops[1].at.value
})
reject('blendTree', cycle, 'nested clip with no track', (data) => {
  delete data.stops[0].clip.channels[0].track
})
const driven = compileBlendTree(cycle).signals(playhead, level)
const mounted = signals(
  'Motion',
  game(timer.entities, entity('Control', component('amount', 0.5), component('y', 0))),
  bind(inlet(ref('Control', 'y'), range('m', 0, 5), tick), atTick(tick, driven.altitude)),
)
accept('signals', mounted, 'single projected blend channel')
reject('signals', mounted, 'invalid nested key in projected channel', (data) => {
  delete data.bindings[0].signal.steps[0].channel.stops[1].track.keys[0].value.at
})
reject('signals', mounted, 'driver requires a source', (data) => {
  delete data.bindings[0].signal.steps[0].driver.source
})
const varied = blend(animate(curve, playhead), animate(curve, playhead), clamp(level, range(0.25, 0.75)))
const modulated = signals(
  'Mixer',
  game(timer.entities, entity('Control', component('amount', 0.5), component('y', 0))),
  bind(inlet(ref('Control', 'y'), range('m', 0, 5), tick), atTick(tick, varied)),
)
accept('signals', modulated, 'parallel tracks and bounded mix')
reject('signals', modulated, 'weight is not a signal', (data) => {
  data.bindings[0].signal.steps[1].weight = 1
})
reject('signals', modulated, 'missing nested limits', (data) => {
  delete data.bindings[0].signal.steps[1].weight.steps[0].limits
})
reject('signals', modulated, 'malformed nested track in second input', (data) => {
  delete data.bindings[0].signal.steps[1].other.steps[0].track.unit
})
reject('signals', lift, 'bad keyframe inside signal', (data) => {
  data.bindings[0].signal.steps[0].track.keys[1].ease.kind = 'bouncy'
})
reject('signals', lift, 'missing nested track', (data) => {
  delete data.bindings[0].signal.steps[0].track
})
accept('game', game(entity('Wave', derive('height', sampleTrack(curve, gameTime())))), 'tracked value')
reject('track', curve, 'missing value', (doc) => {
  delete doc.keys[0].value
})
reject('track', curve, 'unsafe easing', (doc) => {
  doc.keys[0].ease.kind = 'unknown'
})
reject('track', curve, 'invalid nested quantity', (doc) => {
  doc.keys[0].value.field.unit = 'hours'
})
const surface = withFloor(
  verticalBody('Stone', tick, {
    height: quantity('m', 5),
    gravity: quantity('m/s2', 4),
    accepts: range('m/s2', 0, 10),
  }),
  floorAt(sample(height, point(hill, 3, 1)), range('m', 0, 4), 'impact'),
)
accept('motion', surface, 'sampled floor')
accept('game', game(compileMotion(surface).entity), 'floor constraints')
reject('motion', surface, 'invalid impact id', (data) => {
  data.floor.impact = 'not an id'
})
reject('motion', surface, 'missing nested measurement', (data) => {
  delete data.floor.height
})
reject('motion', surface, 'wrong nested kind', (data) => {
  data.floor.height.kind = 'meter'
})
const link = bind(inlet(gauge, range('m/s', 0, 20), tick), atTick(tick, lookup(wind, x, atHeight)))
const doc = signals('Link', game(body), link)
const config = clock(instant('2026-12-20T00:00:00Z'), rate('1s'))
const features = library({ gauge: defineFeature(z.strictObject({}), () => body) })
const story = scenario({ clock: config }, features.use('gauge', {}), wire('Link', link))
const requirement = intent(story, expectValue(seconds(1), gauge, 12))
const evaluated = evaluateIntent(requirement, { features })
assert.ok(evaluated.ok && evaluated.value.passed, JSON.stringify(evaluated))
const program = compileScenario(story, { features })
const compiled = compileSignals(doc)
assert.deepEqual(compiled.game.ir, program.ir.game)
const run = program.create()
run.advanceTo(1)
assert.equal(run.read(gauge), 12)
accept('clock', config)
const dialect = schemaSet(
  'Deck',
  standardSchemas.ir,
  removeSchema('emission'),
  replaceSchema(schemaAlias('music', useSchema('music', 'music'))),
  schemaAlias('tune', useSchema('music')),
)
accept('schemaSet', dialect, 'nested edition of the registered schema set')
reject('schemaSet', dialect, 'external path cannot name a host binding', (doc) => {
  doc.parts[2].entry.key = '../music'
})
reject('schemaSet', dialect, 'invalid root discriminator', (doc) => {
  doc.parts[2].entry.tags = ['bad id']
})
reject('schemaSet', dialect, 'unknown replacement', (doc) => {
  doc.parts[1].kind = 'edit'
})
reject('schemaSet', dialect, 'computed selector', (doc) => {
  doc.parts[0].parts[0].script = 'run()'
})
const walkway = controller(
  'Visitor',
  hill,
  quantity('m', 0.26),
  slideAlong(3),
  obstacles(
    enclosure('Fence', point(hill, 0, 0), point(hill, 8, 5)),
    obstacles(block('Crate', point(hill, 2, 2), point(hill, 3, 3))),
    post('Rod', point(hill, 6, 2), quantity('m', 0.5)),
  ),
  removeObstacle('Crate'),
  replaceObstacle(block('Rod', point(hill, 6, 2), point(hill, 6, 3))),
)
accept('controller', walkway, 'nested floor with two explicit edits')
reject('controller', walkway, 'unbounded slide', (doc) => {
  doc.response.limit = 33
})
reject('controller', walkway, 'local corner without a frame', (doc) => {
  delete doc.parts[0].parts[1].parts[0].max.space
})
reject('controller', walkway, 'number without a radius unit', (doc) => {
  doc.parts[0].parts[2].radius = 0.5
})
reject('controller', walkway, 'removal cannot be a replacement', (doc) => {
  doc.parts[2].obstacle = removeObstacle('Rod')
})
const fieldMix = audioGraph(
  'Valley',
  audioGraph(
    'Meadow',
    bus(
      'air',
      looping('wind'),
      lowpass(quantity('Hz', 4600), -3),
      pan(0),
      gain(control('wind', range(0, 1), seconds(0.19))),
    ),
    speaker('out', mix('air')),
  ),
  bus('river', looping('water'), gain(0.6)),
  replaceBus(speaker('out', mix('air', 'river'), 0.84, seconds(0.6), seconds(0.11))),
)
accept('audioGraph', fieldMix, 'nested field graph and terminal replacement')
reject('audioGraph', fieldMix, 'asset must be a local key', (doc) => {
  doc.parts[1].input.asset = '../secret.ogg'
})
reject('audioGraph', fieldMix, 'missing input of an edited output', (doc) => {
  doc.parts[2].bus.input.inputs = []
})
reject('audioGraph', fieldMix, 'controls require a time constant in seconds', (doc) => {
  doc.parts[0].parts[0].stages[2].value.tau = -0.19
})
reject('audioGraph', fieldMix, 'unregistered worklet', (doc) => {
  doc.parts[0].parts[0].stages[1].kind = 'script'
})
reject('audioGraph', fieldMix, 'invalid output level', (doc) => {
  doc.parts[2].bus.gain = 2
})
const theme = music(
  'Pass',
  music('Ridge', stem('wind'), stem('water'), onOutput('cross', crossfade('water', seconds(5)))),
  replaceRoute(onOutput('cross', crossfade('water', seconds(2)), 'Ferry')),
)
accept('music', theme, 'music with edited route and explicit source')
reject('music', theme, 'unknown edit operation', (doc) => {
  doc.parts[1].kind = 'play'
})
reject('music', theme, 'invalid nested fade', (doc) => {
  doc.parts[0].parts[2].fade.duration = -1
})
reject('music', theme, 'unknown source field', (doc) => {
  doc.parts[0].parts[0].src = '/tmp/sample.wav'
})
reject('music', theme, 'bad target id', (doc) => {
  doc.parts[1].route.fade.target = 'a b'
})
const crossing = soundtrack(theme, {
  time: 5,
  entity: 'Ferry',
  name: 'cross',
  rule: 'Ferry.1',
  value: 1,
})
accept('soundtrack', crossing, 'output routed to a new mix')
reject('soundtrack', crossing, 'missing source', (doc) => {
  delete doc.outputs[0].entity
})
reject('soundtrack', crossing, 'time outside transport', (doc) => {
  doc.outputs[0].time = 86401
})
reject('soundtrack', crossing, 'non-numeric output', (doc) => {
  doc.outputs[0].value = '1'
})
reject('soundtrack', crossing, 'undeclared binding', (doc) => {
  doc.outputs[0].context = null
})
const burst = vfx('Metal', impactVfx(), removeLayer('dust'), replaceLayer(sparks('sparks', 6)))
accept('vfx', burst, 'composed emitter with two explicit edits')
reject('vfx', burst, 'duration outside the authored clock', (doc) => {
  doc.parts[2].layer.delays = [86400.01]
})
reject('vfx', burst, 'injected field on nested operation', (doc) => {
  doc.parts[0].parts[0].parts[1].fn = 'bad'
})
reject('vfx', burst, 'fractional burst', (doc) => {
  doc.parts[2].layer.motion.count = 2.25
})
reject('vfx', burst, 'invalid nested easing', (doc) => {
  doc.parts[2].layer.appearance.opacity.keys[0].ease.kind = 'unknown'
})
reject('vfx', burst, 'injected paint', (doc) => {
  doc.parts[2].layer.appearance.color = 'url(file://x)'
})
reject('vfx', burst, 'unknown edit kind', (doc) => {
  doc.parts[1].kind = 'execute'
})
const hit = emission(space('Deck', 'm'), [1, 2, 3], [0, 1, 0], 0xffffffff)
const shots = vfxSequence(burst, burstAt(seconds(0.25), hit), burstAt(seconds(0.5), hit))
accept('vfxSequence', shots, 'timed bursts')
reject('vfxSequence', shots, 'invalid burst start', (doc) => {
  doc.bursts[0].at = -1
})
reject('vfxSequence', shots, 'missing clock', (doc) => {
  delete doc.bursts[1].at
})
reject('vfxSequence', shots, 'unexpected device handle', (doc) => {
  doc.bursts[1].input.handle = 8
})
reject('vfxSequence', shots, 'bad effect replacement', (doc) => {
  doc.effect.parts[2].layer.appearance.color = 'orange'
})
accept('emission', hit, 'spatial burst origin and private seed')
reject('emission', hit, 'implicit space conversion', (doc) => {
  doc.space.unit = 'cm'
})
reject('emission', hit, 'short normal', (doc) => {
  doc.normal.pop()
})
reject('emission', hit, 'invalid seed', (doc) => {
  doc.seed++
})
const panel = inspector(
  'Short',
  surfaceInspector(),
  removeReadout('grid'),
  replaceReadout(readout('radius', '발판', valueAt('radius', 'value'))),
)
accept('inspector', panel, 'nested readouts with replacement and removal')
reject('inspector', panel, 'negative array index', (doc) => {
  doc.parts[2].row.content[0].path[0] = -1
})
reject('inspector', panel, 'nested unsupported operation', (doc) => {
  doc.parts[0].parts[0].parts[0].kind = 'evaluate'
})
reject('inspector', panel, 'unknown input to a replacement', (doc) => {
  doc.parts[2].source = 'outside'
})
const pair = model(mirrorX(translate(0.4, 0, 0, cone({ segments: 7 }))))
accept('model', pair, 'reflected pair with nested placement')
reject('model', pair, 'singular scale', (doc) => {
  doc.parts[0].scale[0] = 0
})
reject('model', pair, 'unknown primitive', (doc) => {
  doc.parts[1].parts[0].kind = 'unknown'
})
const vista = sc.scene(
  sc.scene(sc.geometry('pair', pair), sc.material('wood', { shading: 'lambert' })),
  sc.instances('trees', 'pair', 'wood', 80, { position: [0, 2, 0] }),
  sc.camera('eye', { kind: 'orthographic', height: 10 }, { near: 0, far: 80 }),
)
accept('scene', vista, 'shared model in a composed 3D scene')
reject('scene', vista, 'instance capacity must be positive', (doc) => {
  doc.parts[1].capacity = 0
})
reject('scene', vista, 'one camera projection', (doc) => {
  doc.parts[2].projection.fov = 50
})
reject('scene', vista, 'camera angles in radians', (doc) => {
  doc.angle = 'degrees'
})
const canopy = sc.scene(
  sc.shader(
    'gust',
    'wind',
    sc.timeUniform('elapsed'),
    sc.uniform('axis', 1, 0.2),
    sc.textureUniform('mask', 'field'),
  ),
  sc.texture('field'),
  sc.pbr('leaf', { shader: 'gust', metalness: 0, roughness: 0.8, aoMap: 'field' }),
)
accept('scene', canopy, 'program inputs and physical surface')
reject('scene', canopy, 'invalid uniform name', (doc) => {
  doc.parts[0].uniforms[0].name = 'a b'
})
reject('scene', canopy, 'empty vector', (doc) => {
  doc.parts[0].uniforms[1].values = []
})
reject('scene', canopy, 'invalid roughness', (doc) => {
  doc.parts[2].roughness = 1.1
})
reject('scene', canopy, 'unknown shading model', (doc) => {
  doc.parts[2].shading = 'script'
})
accept('field', wind)
const hillProfile = terrainSurface(height, quantity('m', 0.25))
accept('surface', hillProfile, 'surface normal with a physical footprint')
reject('surface', hillProfile, 'missing radius', (doc) => {
  delete doc.radius
})
reject('surface', hillProfile, 'unrelated vertical dimension', (doc) => {
  doc.field = wind
})
reject('surface', hillProfile, 'implicit radius unit', (doc) => {
  doc.radius = 1
})
reject('surface', hillProfile, 'malformed field edge', (doc) => {
  doc.field.edge = 'reflect'
})
accept('game', compiled.game.ir)
accept('scenario', program.ir, 'linked')
accept('snapshot', run.snapshot())
accept('failures', compiled.game.failurePaths().value)
run.dispose()
const bad = issue('signal.outOfRange', {
  kind: 'rejection',
  cause: issue('field.outside', { path: ['z'], context: { value: 5 } }),
})
accept('error', bad)
reject('error', bad, 'unknown inner kind', (doc) => {
  doc.cause.kind = 'unknown'
})
for (const [name, source, group] of [
  ['signals', doc, (data) => data],
  ['scenario', story, (data) => data.wiring],
  ['intent', requirement, (data) => data.source.wiring],
]) {
  accept(name, source, 'nested position')
  const step = (data) => group(data).bindings[0].signal.steps[0]
  reject(name, source, 'missing second axis', (data) => {
    delete step(data).z
  })
  reject(name, source, 'unknown nested unit', (data) => {
    step(data).z.steps[0].z.source.range.unit = 'volts'
  })
  reject(name, source, 'foreign declaration in place of a signal', (data) => {
    step(data).z.steps[0].z = height
  })
  reject(name, source, 'extra field key', (data) => {
    step(data).z.steps[0].field.stray = 1
  })
}
for (const name of (await readdir('examples/studio/worlds'))
  .filter((file) => /^\d+-.+\.json$/.test(file))
  .sort()) {
  accept('world', JSON.parse(await readFile('examples/studio/worlds/' + name, 'utf8')), name)
}
const mapWorld = JSON.parse(await readFile('examples/studio/worlds/00-rime.json', 'utf8'))
mapWorld.projection = { kind: 'orthographic', height: 16 }
accept('world', mapWorld, 'orthographic vertical span in metres')
accept('world', { ...mapWorld, projection: { kind: 'perspective', fov: 60 } }, 'fixed perspective')
reject('world', mapWorld, 'empty vertical span', (w) => {
  w.projection.height = 0
})
reject('world', mapWorld, 'ambiguous projection', (w) => {
  w.projection.fov = 60
})
reject('world', mapWorld, 'flat perspective', (w) => {
  w.projection = { kind: 'perspective', fov: 180 }
})
kernelExamples(accept, reject)
await testingExamples(accept, reject)
const verifier = spawnSync('go', ['run', '-mod=readonly', '../../tests/check-schemas.go'], {
  cwd: 'tools/game-data',
  input: JSON.stringify(cases),
  encoding: 'utf8',
})
if (verifier.error) throw verifier.error
assert.equal(verifier.status, 0, verifier.stderr)
process.stdout.write(verifier.stdout)
