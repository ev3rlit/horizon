// Pass two independent installations. Resolve public ESM exports
// from each consumer, even when this driver runs in the repository.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve, join, sep } from 'node:path'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildDeployment } from '../../../../scripts/tree-shaking-build.mjs'

assert.equal(process.argv.length, 4, 'Pass the P0 and candidate consumer directories')
const [previous, current] = process.argv.slice(2).map((dir) => realpathSync(resolve(dir)))
assert.notEqual(current, previous)
function installed(dir, name) {
  const url = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', 'console.log(import.meta.resolve(process.argv[1]))', name],
    { cwd: dir, encoding: 'utf8' },
  ).trim()
  assert(realpathSync(fileURLToPath(url)).startsWith(join(dir, 'node_modules') + sep), url)
  return import(url)
}
const p0 = await installed(previous, 'everlight-engine/composition')
const composition = await installed(current, 'everlight-engine/composition')
const bundle = await installed(current, 'everlight-engine/bundle')
const value = (r) => {
  assert(r.ok, JSON.stringify(r.error))
  return r.value
}

function game(c, refund = c.squareRoot) {
  return c.game(
    c.entity(
      'Depot',
      c.component('stock', 9),
      c.when(
        c.event('order'),
        c.recover(
          c.atomic(
            c.sequence(
              c.increment('stock', -1),
              c.emit('reserved'),
              c.set('stock', c.divide(12, c.payload())),
            ),
          ),
          c.onError('math.divideByZero', c.emit('refund', refund(c.ref('stock')))),
        ),
      ),
      c.when(
        c.event('ship'),
        c.after(
          c.microseconds(1000),
          c.sequence(c.emit('internal', 42), c.emit('delivered', c.add(c.payload(), c.ref('stock')))),
        ),
      ),
      c.when(c.event('accept'), c.set('stock', c.payload())),
    ),
  )
}

const observation = (log) => ({ onEmit: ({ name, value, time }) => log.push([name, value, time]) })
function replay(plan, c, api, delay = 0, brokenRevision) {
  const stock = c.ref('Depot', 'stock')
  const original = [],
    changes = [],
    recovered = [],
    after = []
  const run = plan.create({ seed: 13, ...observation(original) })
  let restored
  try {
    run.subscribe(stock, (n) => changes.push(n))
    // A successful purchase skips sqrt. The next purchase needs it during rollback.
    run.send('order', 2)
    assert.equal(run.read(stock), 6)
    assert.deepEqual(changes, [6])
    run.send('order', 0)
    assert.equal(run.read(stock), 6)
    assert.deepEqual(changes, [6])
    assert.deepEqual(original, [
      ['reserved', 1, 0],
      ['refund', Math.sqrt(6), 0],
    ])
    run.advanceToTick(delay)
    run.send('ship', 3)
    run.advanceToTick(800)
    const saved = JSON.parse(JSON.stringify(run.snapshot()))
    assert.equal(saved.flow.waits.length, 1)
    if (api) {
      const revision = api.revision()
      assert.equal(api.select('unlisted', revision).error.code, 'bundle.unsupported')
      assert.equal(api.compile('depot', game(c)).error.code, 'bundle.unsupported')
      assert.equal(api.select(revision, 'old').error.code, 'bundle.stale')
      if (brokenRevision)
        assert.equal(api.select(brokenRevision, revision).error.code, 'operation.missing')
      assert.equal(api.revision(), revision)
      assert.equal(value(api.link('depot')), plan)
      assert.throws(() => run.send('unlisted'), /bundle.unsupported/)
      assert.deepEqual(JSON.parse(JSON.stringify(run.snapshot())), saved)
    }
    restored = plan.restore(saved, observation(recovered))
    restored.subscribe(stock, (n) => after.push(n))
    const mark = original.length
    for (const tick of [999, 1000, 1001]) {
      run.advanceToTick(tick)
      restored.advanceToTick(tick)
      assert.deepEqual(restored.snapshot(), run.snapshot())
      const expected = tick < 1000 + delay ? [] : [['delivered', 9, (1000 + delay) / 1e6]]
      if (!api && expected.length) expected.unshift(['internal', 42, (1000 + delay) / 1e6])
      assert.deepEqual(original.slice(mark), expected)
      assert.deepEqual(recovered, expected, 'Restored timer must deliver its own permitted effects')
    }
    // Route each session's own emission; copying the original could hide a lost timer.
    run.send('accept', original.at(-1)[1])
    restored.send('accept', recovered.at(-1)[1])
    assert.deepEqual(changes, [6, 9])
    assert.deepEqual(after, [9])
    assert.deepEqual(restored.snapshot(), run.snapshot())
    assert.equal(restored.snapshot().flow.waits.length, 0)
    return {
      published: original.filter(([name]) => name !== 'internal'),
      changes,
      after,
      final: JSON.parse(JSON.stringify(restored.snapshot())),
    }
  } finally {
    restored?.dispose()
    run.dispose()
  }
}

