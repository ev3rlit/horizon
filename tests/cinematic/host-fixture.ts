import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as c from '../../packages/engine/src/composition/index.js'
import { command, domain, integerInput } from '../../packages/engine/src/domains/index.js'
import {
  grant,
  network,
  replicate,
  serverOnly,
  visibleTo,
} from '../../packages/engine/src/network/index.js'
import { compileHosting, roomFragment } from '../../packages/engine/src/hosting/index.js'
import type { Result } from '../../packages/engine/src/cinematic/result.js'

export function take<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
export function denied(r: Result<unknown>, code: string) {
  assert.equal(r.ok, false)
  assert.equal(r.error.code, code)
}
export const cases = JSON.parse(
  readFileSync(
    new URL('../../docs/features/cinematic-engine/fixtures/02/cases.json', import.meta.url),
    'utf8',
  ),
).cases
export const fields = ['x', 'boarded', 'activated', 'reward', 'token', 'hidden'].map((id) =>
  c.ref('Actor', id),
)

// A business token and the grant it unlocks are stored in the same atomic game turn.
// A second transport envelope can never grant the reward again.
export function gamePlan(recovery: 'durable' | 'volatile', hidden: number = -200) {
  const game = domain(
    c.entity(
      'Actor',
      c.component('x', 0),
      c.component('boarded', 0),
      c.component('activated', 0),
      c.component('reward', 0),
      c.component('token', 0),
      c.component('hidden', hidden),
      c.when(c.event('walk'), c.increment('x', 1)),
      c.when(c.event('sit'), c.increment('boarded', 1)),
      c.when(
        c.event('press'),
        c.atomic(
          c.sequence(
            c.ensure(c.equals(c.ref('token'), 0), 'already.done'),
            c.increment('token', c.payload()),
            c.increment('activated', 1),
            c.increment('reward', 1),
          ),
        ),
      ),
    ),
    command('move', 'walk', 'Actor'),
    command('board', 'sit', 'Actor'),
    command('activate', 'press', 'Actor', 9, integerInput(1, 10)),
  )
  const policy = network(
    game,
    grant('Ada', 'move'),
    grant('Ada', 'board'),
    grant('Ada', 'activate', 'already.done'),
    ...fields.map((field, i) =>
      i < 3 ? replicate(field, serverOnly()) : replicate(field, serverOnly(), visibleTo('Ada')),
    ),
  )
  return take(
    compileHosting(
      roomFragment('testRooms', {
        version: 1,
        rooms: [
          {
            id: 'testRoom',
            world: 'TestGame',
            owner: 'worldRuntime',
            driver: { kind: 'manual', source: 'manual' },
            publish: { replication: 'actors', after: 'step' },
            recovery,
            commands: { version: 2, boundary: 'beforeStep', history: 2 },
          },
        ],
      }),
      {
        version: 1,
        definitions: [{ id: 'TestGame', game: policy.game, clock: { source: 'manual', hz: 60 } }],
      },
      { actors: policy },
    ),
  )
}
