import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  P,
  boost,
  chance,
  compileGame,
  component,
  compose,
  cue,
  derive,
  emit,
  entity,
  event,
  game,
  increment,
  matching,
  multiply,
  override,
  ref,
  related,
  relation,
  rule,
  seconds,
  simulation,
  system,
  when,
  world,
  type Game,
} from '../packages/engine/src/composition'
import { parseWorld, serializeWorld } from '../packages/engine/src/world'
import { evaluate } from '../packages/engine/src/time'
import valley from '../examples/studio/works/08-romsdalen'

const sprint = (value: number) => rule('sprint', when(event('run'), boost('speed', value, seconds(1))))
const scout = entity(
  'Scout',
  component('speed', 2),
  relation('ground', 'Sand'),
  derive('pace', multiply(ref('speed'), related('ground', 'grip'))),
  sprint(1),
  when(event('stop'), emit('rest', ref('pace'))),
)
const desert = game(
  entity('Sand', component('grip', 0.5)),
  entity('Road', component('grip', 1)),
  scout,
  system('Fatigue', matching('speed'), when(event('tire'), increment('speed', -1))),
)

test('An entity can be composed again, replacing specific members without mutating its template', () => {
  const before = structuredClone(scout)
  const guide = entity(
    'Guide',
    scout,
    compose(override(component('speed', 4)), override(relation('ground', 'Road'))),
    override(sprint(2)),
  )
  const run = compileGame(game(desert, guide)).create()
  run.send('run')
  assert.equal(run.read(ref('Scout', 'pace')), 1.5)
  assert.equal(run.read(ref('Guide', 'pace')), 6)
  run.advanceTo(1)
  assert.equal(run.read(ref('Guide', 'pace')), 4)
  guide.rules[1].effects.length = 0
  assert.deepEqual(scout, before)
  assert.throws(() => entity('Ambiguous', scout, sprint(2)), /중복/)
  assert.throws(() => entity('Missing', override(sprint(2))), /교체/)
  if (false) {
    // @ts-expect-error Anonymous rules have no stable key for replacement.
    override(when(event('run'), emit('sound')))
  }
})

test('Replacing a named entity or system keeps order and leaves other subgames intact', () => {
  const normalized = game(
    desert,
    override(entity('Scout', scout, override(sprint(3)))),
    override(system('Fatigue', matching('speed'), when(event('tire'), increment('speed', -0.5)))),
  )
  assert.deepEqual(
    normalized.entities.map((e) => e.id),
    desert.entities.map((e) => e.id),
  )
  assert.deepEqual(game(game(), normalized), normalized)
  const run = compileGame(normalized).create()
  run.send('tire')
  run.send('run')
  assert.equal(run.read(ref('Scout', 'speed')), 4.5)
  assert.throws(() => game(desert, override(entity('NoSuchActor'))), /교체/)
  assert.throws(() => game(desert, scout, override(scout)), /중복/)
})

test('Named random streams survive insertion of another rule. Raw duplicate names have a source path', () => {
  const toss = rule('dust', when(event('run'), chance(P(0.38), emit('dust'))))
  const roll = (g: Game) => {
    const results: number[] = []
    const run = compileGame(g).create({
      seed: 7,
      onDecision: (d) => {
        if (d.kind === 'chance' && d.rule === 'Walker#dust') results.push(d.sample)
      },
    })
    for (let i = 0; i < 12; i++) run.send('run')
    assert.equal(results.length, 12)
    return results
  }
  const first = game(entity('Walker', toss))
  const more = game(entity('Walker', when(event('run'), chance(P(0.5), emit('sand'))), toss))
  assert.deepEqual(roll(first), roll(more))
  first.entities[0].rules.push(toss)
  assert.throws(() => compileGame(first), /entities.0.rules.1.id/)
  const party = structuredClone(desert)
  party.systems[0].rules = [toss, toss]
  assert.throws(() => compileGame(party), /systems.0.rules.1.id/)
})

test('A complete JSON world is itself a reusable part, including its bindings, options and replay', () => {
  const doc = parseWorld(serializeWorld(valley))
  const half = world(
    'Half sky',
    doc,
    override(simulation({ intensity: 0.5 })),
    cue(seconds(2), 'sunbreak'),
  )
  const alternate = world('Other sky', half, override(simulation({ intensity: 1 })))
  assert.equal(doc.simulation!.inputs, undefined)
  assert.equal(half.simulation!.inputs!.length, 1)
  assert.deepEqual(half.simulation!.bindings, doc.simulation!.bindings)
  const rendered = evaluate(half, 5).environment.clouds
  assert.ok(
    Math.abs(rendered - (doc.environment.clouds + evaluate(alternate, 5).environment.clouds) / 2) <
      1e-12,
  )
  assert.deepEqual(world(doc.name, doc), doc)
  assert.deepEqual(world(half.name, half), half)
  assert.throws(() => world('Conflict', valley, half), /중복/)
})

test('A Romsdalen variant can replace only the sunbreak response and keep the authored weather and camera', () => {
  const sky = valley.simulation!.game.entities[0]
  const opening = rule('sunbreak', when(event('sunbreak'), boost('opening', 1, seconds(2))))
  const clear = entity(sky.id, sky, override(opening))
  const moment = cue(seconds(3), 'sunbreak')
  const early = world('Early light', valley, override(clear), moment)
  const original = world('Original light', valley, moment)
  assert.ok(evaluate(early, 3).environment.clouds < evaluate(original, 3).environment.clouds)
  assert.deepEqual(evaluate(early, 10), evaluate(original, 10))
  assert.deepEqual(early.camera, valley.camera)
  assert.deepEqual(early.simulation!.game.entities[0].rules.slice(0, 2), sky.rules.slice(0, 2))
})
