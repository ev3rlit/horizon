import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { asset, chunk, grid, meters, streaming } from '../../../src/engine/streaming/index.js'
import {
  game,
  entity,
  event,
  when,
  emit,
  fail,
  onError,
  recover,
  sequence,
} from '../../../src/engine/composition/index.js'
import { project } from './sessions.js'

const boat = game(
  entity(
    'Boat',
    when(event('redirect'), recover(fail('dock.closed'), onError('dock.closed', emit('diverted')))),
    when(event('cancel'), sequence(emit('signal'), fail('boat.sunk'))),
  ),
)
const focus = { kind: 'focus', x: 0, z: 0 }
const send = (event: string) => ({ kind: 'send', chunk: 'pier', entity: 'Boat', event })
const args = ['replay', 'streaming', '-f', 'coast.json', '--assets', 'files.json', '--actions', '-']

test('handled and unhandled streamed errors keep the committed output and select each resident game source', async (t) => {
  const { call, dir } = await project(t)
  await writeFile(join(dir, 'files.json'), '{"harbor":"boats.json"}')
  const gameText = JSON.stringify(boat, null, 2)
  await writeFile(join(dir, 'boats.json'), gameText)
  for (const external of [false, true]) {
    const manifest = streaming(
      'Coast',
      grid(meters(10)),
      chunk('pier', 0, 0, external ? asset('harbor') : boat),
    )
    const text = JSON.stringify(manifest, null, 2)
    await writeFile(join(dir, 'coast.json'), text)
    const input = JSON.stringify([
      focus,
      send('redirect'),
      { kind: 'suspend' },
      focus,
      send('cancel'),
      send('redirect'),
    ])
    const failed = call(args, 1, input)
    assert.equal(failed.error.code, 'boat.sunk')
    assert.equal(failed.error.context.committed, true)
    const { events, steps, failedStep } = failed.observed
    assert.equal(failedStep, 4)
    assert.equal(steps.length, 4)
    assert.deepEqual(
      events.map((e: { kind: string }) => e.kind),
      ['output', 'recovered', 'output', 'unhandled'],
    )
    assert.equal(events[1].error.code, 'dock.closed')
    assert.equal(events[2].output.name, 'signal')
    assert.deepEqual(events[3].error, failed.error)
    const loc = failed.locations[0]
    assert.equal(loc.file, external ? 'boats.json' : 'coast.json')
    assert.deepEqual(
      loc.source,
      external ? failed.error.path : ['chunks', 0, 'source', ...failed.error.path],
    )
    assert.match((external ? gameText : text).slice(loc.start.offset, loc.end.offset), /boat.sunk/)
    const unknown = call(args, 1, JSON.stringify([focus, send('missing')]))
    assert.equal(unknown.error.code, 'input.event')
    assert.equal(unknown.error.context.committed, false)
    assert.deepEqual(unknown.locations[0].source, [1, 'event'])
  }
})
