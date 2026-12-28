import { authorize } from '../../packages/engine/src/observation/index.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compile,
  derive,
  rig,
  read,
  write,
  samplePorts,
  compose,
  type Connection,
  type Result,
} from '../../packages/engine/src/cinematic/index.js'
import { plan, scene, get, settings, request, presets } from './fixture.js'
function check(r: Result<unknown>, code: string) {
  assert.equal(r.ok ? null : r.error.code, 'cine.' + code)
}

test('P0-A same TS JSON YAML data, immutable custom definition and preserved source', () => {
  for (const f of ['json', 'yaml'] as const) {
    const src = write(get(read(scene)), f)
    const text = f === 'yaml' ? '# note\n' + src : src
    const restored = get(read(text, f))
    assert.deepEqual(restored.scene, scene)
    assert.equal(write(restored, f), text)
    assert.ok(restored.locations['rigs/0'])
    assert.equal(get(compile(restored.scene, presets)).digest, plan.digest)
  }
  const custom = rig('left', { ...get(plan.inspect(2592)).definition.body, offset: [-0.28, 0.12, 0] })
  const next = get(compile(get(derive(scene, 'return', custom)), presets))
  assert.equal(get(next.inspect(2592)).definition.body.offset[0], -0.28)
  assert.notEqual(plan.digest, next.digest)
  assert.deepEqual(get(next.inspect(0)), get(plan.inspect(0)))
  assert.equal(get(plan.inspect(2592)).rig.call, 'follow')
  check(read({ ...scene, schema: 'cinematic.scene.2' }), 'version')
  check(read({ ...scene, schema: 'cinematic.draft.1' }), 'migration')
  for (const s of ['{"x":0,"x":1}', 'x: 1\nx: 2'])
    check(read(s, s[0] === '{' ? 'json' : 'yaml'), 'schema')
  check(read({ ...scene, seed: Infinity }), 'schema')
  check(read({ ...scene, unknown: true }), 'schema')
  check(compile(scene), 'missing')
})
const port = (owner: string, unit = 'rad', generation = 3) => ({
  owner,
  port: 'angle',
  unit,
  generation,
})
const link = (a: string, b: string): Connection => ({ from: port(a), to: port(b), priority: 4 })
const build = (...edges: Connection[]) => compile(compose(scene, ...edges), presets)
test('P0-B dual paths, unit conversion, generation, writer precedence, initialized delay', () => {
  const angle = { ...link('source', 'lens'), from: port('source', 'deg') }
  check(build(angle), 'unit')
  const wired = get(build({ ...angle, via: 'degreesToRadians' }))
  assert.equal(get(samplePorts(wired, { 'source.angle': 1 }))['lens.angle'], Math.PI / 180)
  check(build({ ...angle, from: port('source', 'rad', 2) }), 'generation')
  const a = link('north', 'lens'),
    b = link('south', 'lens')
  for (const edges of [
    [a, b],
    [b, a],
  ])
    check(build(...edges), 'writer')
  const forward = link('aim', 'offset'),
    back = link('offset', 'aim')
  check(build(forward, back), 'cycle')
  assert.equal(get(samplePorts(get(build(forward, { ...back, previous: 1 })), {}))['offset.angle'], 1)
})
test('P0-C independent sessions, same attempt retry, late completion after close', () => {
  const a = get(plan.open(settings('a'))),
    b = get(plan.open(settings('b')))
  get(b.pause(true))
  check(b.prepare(request(0, 1)), 'paused')
  const first = get(a.prepare(request(2592, 17)))
  get(a.discard(first, true))
  check(a.prepare(request(2593, 17)), 'conflict')
  const second = get(a.prepare(request(2592, 17)))
  assert.equal(second.ticket.attempt, 2)
  a.dispose()
  check(a.commit(second, 1), 'stale')
  assert.equal(b.inspect(), null)
  get(b.pause(false))
  const q = get(b.prepare(request(2592, 17)))
  get(b.commit(q, 23, { focus: 5 }))
  check(b.commit(q, 23), 'stale')
  const snap = get(b.snapshot())
  const replay = get(plan.open(settings('b', 'preview', 2), JSON.parse(JSON.stringify(snap))))
  assert.deepEqual(replay.state(), { focus: 5 })
  check(plan.open(settings('b', 'preview', 2), { ...snap, state: 5 }), 'checkpoint')
  const next = get(replay.prepare(request(0, 18, 'take', 'seek')))
  get(replay.commit(next, 24))
  assert.equal(replay.inspect()?.frame, 0)
  assert.equal(b.inspect()?.frame, 2592)
})
test('P0-D inspect traces the exact rig and submission without side effects', () => {
  check(plan.open({ ...settings(), effects: ['game.submit'] }), 'authority')
  const opts = settings()
  const s = get(plan.open(opts)),
    q = get(s.prepare(request(2592, 1)))
  assert.equal(s.inspect(), null)
  assert.deepEqual(q.trace.path, ['rigs', 7])
  const receipt = get(s.commit(q, 5))
  assert.deepEqual(
    [receipt.section, receipt.rig, receipt.tick, receipt.submission],
    ['loop', 'return', 6480, 5],
  )
  assert.equal(s.inspect(), receipt)
  const next = get(s.prepare(request(2593, 2)))
  opts.grant.revoke()
  check(s.commit(next, 6), 'authority')
  assert.equal(s.inspect(), receipt)
})

