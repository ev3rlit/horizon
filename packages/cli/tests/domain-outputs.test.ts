import assert from 'node:assert/strict'
import test from 'node:test'
import { domain, command } from '../../../src/engine/domains/index.js'
import { emit, entity, event, every, seconds, when } from '../../../src/engine/composition/index.js'
import { cli, processRun } from './process.js'

const examples = 'packages/cli/examples/'
const plate = examples + 'plate.domain.json'
const beacon = examples + 'beacon.domain.yaml'
const actions = examples + 'beacon.actions.yaml'
const fire = ['fire', '-f', plate, '--at', '300ms', '--replay', '-']
const replay = JSON.stringify([0.1, 0.3].map((at) => ({ at, event: 'hit', entity: 'Plate' })))
const emitOutputs = ['--emit', 'outputs']
function pipe(args: string[], input?: string) {
  const log = processRun([...args, ...emitOutputs, '--pass-through'], input)
  assert.equal(log.status, 0, log.stderr)
  assert.equal(log.stderr, '')
  return JSON.parse(log.stdout)
}

test('choose action outputs independently of earlier and simultaneous hits, then feed a score', () => {
  const one = ['simulate', 'action', ...fire]
  const all = ['simulate', 'domain', ...fire]
  const action = pipe(one, replay)
  assert.deepEqual(action, cli([...one, '--emit', 'receipt'], 0, replay).value.outputs)
  assert.equal(action.length, 1)
  const observed = pipe(all, replay)
  assert.deepEqual(observed, cli([...all, '--emit', 'report'], 0, replay).value.outputs)
  assert.equal(observed.length, 3)
  assert.deepEqual(observed.slice(1), [...action, ...action])
  const score = ['create', 'soundtrack', '-f', examples + 'port.music.yaml', '--with', '-']
  assert.deepEqual(cli(score, 0, JSON.stringify(action)).value.outputs, action)
  assert.deepEqual(pipe(['simulate', 'action', 'shift', '-f', beacon]), [])
})

test('replaying a schedule forwards all confirmed events and rejects ambiguous trace requests', () => {
  const run = ['replay', 'domain', '-f', beacon, '--actions', actions]
  const reports = pipe(run)
  assert.deepEqual(reports, cli(run).value.outputs)
  assert.equal(reports.length, 1)
  assert.equal(reports[0].name, 'click')
  assert.deepEqual(pipe([...run, '--at', '0.5s']), [])
  assert.equal(cli([...run, ...emitOutputs, '--trace'], 1).error.code, 'input.conflict')
  const sequence = JSON.stringify([
    { command: 'touch', at: 1 },
    { command: 'touch', at: 2 },
  ])
  const abort = processRun(
    ['replay', 'domain', '-f', beacon, '--actions', '-', ...emitOutputs, '--pass-through'],
    sequence,
  )
  assert.equal(abort.status, 1)
  assert.equal(abort.stdout, '')
  assert.match(abort.stderr, /beacon.lit/)
})

test('refuse to project a shortened output list but keep complete action receipts independent of observation limits', () => {
  const bell = domain(
    entity('Beacon', when(every(seconds(1)), emit('pulse')), when(event('strike'), emit('chime'))),
    command('ring', 'strike', 'Beacon'),
  )
  const input = JSON.stringify(bell)
  const fire = ['ring', '--stdin', '--at', '4097s']
  const report = cli(['simulate', 'domain', ...fire], 0, input).value
  assert.equal(report.omitted, 2)
  const truncated = cli(['simulate', 'domain', ...fire, ...emitOutputs], 1, input)
  assert.equal(truncated.error.code, 'output.incomplete')
  assert.equal(truncated.observed.omitted, 2)
  assert.deepEqual(
    pipe(['simulate', 'action', ...fire], input).map((output: { name: string }) => output.name),
    ['chime'],
  )
})