const baseline = p0.compileGame(game(p0))
const normal = replay(baseline, p0)
const late = replay(baseline, p0, undefined, 1)
assert.equal(normal.published.at(-1)[2], 0.001)
assert.equal(late.published.at(-1)[2], 0.001001)
async function load(plan, contents) {
  const build = await buildDeployment({ dir: current, bundle, plan, contents, platform: 'node' })
  assert.equal(build.files.length, 1)
  const api = await import(
    'data:text/javascript;base64,' + Buffer.from(build.files[0].contents).toString('base64')
  )
  return { api, build }
}
for (const mode of ['selected', 'full']) {
  const part = value(bundle.game('depot', game(composition)))
  const target = bundle.target({
    mode,
    platform: 'node',
    strict: true,
    events: ['order', 'ship', 'accept'].map((name) => ({ part: 'depot', name })),
    observations: [
      ...['snapshot', 'restore', 'read', 'subscribe'].map((kind) => ({
        part: 'depot',
        kind,
        subject: '*',
        clock: 'tick',
      })),
      ...['reserved', 'refund', 'delivered'].map((subject) => ({
        part: 'depot',
        kind: 'effect',
        subject,
        clock: 'event',
      })),
    ],
  })
  const plan = value(bundle.plan(part, target))
  if (mode === 'selected')
    assert.deepEqual(
      plan.providers.map((p) => p.id),
      ['math.sqrt'],
    )
  const contents = value(bundle.emit(plan)).entries[0].contents
  const { api, build } = await load(plan, contents)
  const link = value(api.link('depot'))
  assert.deepEqual(replay(link, composition, api), normal)
  assert.deepEqual(replay(link, composition, api, 1), late)
  const report = value(bundle.verify(plan, { ...build.evidence, executed: true }))
  console.log(
    JSON.stringify({
      mode,
      js: report.artifacts.js,
      events: normal.published,
      restored: normal.after,
      delayed: late.published.at(-1),
    }),
  )
  if (mode !== 'selected') continue

  // A listed candidate can still fail to link. Damage only its recovery
  // primitive, leaving the original plan and its in-flight shipment intact.
  const next = value(
    bundle.game(
      'depot',
      game(composition, (x) => composition.magnitude(x, 12)),
    ),
  )
  const finite = value(
    bundle.plan(
      part,
      bundle.target({
        ...target,
        scope: { kind: 'finite', alternatives: [next] },
      }),
    ),
  )
  const emitted = value(bundle.emit(finite)).entries[0].contents
  const { api: clean, build: reference } = await load(finite, emitted)
  assert.equal(value(clean.select(next.revision, part.revision)), next.revision)
  const candidate = value(clean.link('depot')).create()
  try {
    assert.equal(candidate.send('order', 0)[0].value, 15)
  } finally {
    candidate.dispose()
  }
  assert.equal(value(clean.select(part.revision, next.revision)), part.revision)
  assert.equal(
    value(bundle.verify(finite, { ...reference.evidence, executed: true })).status,
    'verified',
  )
  const calls = [...emitted.matchAll(/primitives:\[([^\]]+)\]/g)]
  assert.equal(calls.length, 2)
  const bad =
    emitted.slice(0, calls[1].index) +
    'primitives:[]' +
    emitted.slice(calls[1].index + calls[1][0].length)
  const { api: damaged, build: altered } = await load(finite, bad)
  assert.deepEqual(replay(value(damaged.link('depot')), composition, damaged, 0, next.revision), normal)
  assert.equal(damaged.revision(), part.revision)
  // The intact revision ran, but that alone cannot certify a damaged alternative.
  const rejected = bundle.verify(finite, { ...altered.evidence, executed: true })
  assert.equal(rejected.error.code, 'bundle.mismatch')
  assert.equal(rejected.error.path[0], 'bindings')
  console.log(
    JSON.stringify({
      candidate: 'operation.missing',
      retained: damaged.revision(),
      rejection: rejected.error.code,
    }),
  )
}

