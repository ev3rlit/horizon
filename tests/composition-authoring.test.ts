import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { declarationReader } from '../packages/engine/src/authoring'
import { compileGame, game, replaySchema } from '../packages/engine/src/composition'
import { compileClock, seconds } from '../packages/engine/src/chrono'
import { openCatalogs, querySchema } from '../packages/engine/src/game-data'
import { gameFeatures } from '../works/library'

const fixture = (name: string) => readFileSync('works/' + name, 'utf8')

test('The same interpreter reads external game, replay, clock and catalog declarations without a CLI', () => {
  const compileFeatures = declarationReader((input) => compileGame(game(gameFeatures.expand(input))))
  const composed = compileFeatures.yaml(fixture('expedition.compose.yaml'))
  const gameReader = declarationReader(compileGame)
  const direct = gameReader.yaml(fixture('expedition.yaml'))
  assert.deepEqual(gameReader.json('\uFEFF' + JSON.stringify(composed.ir)).graph, direct.graph)
  const inputs = declarationReader(replaySchema.parse).json(fixture('expedition.replay.json'))
  const run = composed.create({ inputs })
  run.advanceTo(5.5)
  assert.equal(run.inspect().values['Scout.speed'], 3.2)
  const clock = declarationReader(compileClock).yaml(fixture('expedition.clock.yaml'))
  assert.equal(clock.timeAt(seconds(5.5)).Hour(), 13)
  const db = declarationReader(openCatalogs).json(fixture('data/catalog.json'))
  const request = declarationReader(querySchema.parse).yaml(fixture('data/romsdalen.query.yaml'))
  assert.equal(db.one(request).id, 'ValleyOpening')
})

test('Text syntaxes reject conflicting keys, aliases and custom tags before interpreting anything', () => {
  let interpreted = 0
  const read = declarationReader((doc) => {
    interpreted++
    return doc
  })
  assert.throws(() => read.json('{"e":[{"speed":1,"sp\\u0065ed":2}]}'), /중복 키 speed/)
  assert.throws(() => read.json('{"version":1,}'))
  assert.throws(() => read.yaml('speed: 1\nspeed: 2'))
  assert.throws(() => read.yaml('a: &ref [1]\nb: *ref'))
  assert.throws(() => read.yaml('x: !host-function reload'))
  assert.throws(() => read.yaml('x: 1\n---\nx: 2'))
  assert.equal(interpreted, 0)
  assert.deepEqual(read.json('[{"n":1},{"n":2}]'), read.yaml('- {n: 1}\n- {n: 2}'))
  assert.equal(interpreted, 2)
})
