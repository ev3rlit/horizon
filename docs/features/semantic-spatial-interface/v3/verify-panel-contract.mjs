// Reference checks for the design. This does not mount a panel or implement the proposed bridge.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { defineWorld, FlyCamera, limits } from 'everlight-engine'
import { ref, timeline } from 'everlight-engine/composition'
import { ui } from 'everlight-engine/ui'
import { restore } from 'everlight-engine/ui/authoring'
import { plans } from './panel-contract.ts'
import cases from './panel-contract-cases.json' with { type: 'json' }

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const ids = Object.values(cases.gates).flat()
const expectedIds = ['PX', 'PA', 'PB', 'PC'].flatMap((prefix, i) =>
  Array.from({ length: i === 0 ? 6 : 4 }, (_, j) => prefix + '0' + (j + 1)),
)
assert.deepEqual(ids, expectedIds)
const documented = Array.from(
  read('./panel-acceptance.ko.md').matchAll(/^\| (P[XABC]\d{2}) \|/gm),
  (m) => m[1],
)
assert.deepEqual(documented, ids)
const validNames = /^[a-z][a-z0-9-]{0,47}$/
for (const plan of Object.values(plans)) {
  const { reads } = plan
  for (const [name, read] of Object.entries(reads)) {
    assert.match(name, validNames)
    assert.ok(!['status', 'draft'].includes(name))
    if ('entity' in read) assert.equal(reads[read.entity].op, 'selection.entity')
    if ('feature' in read) assert.equal(reads[read.feature].op, 'selection.feature')
    if (read.op === 'run.cause') assert.equal(reads[read.field].op, 'run.number')
    if (read.op === 'play.instances') assert.equal(reads[read.document].op, 'document.revision')
  }
}
const light = plans.light
assert.equal(light.reads[light.focus.view].op, 'view.target')
assert.equal(light.reads[light.focus.feature].op, 'selection.feature')
assert.deepEqual(
  light.edit.fields.map((k) => light.reads[k].op),
  ['feature.number', 'world.parameter'],
)
const comparison = plans.comparison
assert.equal(comparison.reads[comparison.restartLatest.instances].op, 'play.instances')
console.log('PASS 18 unique product criteria and 3 design plans (coverage only)')