test('P0-B relay metadata agrees across links even when each individual link typechecks', () => {
  for (const [field, value] of [
    ['generation', 4],
    ['space', 'south'],
    ['clock', 'game'],
  ] as const) {
    const b = link('relay', 'lens')
    const result = build(link('input', 'relay'), {
      ...b,
      from: { ...b.from, [field]: value },
      to: { ...b.to, [field]: value },
    })
    check(result, field)
    if (!result.ok) {
      assert.deepEqual(result.error.path, ['connections', 1, 'from'])
      assert.deepEqual(result.error.context.other, ['connections', 0, 'to'])
    }
  }
})
test('P2-D same seek, same initialized delayed value and signed rational time origin', () => {
  const p = get(build({ ...link('sensor', 'lens'), previous: 0.5 }))
  const config = settings()
  const view = get(
    p.open({
      ...config,
      grant: authorize({ ...config.grant, fields: [...config.grant.fields, 'sensor.angle'] }),
    }),
  )
  for (const [i, f] of [5, 15, 5, 6].entries()) {
    const q = request(f, i + 1, 'take', i < 3 ? 'seek' : 'advance')
    const opts = {
      ...q.observation,
      values: { ...q.observation.values, 'sensor.angle': 0.7 + f / 100 },
      fields: [...Object.keys(scene.roles), 'sensor.angle'],
    }
    const sample = get(view.prepare({ ...q, observation: opts }))
    assert.equal(sample.ports['lens.angle'], i < 3 ? 0.5 : 0.75)
    get(view.commit(sample, i + 1))
  }
  view.dispose()
  const clock = get(compile({ ...scene, clock: { ...scene.clock, origin: [1, 120] } }, presets))
  const s = get(clock.open(settings())),
    q = request(1, 1)
  check(s.prepare(q), 'future')
  const sample = get(s.prepare({ ...q, observation: { ...q.observation, at: 3, committedThrough: 3 } }))
  assert.equal(sample.trace.tick, 3)
  s.dispose()
})

test('P3-D and P4-B selected dependencies, performance cursor and choice crossing follow the plan', () => {
  const roots = ['ko', 'ja'].map((language) => ({
    logicalId: language,
    expectedType: 'audio',
    kind: 'conditional',
    condition: { language },
    revision: 7,
    role: 'actor',
    output: 'speech',
    span: [5, 10],
    ownerPath: ['dialogue', language],
  }))
  const layers = [
    {
      id: 'talk',
      span: [10000, 20000],
      text: 'test',
      speaker: 'actor',
      lookAt: 'panel',
      prop: 'cart',
      mouth: [
        [10000, 0],
        [14000, 1],
      ],
    },
  ]
  const decisions = [
    { id: 'choice', at: 6, timeout: 300, branches: [{ id: 'accept', required: ['signal'] }] },
  ]
  const source = { ...scene, dependencies: roots, layers, decisions }
  check(compile(source, presets), 'missing')
  const p = get(
    compile(source, presets, {
      base: 'file:///clips/take.json',
      assets: [{ id: 'ko', type: 'audio', revision: 7, digest: 'voice-7', uri: 'ko.wav' }],
      select: { language: 'ko' },
    }),
  )
  const view = get(p.open(settings()))
  const a = get(view.prepare(request(6, 1)))
  assert.deepEqual(a.assets, ['voice-7'])
  assert.equal(a.performances[0].mouth, 0.5)
  assert.equal(a.choices[0].id, 'choice')
  get(view.commit(a, 1))
  const seek = get(view.prepare(request(6, 2, 'take', 'seek')))
  assert.equal(seek.choices.length, 0)
  get(view.commit(seek, 2))
  const stop = get(view.prepare(request(10, 3)))
  assert.equal(stop.assets.length + stop.performances.length, 0)
  view.dispose()
})
