// Standalone P0 tape. Only read compiled code and frozen data, never import an experiment.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'

const study = 'docs/features/multicore-execution'
const expected = study + '/03/serial.json'
const capture = process.argv.includes('--capture')
const baseline = 'dist/multicore-03/baseline'
const recorded = JSON.parse(readFileSync(study + '/03/baseline.json', 'utf8'))
const originalBuild = capture || process.argv.includes('--baseline')
if (originalBuild) {
  const directory = baseline + '/core'
  const sha = createHash('sha256')
  const files = readdirSync(directory, { recursive: true })
    .filter((p) => p.endsWith('.js'))
    .sort()
  assert.equal(files.length, recorded.build.jsFiles)
  for (const file of files)
    sha
      .update(file)
      .update('\0')
      .update(readFileSync(directory + '/' + file))
      .update('\0')
  assert.equal(sha.digest('hex'), recorded.build.sha256)
}
const load = (file) =>
  import(pathToFileURL(resolve(originalBuild ? baseline + '/core' : 'dist/core', file + '.js')))
const {
  clock,
  component,
  derive,
  divide,
  entity,
  event,
  game,
  increment,
  matching,
  multiply,
  parallel,
  payload,
  ref,
  runtime,
  sequence,
  system,
  when,
  world,
} = await load('public')
const { compileGame, frequency } = await load('composition/index')
const { compileExecution } = await load('execution/index')
const { ok } = await load('result')
const tape = {
  rows: 32,
  events: [0, 1],
  inputs: [2, 0, 2, 3],
  clock: 'build',
  scope: { id: 'relief', generation: 1 },
  through: [1000000, 2000000, 3000000],
}
const observations = []
function observe(command, value) {
  observations.push({ command, value })
}
const sim = compileGame(
  game(
    Array.from({ length: tape.rows }, (_, i) =>
      entity('M' + i, component('x', i), derive('twice', multiply(2, ref('x')))),
    ),
    system('S', matching('x'), when(event('sample'), increment('x', payload()))),
  ),
).create()
try {
  for (const delta of tape.events) {
    sim.send('sample', delta)
    const { values, causes } = sim.inspect()
    for (let i = 0; i < tape.rows; i++) assert.equal(values['M' + i + '.twice'], 2 * (i + delta))
    observe('send ' + delta, { values, causes })
  }
} finally {
  sim.dispose()
}
const refs = ['A', 'B', 'C'].map((id) => world.ref(id))
const def = world.define(
  'Line',
  clock.manual(1),
  entity.define(
    'Gauge',
    component('total', 0),
    when(event.received('add'), increment('total', divide(6, payload()))),
  ),
)
const session = runtime.run(
  runtime.define(
    def,
    refs.map(({ id }) => world.instance(id, def.id)),
  ),
)
try {
  for (const operation of [
    sequence(world.pause(refs[0]), world.step(world.ref('missing'))),
    ...tape.inputs.map((x, i) => event.post(refs[i === 3 ? 1 : i], 'add', x)),
    parallel(refs.map((r) => world.step(r))),
    world.step(refs[2]),
  ]) {
    const result = runtime.dispatch(session, { verb: 'execute', operation })
    observe(operation, {
      result,
      rows: runtime.observe(session).worlds.map(({ handle, status, steps, pending, values }) => ({
        handle,
        status,
        steps,
        pending,
        values,
      })),
    })
  }
} finally {
  runtime.close(session)
}
function unwrap(r) {
  assert.ok(r.ok, JSON.stringify(r.error))
  return r.value
}
const { scope, clock: clockId } = tape
const unit = { kind: 'unit', id: 'read', clock: clockId, when: frequency(1), work: 'measure', reads: {} }
const plan = unwrap(
  compileExecution(
    {
      version: 1,
      sources: {},
      maps: {},
      root: {
        kind: 'group',
        id: clockId,
        pause: 'independent',
        children: [unit],
        inputs: {},
        outputs: {},
      },
    },
    {
      contracts: {},
      work: { measure: { executor: 'cpu', inputs: {}, outputs: {}, effects: [], writes: ['x'] } },
    },
  ),
)
const live = unwrap(
  plan.open({
    scope,
    initial: {},
    sources: {},
    authorize: () => ok({ x: 'x' }),
    prepare(job) {
      observe('prepare', job)
      return { status: 'ready', outputs: [] }
    },
    commit(turn) {
      observe('commit', turn)
      return { status: 'committed', warnings: [] }
    },
    discard() {
      assert.fail()
    },
  }),
)
try {
  for (const [i, through] of tape.through.entries()) {
    const request = { scope, through, seq: i + 1, clock: clockId, cuts: {}, inputs: [], maxTurns: 1 }
    observe(request, unwrap(live.advance(request)))
    observe('checkpoint', unwrap(live.snapshot()))
  }
} finally {
  live.dispose()
}
function compare(a, b, path = []) {
  if (typeof a === 'number' || typeof b === 'number')
    assert.ok(
      Number.isFinite(a) && Number.isFinite(b) && Object.is(a, b),
      path.join('/') + ' ' + String(a) + ' vs ' + String(b),
    )
  else if (a && typeof a === 'object') {
    assert.ok(b && typeof b === 'object' && Array.isArray(a) === Array.isArray(b), path.join('/'))
    assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort(), path.join('/'))
    for (const k of Object.keys(a)) compare(a[k], b[k], [...path, k])
  } else assert.equal(b, a, path.join('/'))
}
const original = { rows: [0, 1], events: ['post', 'step'], generation: 1, effects: [1] }
for (const variant of [
  { rows: [0] },
  { events: ['step', 'post'] },
  { rows: [-0, 1] },
  { generation: 2 },
  { effects: [1, 1] },
])
  assert.throws(() => compare(original, { ...original, ...variant }))
const text = JSON.stringify({ tape, observations }, (_k, x) =>
  Object.is(x, -0) ? { $negativeZero: true } : x,
)
if (capture) {
  assert.equal(
    readFileSync(baseline + '/revision', 'utf8').trim(),
    '6518917731b632ec4e29db64cd9634a078f5e3ab',
  )
  writeFileSync(expected, text + '\n', { flag: 'wx' })
}
const parse = (s) => JSON.parse(s, (_k, v) => (v?.$negativeZero === true ? -0 : v))
compare(parse(readFileSync(expected, 'utf8')), parse(text))
for (const file of [recorded.tape, recorded.sealedEvidence])
  assert.equal(
    createHash('sha256')
      .update(readFileSync(study + '/03/' + file.path))
      .digest('hex'),
    file.sha256,
  )
const archives = JSON.parse(readFileSync(study + '/03/evidence.json', 'utf8'))
for (const [file, digest] of Object.entries(archives)) {
  const data = readFileSync(study + '/' + file)
  assert.equal(createHash('sha256').update(data).digest('hex'), digest, file)
  if (file.endsWith('.gz')) assert.ok(JSON.parse(gunzipSync(data)))
}
console.log(
  observations.length,
  'boundaries, 5 injected faults,',
  Object.keys(archives).length,
  'frozen inputs verified',
)