// Run the same saved operations through P0 and a single static deployment.
// Cover every vector port, including direction and dimension failures.
const original = await installed(previous, 'everlight-engine/operation')
const { vector: v } = original
const a = [3, 4, 0]
const b = [1, 2, 3]
const pair = [a, b]
const args = {
  vec2: [3, 4],
  vec3: a,
  vec4: [1, 2, 3, 4],
  add: pair,
  subtract: pair,
  multiply: pair,
  divide: pair,
  scale: [a, 2],
  dot: pair,
  cross: pair,
  length: [a],
  distance: pair,
  normalize: [a],
  lerp: [...pair, 0.25],
  angle: pair,
  project: pair,
  reflect: pair,
  negate: [a],
  x: [a],
  y: [a],
  z: [a],
  w: [[1, 2, 3, 4]],
  polar: [2, Math.PI],
  cylindrical: [2, Math.PI, 1],
  spherical: [2, Math.PI, 0],
}
const operations = Object.entries(args).map(([name, params]) => [name, v[name](...params)])
const failures = [
  ['zero', v.divide(a, [1, 0, 1])],
  ['short', v.z([1, 2])],
  ['mismatch', v.add(a, [1, 2])],
  ['threshold', v.normalize([1e-12, 0])],
  ['nested', original.fields({ heading: v.normalize([1e-12, 0]) })],
]
const plans = [...operations, ...failures].map(([id, expression]) => [
  id,
  value(original.compile(expression)),
])
const part = value(bundle.combine(...plans.map(([id, plan]) => bundle.operation(id, plan.document))))
const selected = value(bundle.plan(part, bundle.target({ platform: 'node', strict: true })))
const ports = selected.providers.map((p) => p.id).sort()
assert.deepEqual(ports, Object.keys(v.vectorPorts).sort())
const { api, build } = await load(selected, value(bundle.emit(selected)).entries[0].contents)
const results = {}
for (const [name, plan] of plans) {
  // The saved document has a "value" root. Compile that same root on both
  // sides so even source paths on nested failures must match.
  const saved = value(original.compile(plan.document))
  const expected = original.execute(saved, { inputs: {} })
  const actual = api.execute(name, { inputs: {} })
  assert.deepEqual(actual, expected, name)
  assert.equal(actual.ok, Object.hasOwn(args, name), name)
  if (name === 'nested') assert.ok(actual.error.path.includes('heading'))
  results[name] = actual.ok ? actual.value : actual.error.code
}
assert.equal(results.length, 5)
assert.deepEqual(results.cross, [12, -9, 2])
assert.deepEqual(
  failures.map(([name]) => results[name]),
  [
    'vector.zeroDivisor',
    'vector.dimension',
    'geometry.vector',
    'animation.direction',
    'animation.direction',
  ],
)
assert.equal(value(bundle.verify(selected, { ...build.evidence, executed: true })).status, 'verified')
console.log(JSON.stringify({ vectorPorts: ports.length, results }))