const world = defineWorld(
  JSON.parse(readFileSync(new URL('../../../../' + cases.source, import.meta.url), 'utf8')),
)
const take = (result) => {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function near(a, b) {
  assert.ok(Math.abs(a - b) <= 1e-9, a + ' != ' + b)
}
const a = cases.activity
const run = timeline(world.simulation, world.seed, { telemetry: { level: 'detail' } })
take(run.trySend(0, a.event, a.value, a.entity))
for (const expected of a.samples) {
  if (expected.tick) take(run.tryPlayTo(expected.tick / 1e6))
  assert.equal(run.recording().length, expected.inputs)
  const { metrics } = run.telemetry()
  for (const key of ['stages', 'evaluations', 'changes', 'outputs', 'failures'])
    assert.equal(metrics[key], expected[key])
  for (const field of ['opening', 'strength']) {
    const report = take(run.explainCause(ref(a.entity, field)))
    assert.equal(report.tick, expected.tick)
    near(report.value, expected[field])
    assert.equal(report.coverage, expected[field + 'Cause'])
    const changes = report.entries.filter(
      (e) => e.state === 'committed' && e.data.kind === 'change' && e.data.target === report.target,
    )
    assert.equal(changes.length, expected[field + 'Cause'] === 'recorded' ? 1 : 0)
    if (changes.length) {
      near(changes[0].data.before, 0)
      near(changes[0].data.after, expected[field])
    }
  }
}
run.dispose()

const w = a.window
const twin = structuredClone(world)
const copy = structuredClone(twin.simulation.game.entities.find((item) => item.id === a.entity))
copy.id = w.other
twin.simulation.game.entities.push(copy)
const all = timeline(defineWorld(twin).simulation, world.seed)
let outputs = 0
const off = all.subscribeOutput(() => outputs++)
for (let i = 1; i <= w.count; i++)
  take(all.trySend(0, a.event, i, w.at.includes(i) ? a.entity : w.other))
const inputs = all.recording()
assert.equal(inputs.length, w.count)
assert.equal(outputs, 0)
const kept = inputs.slice(-32).reverse()
const matches = kept.filter((x) => x.entity === a.entity)
const limit = plans.activity.reads.history.limit
assert.equal(kept.length, w.retained)
assert.equal(inputs.length - kept.length, w.omitted)
assert.equal(matches.length, w.matching)
assert.deepEqual(
  matches.slice(0, limit).map((x) => x.value),
  w.last,
)
assert.equal(kept.slice(0, limit).filter((x) => x.entity === a.entity).length, 0)
off()
all.dispose()

const b = cases.light
assert.equal(world.environment.haze, b.start.haze)
assert.equal(world.environment.clouds, b.start.clouds)
assert.ok(b.invalidHaze > limits.haze.max)
for (const [id, expected] of Object.entries(b.poses)) {
  const {
    height,
    base: [x, y, z],
  } = world.architecture.features.find((f) => f.id === id)
  assert.equal(height, b.start.height)
  const h = y + height * 0.55
  const pose = new FlyCamera({
    eye: [x - height * 0.42, h + height * 0.15, z + height * 1.65],
    target: [x, h, z],
    fov: 47,
  }).pose()
  for (const key of ['eye', 'target']) pose[key].forEach((v, i) => near(v, expected[key][i]))
  near(pose.fov, expected.fov)
}
for (const k of ['height', 'haze', 'clouds']) assert.equal(b.start[k], b.undo[k])
assert.equal(b.apply.revision, b.start.revision + 1)
assert.equal(b.undo.revision, b.apply.revision + 1)

const c = cases.comparison
const visible = (rows) => rows.filter((row) => row.baseline !== c.revision).map((row) => row.label)
assert.deepEqual(visible(c.before), c.visibleBefore)
assert.deepEqual(visible(c.after), c.visibleAfter)
assert.deepEqual(c.after[1], c.before[1])
assert.deepEqual(c.after[0], { label: 'A', baseline: c.revision, tick: 0, inputs: 0 })

// Exercise the public engine only. The host stub explicitly rejects the effect.
const focus = ui.ref('editor', 'focus', 1)
const tool = ui.tool({
  id: 'look-at',
  version: 1,
  inputs: { status: { type: 'record', fields: { canFocus: { type: 'boolean' } } } },
  effects: { focus },
  body: ui.when(
    'permitted',
    ui.input('status', 'canFocus'),
    ui.control('go', {
      role: 'button',
      name: '선택한 구조물 보기',
      outputs: { activate: ui.request('focus', {}) },
    }),
  ),
})
const roots = [ui.ref('team', tool.id, tool.version)]
const lock = {
  catalog: { team: [tool] },
  releases: { team: '1.0.0' },
  providers: [{ ...focus, target: 'editor', build: '1' }],
}
const saved = JSON.parse(JSON.stringify(take(ui.pack(roots, lock))))
assert.deepEqual(take(restore(saved, lock)), saved)
assert.equal(ui.pack(roots, { ...lock, providers: [] }).ok, false)
assert.equal(restore(saved, { ...lock, providers: [{ ...lock.providers[0], build: '2' }] }).ok, false)
const compiled = take(ui.compile(tool, saved.catalog, { providers: lock.providers }))
const prediction = compiled.prepare({ inputs: { status: { canFocus: true } } }, { mode: 'prediction' })
assert.equal(prediction.ok, false)
assert.equal(prediction.error.code, 'ui.unsupported')
for (const mode of ['live', 'sample', 'play', 'design', 'history']) {
  let calls = 0
  const session = take(
    take(
      compiled.prepare(
        {
          inputs: { status: { canFocus: true } },
          id: 'probe',
          allowed: () => true,
          request(effect) {
            calls++
            assert.deepEqual(effect.ref, focus)
            assert.deepEqual(Object.keys(effect.args), [])
            return { id: effect.id, state: 'rejected', code: 'panel.stale' }
          },
        },
        { mode },
      ),
    ).commit(),
  )
  const target = session.read().children[0]
  const result = session.dispatch(target.key, 'activate')
  assert.equal(calls, mode === 'live' ? 1 : 0)
  if (mode === 'live') assert.equal(take(result).results[0].state, 'rejected')
  else {
    assert.equal(result.ok, false)
    const inert = mode === 'design' || mode === 'history'
    assert.equal(result.error.code, inert ? 'ui.stale' : 'ui.denied')
  }
  session.revoke()
  assert.equal(session.read(), null)
  assert.equal(session.dispatch(target.key, 'activate').ok, false)
  session.dispose()
}
console.log('PASS public SDK reference values, fixtures, UI bundle, modes and rejected receipt')
console.log(
  'Not exercised: proposed editor ports, actual canvas actions, permissions, restore or performance',
)
