// Usage: node --import tsx packages/editor/tests/bound-integration.mjs A1 A2 B1 B2 C1 C2
// This is the receiving editor, not the six independent authors. No authored
// JavaScript is imported. Each path names one UTF-8 library written by the SDK.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import * as React from 'react'
import { defineWorld } from '../../engine/src/world.ts'
import { Editor } from '../src/model/editor.ts'
import { defineWorkspace } from '../src/model/workspace.ts'
import { boundSource } from '../src/model/registry.ts'
import { planImport, readKit, reviewKit } from '../src/panels/library.ts'
import { registerProjectTools } from '../src/project.ts'
import { panelMounts } from '../src/host/panel-mount.ts'
import { noAccess, ownerAccess } from '../src/host/panel-source.ts'
import { Scene } from '../src/host/scene.ts'
import { Sessions } from '../src/host/sessions.ts'
import cases from '../../../docs/features/semantic-spatial-interface/v3/panel-contract-cases.json' with { type: 'json' }
import layout from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import world from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }

const args = process.argv.slice(2)
const paths = args.length
  ? args
  : ['a', 'b', 'c'].flatMap((task) =>
      ['everlight', 'user'].map(
        (team) =>
          new URL(
            '../../../examples/interface-v3/panels/kits/' + task + '-' + team + '.json',
            import.meta.url,
          ),
      ),
    )
assert.equal(paths.length, 6, 'Supply exactly six kits in order A1 A2 B1 B2 C1 C2')
const kits = paths.map((path) => {
  const kit = readKit(JSON.parse(readFileSync(path, 'utf8')))
  assert.equal(kit.version, 2)
  assert.equal(kit.panels.length, 0)
  assert.equal(kit.canvases.length, 0)
  assert.equal(kit.boundPanels?.length, 1)
  return kit
})
const readonly = { read: () => true, write: () => false }
const take = (r) => {
  assert.ok(r.ok, JSON.stringify(r.error))
  return r.value
}
const record = (node) => (node && !node.props.hidden ? [node, ...node.children.flatMap(record)] : [])
const visible = (host) => record(host.read())
const controls = (host) => visible(host).filter((n) => n.kind === 'control')
const text = (host) =>
  visible(host)
    .filter((n) => n.kind === 'text')
    .map((n) => n.props.text)
const ready = (sample) => {
  assert.equal(sample?.state, 'ready')
  return sample.value
}
// Observe the exact JSON published to the UI session, independently of its label,
// port spelling and layout. Only the test harness can inspect these publications.
const published = (host) => JSON.parse(host.signature)
const port = (host, op, where = () => true) => {
  const match = Object.entries(host.panel.plan.reads).find(([, r]) => r.op === op && where(r))
  assert.ok(match, 'missing read ' + op)
  return match[0]
}
const sample = (host, op, where) => published(host)[port(host, op, where)]
const value = (host, op, where) => ready(sample(host, op, where))
const number = (host, key) => value(host, 'run.number', (r) => r.component === key)
const cause = (host, key) =>
  value(host, 'run.cause', (r) => host.panel.plan.reads[r.field].component === key)
const rows = (host) => value(host, 'play.instances')
const byLabel = (host, label) => rows(host).find((p) => p.label === label)
const receipt = (host) => host.inspect().receipt
const inputs = (host) => controls(host).filter((n) => ['textbox', 'spinbutton'].includes(n.props.role))
const buttons = (host) => controls(host).filter((n) => n.props.role === 'button')
const controlName = (node) => String(node.props.name)
const labels = {
  focus: /초점|집중|시점|카메라|focus|바라보기|구조물 보기/i,
  apply: /적용|확정|반영|apply|저장|commit/i,
  cancel: /취소|되돌|cancel|초기화|버리기/i,
  refresh: /갱신|새로|refresh|다시 읽/i,
  restartLatest: /재시작|다시 시작|최신|restart|다시 실행/i,
}
function action(host, command, row) {
  // Prefer the declaration's actual output contract. Repeated row identity
  // is the key emitted by this mount, never its visual order.
  const parts = new Set()
  function visit(x) {
    if (!x || typeof x !== 'object') return
    const activate = x.outputs?.activate
    if ((activate?.request?.port ?? activate?.emit?.port) === command) parts.add(x.key)
    Object.values(x).forEach(visit)
  }
  visit(host.panel.bundle.catalog)
  const choices = buttons(host).filter(
    (n) => !row || n.key.includes(encodeURIComponent(JSON.stringify(row.key))),
  )
  return (
    choices.find((n) => labels[command].test(controlName(n))) ??
    choices.find((n) => parts.has(n.source.part))
  )
}
function press(host, command, row) {
  const node = action(host, command, row)
  assert.ok(
    node,
    'missing ' + command + ' within ' + JSON.stringify(buttons(host).map((n) => [n.key, n.props.name])),
  )
  assert.ok(node.props.name)
  assert.ok(!node.props.disabled, command + ' disabled')
  const held = host.begin(node)
  assert.ok(held)
  assert.equal(host.release(held), true)
}
function blocked(host, command, row) {
  const node = action(host, command, row)
  const before = host.inspect().requests
  if (node) assert.equal(host.dispatch(node), false, command + ' should not activate')
  assert.equal(host.inspect().requests, before)
}
const close = (editor, id) => take(editor.layout([{ kind: 'close', id }], editor.canvasOf(id)))
const access = (editor, policy) => panelMounts(editor).restrict(policy)
const add = (editor, kind, id) => take(editor.addTool(kind, undefined, id))
const stage = {
  terrain: { positions: new Float32Array(), indices: new Uint32Array() },
  noise: new Uint8Array(),
  sections: [],
  rocks: [],
  plants: [],
}

async function setup(t, kit, project, { twin = false } = {}) {
  const panel = kit.boundPanels[0]
  let prepare = async () => {}
  const compile = async () => {
    await prepare()
    return stage
  }
  const delay = () => {
    const started = Promise.withResolvers(),
      done = Promise.withResolvers()
    prepare = () => {
      prepare = async () => {}
      started.resolve()
      return done.promise
    }
    return {
      started: started.promise,
      release: () => done.resolve(),
      fail: () => done.reject(Error('test.compile')),
    }
  }
  const source = structuredClone(defineWorld(world))
  if (twin) {
    const actor = structuredClone(
      source.simulation.game.entities.find((e) => e.id === cases.activity.entity),
    )
    actor.id = cases.activity.window.other
    source.simulation.game.entities.push(actor)
  }
  const base = defineWorkspace(layout)
  const tools = project ? registerProjectTools([], [], [panel]) : undefined
  const e = new Editor(
    base,
    source,
    (v, valid) => scene.install(v, false, valid),
    undefined,
    undefined,
    tools,
  )
  const scene = new Scene(
    {
      update: e.notify,
      error: (err) => {
        throw err
      },
      select: () => {},
    },
    compile,
  )
  const sessions = new Sessions(e, scene, (events) => new Scene(events, compile))
  const mounts = panelMounts(e)
  const attach = (id) => mounts.get(id, boundSource(e.definition(id)), scene, sessions)
  const original = e.workspace.objects.map((t) => t.id)
  if (!project) take(await e.publishLibrary(planImport(reviewKit(e.notes, e.game, kit), {})))
  const id = 'independent'
  take(e.addTool(panel.id, undefined, id, panel.version))
  assert.deepEqual(
    e.workspace.objects.filter((t) => t.id !== id).map((t) => t.id),
    original,
  )
  assert.deepEqual(boundSource(e.definition(id)), panel)
  assert.equal(e.definition(id).renderer, 'bound')
  const host = attach(id)
  const duplicate = () => {
    take(e.layout([{ kind: 'duplicate', id, as: 'copy' }], e.canvasOf(id)))
    return attach('copy')
  }
  const restore = async () => {
    const saved = JSON.parse(JSON.stringify(e.exportLayout()))
    const fresh = new Editor(base, source, async () => {})
    take(fresh.openLayout(saved))
    assert.deepEqual(boundSource(fresh.definition(id)), panel)
    assert.deepEqual(fresh.propertiesOf(id), e.propertiesOf(id))
    const empty = new Sessions(fresh, scene, (events) => new Scene(events, compile))
    const newHost = panelMounts(fresh).get(id, boundSource(fresh.definition(id)), scene, empty)
    assert.equal(newHost.inspect().requests, 0)
    assert.equal(newHost.inspect().last, 'idle')
    assert.equal(newHost.inspect().receipt, undefined)
    assert.equal(published(newHost).draft?.dirty ?? false, false)
    if (panel.plan.restartLatest) assert.deepEqual(rows(newHost), [])
    if (twin) assert.equal(sample(newHost, 'run.events').state, 'stopped')
    close(fresh, id)
    assert.equal(newHost.read(), null)
    await empty.dispose()
  }
  t.after(async () => {
    for (const id of [...mounts.sessions.keys()]) e.instances.release(id)
    e.playback.dispose()
    scene.views.clear()
    await sessions.dispose()
    await scene.dispose()
    assert.equal(mounts.sessions.size, 0)
    assert.equal(host.read(), null)
    assert.equal(host.inspect().subscribers, 0)
  })
  return { e, scene, sessions, id, host, attach, duplicate, delay, restore }
}

async function activity(t, kit, project) {
  const { e, host, id, duplicate, restore } = await setup(t, kit, project)
  const player = e.playback
  add(e, 'console', 'shared')
  take(e.configurePanel(id, { target: 'Corona' }))
  const command = (input) => take(player.command(e.game, input))
  assert.equal(sample(host, 'run.events').state, 'stopped')
  command({ kind: 'start', telemetry: { level: 'detail' } })
  command({ kind: 'pause' })
  command({ kind: 'send', entity: 'Corona', event: 'sunbreak', value: 1 })
  const observations = []
  for (const expected of cases.activity.samples) {
    if (expected.tick) command({ kind: 'step', seconds: 1 })
    const { stages, evaluations, changes, outputs, failures } = expected
    const totals = value(host, 'run.metrics')
    assert.deepEqual(totals, { stages, evaluations, changes, outputs, failures, omitted: 0 })
    const coverage = cause(host, 'opening')
    const opening = number(host, 'opening')
    assert.ok(Math.abs(opening - expected.opening) < 1e-9)
    assert.equal(number(host, 'strength'), expected.strength)
    assert.equal(cause(host, 'strength').coverage, expected.strengthCause)
    assert.equal(coverage.coverage, expected.openingCause)
    assert.equal(coverage.changes.length, expected.tick ? 1 : 0)
    if (expected.tick) {
      assert.equal(coverage.changes[0].before, 0)
      assert.ok(Math.abs(coverage.changes[0].after - 0.2) < 1e-9)
    }
    const history = value(host, 'run.events')
    assert.equal(history.rows.length, 1)
    assert.equal(history.rows[0].name, 'sunbreak')
    assert.ok(text(host).some((x) => String(x).includes('sunbreak')))
    observations.push({ totals, opening, coverage: coverage.coverage, changes: coverage.changes.length })
  }
  const before = structuredClone(player.metrics())
  const copy = duplicate()
  assert.equal(number(copy, 'opening'), number(host, 'opening'))
  close(e, 'copy')
  assert.deepEqual(player.metrics(), before)
  assert.equal(copy.read(), null)
  access(e, { read: (r) => r.op !== 'run.metrics', write: () => false })
  assert.equal(sample(host, 'run.metrics').state, 'unavailable')
  access(e, ownerAccess)
  command({ kind: 'start', telemetry: { level: 'summary' } })
  assert.equal(cause(host, 'opening').coverage, 'summary')
  command({ kind: 'start', telemetry: { level: 'detail', capacity: 1 } })
  command({ kind: 'send', entity: 'Corona', event: 'sunbreak', value: 1 })
  command({ kind: 'step', seconds: 1 })
  assert.equal(cause(host, 'opening').coverage, 'partial')
  command({ kind: 'start' })
  assert.equal(cause(host, 'opening').coverage, 'disabled')
  assert.equal(sample(host, 'run.metrics').state, 'unavailable')
  assert.deepEqual(value(host, 'run.events').rows, [])
  assert.ok(!text(host).some((x) => String(x).includes('sunbreak')))
  close(e, 'shared')
  assert.equal(player.baseline, undefined)
  assert.equal(sample(host, 'run.events').state, 'stopped')
  await restore()
  const twin = await setup(t, kit, !project, { twin: true })
  add(twin.e, 'console', 'shared')
  take(twin.e.configurePanel(twin.id, { target: 'Corona' }))
  const { at, count, last, other } = cases.activity.window
  const run = (input) => take(twin.e.playback.command(twin.e.game, input))
  run({ kind: 'start' })
  run({ kind: 'pause' })
  for (let i = 1; i <= count; i++)
    run({ kind: 'send', entity: at.includes(i) ? 'Corona' : other, event: 'sunbreak', value: i })
  const recent = value(twin.host, 'run.events')
  assert.deepEqual([recent.retained, recent.omitted, recent.matching], [32, 8, 6])
  assert.deepEqual(
    recent.rows.map((e) => Number(e.value)),
    last,
  )
  assert.equal(new Set(recent.rows.map((e) => e.key)).size, 5)
  const visible = text(twin.host).map(String)
  let previous = -1
  for (const n of last) {
    const index = visible.findIndex(
      (s, i) => i > previous && new RegExp('(^|[^0-9])' + n + '([^0-9]|$)').test(s),
    )
    assert.ok(index > previous, JSON.stringify(visible))
    previous = index
  }
  take(twin.e.configurePanel(twin.id, { target: other }))
  assert.ok(!value(twin.host, 'run.events').rows.some((e) => last.includes(Number(e.value))))
  take(twin.e.configurePanel(twin.id, { target: 'Corona' }))
  access(twin.e, noAccess)
  assert.equal(sample(twin.host, 'run.events').state, 'unavailable')
  assert.ok(!text(twin.host).some((x) => String(x).includes('sunbreak')))
  access(twin.e, ownerAccess)
  await twin.restore()
  assert.equal(twin.host.inspect().requests, 0)
  // The same bundle must accept a different retention limit. No edits to the
  // package, renderer, controller, UI body or shared SDK are allowed here.
  const variant = structuredClone(kit)
  const selected = port(twin.host, 'run.events')
  variant.boundPanels[0].plan.reads[selected].limit = 3
  const short = await setup(t, variant, project, { twin: true })
  add(short.e, 'console', 'shared')
  take(short.e.configurePanel(short.id, { target: 'Corona' }))
  const replay = (input) => take(short.e.playback.command(short.e.game, input))
  replay({ kind: 'start' })
  replay({ kind: 'pause' })
  for (let i = 1; i <= count; i++)
    replay({ kind: 'send', entity: at.includes(i) ? 'Corona' : other, event: 'sunbreak', value: i })
  const limited = value(short.host, 'run.events').rows.map((row) => Number(row.value))
  assert.deepEqual(limited, last.slice(0, 3))
  return {
    observations,
    window: [recent.retained, recent.omitted, recent.matching],
    recent: recent.rows.map((e) => Number(e.value)),
    limited,
    writes: twin.host.inspect().applied,
  }
}

async function changeClouds(editor, value) {
  take(
    await editor.edit([
      {
        kind: 'parameter',
        document: 'world',
        revision: editor.game.revision,
        path: 'environment.clouds',
        unit: 'normalized',
        value,
      },
    ]),
  )
}

async function light(t, kit, project) {
  const { e, host, id, scene, duplicate, delay, restore } = await setup(t, kit, project)
  const owner = () => published(host)
  const height = port(host, 'feature.number', (r) => r.field === 'height')
  const haze = port(host, 'world.parameter', (r) => r.path === 'environment.haze')
  const clouds = port(host, 'world.parameter', (r) => r.path === 'environment.clouds')
  const fields = () => owner().draft.fields
  const data = () => ({
    height: ready(owner()[height]).current,
    haze: ready(owner()[haze]).current,
    clouds: ready(owner()[clouds]).current,
    revision: e.game.revision,
  })
  const { start, apply, undo, view, otherView, poses } = cases.light
  const edit = (label, raw) => {
    const input = inputs(host).find((n) => controlName(n) === label)
    assert.ok(input && !input.props.disabled, label)
    assert.ok(host.dispatch(input, 'edit', { raw }))
    assert.equal(inputs(host).find((n) => controlName(n) === label)?.props.value, raw)
  }
  const fake = (id, instance) => ({
    id,
    instance,
    visible: true,
    canvas: { isConnected: true },
    abort: new AbortController(),
  })
  for (const key of [otherView, view]) {
    add(e, 'viewport', key)
    scene.views.set(key, fake(key, scene.views.size + 1))
  }
  const target = scene.views.get(view)
  const other = scene.views.get(otherView)
  blocked(host, 'focus')
  take(e.configurePanel(id, { view }))
  assert.deepEqual(data(), start)
  assert.equal(ready(owner()[height]).unit, 'm')
  assert.equal(ready(owner()[haze]).max, 3)
  assert.deepEqual(new Set(Object.keys(fields())), new Set([height, haze]))
  const fieldLabel = (v) => controlName(inputs(host).find((n) => Number(n.props.value) === v))
  const tower = fieldLabel(470),
    fog = fieldLabel(1)
  assert.notEqual(tower, fog)
  edit(tower, '-')
  assert.ok(fields()[height].canEdit && fields()[height].error)
  blocked(host, 'apply')
  edit(tower, '512')
  edit(fog, '4')
  assert.ok(fields()[haze].canEdit && fields()[haze].error)
  assert.equal(owner().status.canApply, false)
  blocked(host, 'apply')
  assert.deepEqual(data(), start)
  press(host, 'cancel')
  assert.deepEqual(data(), start)
  assert.equal(owner().draft.dirty, false)
  assert.equal(host.inspect().requests, 0)

  const destinations = []
  for (const [entity, pose] of Object.entries(poses)) {
    e.select('scene', entity)
    press(host, 'focus')
    assert.equal(receipt(host).state, 'applied')
    const actual = target.camera.pose()
    assert.equal(actual.fov, pose.fov)
    for (const k of ['eye', 'target'])
      assert.ok(actual[k].every((n, i) => Math.abs(pose[k][i] - n) < 1e-9))
    destinations.push(actual)
    assert.equal(other.camera, undefined)
    assert.deepEqual(data(), start)
  }
  const oldCamera = target.camera
  const stale = () => {
    const held = host.begin(action(host, 'focus'))
    assert.ok(held)
    return held
  }
  e.select('scene', 'west-guard')
  let held = stale()
  e.select('scene', 'east-guard')
  e.select('scene', 'west-guard')
  assert.equal(host.release(held), false)
  assert.equal(target.camera, oldCamera)
  for (const lose of ['visible', 'connected', 'replace']) {
    held = stale()
    if (lose === 'visible') target.visible = false
    if (lose === 'connected') target.canvas.isConnected = false
    if (lose === 'replace') scene.views.set(view, fake(view, 88))
    e.notify()
    if (lose !== 'replace') blocked(host, 'focus')
    assert.equal(host.release(held), false)
    assert.equal(other.camera, undefined)
    target.visible = target.canvas.isConnected = true
    scene.views.set(view, target)
    e.notify()
  }
  held = stale()
  access(e, readonly)
  assert.equal(host.release(held), false)
  assert.equal(target.camera, oldCamera)
  assert.ok(Object.values(fields()).every((f) => !f.canEdit && !f.raw && !f.error))
  blocked(host, 'apply')
  blocked(host, 'focus')
  access(e, { read: () => true, write: (op) => op === 'focus' })
  press(host, 'focus')
  assert.equal(host.inspect().applied, 3)
  blocked(host, 'apply')
  access(e, ownerAccess)
  edit(tower, '512')
  const copy = duplicate()
  assert.equal(published(copy).draft.dirty, false)
  assert.equal(published(copy).draft.fields[height].raw, '470')
  close(e, 'copy')
  edit(fog, '0.7')
  press(host, 'apply')
  const pending = receipt(host)
  assert.equal(pending.state, 'pending')
  await settle()
  assert.equal(host.receipt(pending.id).state, 'applied')
  const committed = data()
  assert.deepEqual(committed, apply)
  const retry = {
    id: pending.id,
    ref: { pkg: 'editor', id: 'apply', version: 1 },
    origin: 'retry',
    args: {},
  }
  assert.equal(host.request(retry).state, 'applied')
  assert.equal(host.request({ ...retry, args: { path: 'environment.clouds' } }).state, 'rejected')
  assert.equal(e.game.revision, 1)
  e.select('scene', 'east-guard')
  assert.equal(data().height, 470)
  e.select('scene', 'west-guard')
  take(await e.travelGame('undo'))
  assert.deepEqual(data(), undo)

  edit(tower, '517')
  e.select('scene', 'east-guard')
  assert.equal(owner().draft.conflict, true)
  assert.equal(fields()[height].raw, '517')
  blocked(host, 'apply')
  press(host, 'cancel')
  e.select('scene', 'west-guard')
  edit(fog, '0.8')
  await changeClouds(e, 0.81)
  assert.ok(owner().draft.conflict)
  blocked(host, 'apply')
  assert.equal(data().haze, 1)
  press(host, 'cancel')
  const gate = delay()
  edit(tower, '519')
  press(host, 'apply')
  await gate.started
  const delayed = receipt(host)
  access(e, noAccess)
  gate.release()
  await settle()
  assert.equal(host.receipt(delayed.id), undefined)
  assert.equal(owner().draft.dirty, false)
  assert.equal(sample(host, 'feature.number').state, 'unavailable')
  access(e, ownerAccess)
  assert.equal(data().height, 470)
  assert.equal(data().revision, 3)
  edit(tower, '521')
  await restore()
  const afterRevocation = data()
  press(host, 'cancel')
  const beforeDelete = target.camera
  const staleTarget = stale()
  take(
    await e.edit([{ kind: 'remove', id: 'west-guard', document: 'world', revision: e.game.revision }]),
  )
  assert.equal(host.release(staleTarget), false)
  assert.equal(target.camera, beforeDelete)
  assert.equal(sample(host, 'selection.feature').state, 'empty')
  blocked(host, 'focus')
  assert.equal(host.inspect().applied, 4)
  return { camera: destinations, committed, afterRevocation, applied: host.inspect().applied }
}

async function comparison(t, kit, project) {
  const { e, host, sessions, delay, duplicate, restore } = await setup(t, kit, project)
  for (const name of ['a', 'b', 'unopened']) add(e, 'play', name)
  sessions.sync()
  assert.deepEqual(rows(host), [])
  const [a, b] = ['a', 'b'].map((id) => sessions.player(id))
  await settle()
  assert.ok(!a.loading && !b.loading)
  for (const [index, owner] of [a, b].entries()) {
    const run = owner.scene.runtime
    for (let i = 0; i <= index; i++) take(run.trySend('sunbreak', i + 1, 'Corona'))
    run.seekFrame((index + 1) * 24)
    run.draw()
  }
  const before = host.inspect().publications
  e.notify()
  assert.equal(host.inspect().publications, before)
  assert.equal(rows(host).filter((p) => p.different).length, 0)
  assert.equal(sessions.metrics().live.length, 2)
  assert.ok(rows(host).every((row) => row.tick === 0 && row.inputs === 0))
  press(host, 'refresh')
  assert.deepEqual(
    rows(host).map((row) => [row.tick, row.inputs]),
    [
      [1e6, 1],
      [2e6, 2],
    ],
  )
  await changeClouds(e, cases.comparison.clouds)
  const shape = () =>
    rows(host).map(({ label, baseline, tick, inputs }) => ({
      label: label.toUpperCase(),
      baseline,
      tick,
      inputs,
    }))
  assert.deepEqual(shape(), cases.comparison.before)
  assert.equal(rows(host).filter((p) => p.different).length, 2)
  const bFrame = b.scene.runtime.displayed
  const first = byLabel(host, 'a')
  const copy = duplicate()
  assert.notEqual(byLabel(copy, 'a').key, first.key)
  const pendingRow = host.begin(action(host, 'restartLatest', first))
  assert.ok(pendingRow)
  access(e, readonly)
  assert.equal(host.release(pendingRow), false)
  assert.ok(rows(host).every((p) => !p.canRestart))
  blocked(host, 'restartLatest', byLabel(host, 'a'))
  assert.equal(host.inspect().requests, 0)
  access(e, { read: (_r, key) => !key?.startsWith('b/'), write: () => false })
  assert.deepEqual(
    rows(host).map((p) => p.label),
    ['a'],
  )
  access(e, ownerAccess)
  assert.notEqual(byLabel(host, 'a').key, first.key)
  assert.equal(sessions.metrics().live.length, 2)
  const failures = []
  for (const fault of ['install', 'revoke']) {
    const gate = delay()
    const prev = a.scene.runtime.displayed
    const from = byLabel(host, 'a')
    press(host, 'restartLatest', from)
    const pending = receipt(host)
    assert.equal(pending.state, 'pending')
    await gate.started
    assert.ok(byLabel(host, 'a').loading)
    blocked(host, 'restartLatest', byLabel(host, 'a'))
    assert.equal(host.inspect().applied, 0)
    if (fault === 'revoke') {
      access(e, noAccess)
      gate.release()
    } else gate.fail()
    await settle()
    assert.equal(a.scene.runtime.displayed, prev)
    assert.equal(b.scene.runtime.displayed, bFrame)
    if (fault === 'revoke') {
      assert.equal(host.receipt(pending.id), undefined)
      assert.equal(sample(host, 'play.instances').state, 'unavailable')
      access(e, ownerAccess)
      failures.push('revoked')
    } else {
      assert.equal(host.receipt(pending.id).state, 'failed')
      assert.equal(host.receipt(pending.id).code, 'panel.install')
      failures.push(host.receipt(pending.id).code)
    }
    assert.deepEqual(shape(), cases.comparison.before)
  }
  const target = byLabel(host, 'a')
  const other = byLabel(host, 'b')
  press(host, 'restartLatest', target)
  const pending = receipt(host)
  await settle()
  assert.equal(host.receipt(pending.id).state, 'applied')
  assert.equal(host.inspect().applied, 1)
  assert.deepEqual(shape(), cases.comparison.after)
  assert.deepEqual(
    rows(host)
      .filter((p) => p.different)
      .map((p) => p.label),
    ['b'],
  )
  assert.deepEqual(byLabel(host, 'b'), other)
  assert.notEqual(byLabel(host, 'a').key, target.key)
  assert.equal(b.scene.runtime.displayed, bFrame)
  assert.equal(e.game.revision, 1)
  const repeat = {
    id: pending.id,
    origin: 'retry',
    ref: { pkg: 'editor', id: 'restartLatest', version: 1 },
    args: { key: target.key },
  }
  assert.equal(host.request(repeat).state, 'applied')
  assert.equal(
    host.request({ ...repeat, id: pending.id + '/foreign', args: { key: byLabel(copy, 'b').key } })
      .state,
    'rejected',
  )
  assert.equal(host.inspect().applied, 1)
  assert.equal(sessions.metrics().live.length, 2)
  const after = shape()
  assert.equal(buttons(host).filter((n) => labels.restartLatest.test(controlName(n))).length, 1)
  await restore()
  close(e, 'copy')
  take(e.tab({ kind: 'transfer', tool: 'a' }))
  sessions.sync()
  assert.equal(sessions.player('a'), a)
  assert.deepEqual(shape(), after)
  take(e.tab({ kind: 'close', id: e.canvasOf('a') }))
  assert.deepEqual(rows(host), [other])
  assert.equal(sessions.metrics().live.length, 1)
  close(e, 'independent')
  assert.equal(sessions.player('b'), b)
  assert.equal(b.scene.runtime.displayed, bFrame)
  // A restart may be waiting for a renderer while the same position receives
  // another owner or the document advances. Neither can consume the late result.
  const next = await setup(t, kit, !project)
  add(next.e, 'play', 'a')
  add(next.e, 'play', 'b')
  next.sessions.sync()
  const old = next.sessions.player('a')
  const retained = next.sessions.player('b')
  await settle()
  await changeClouds(next.e, 0.72)
  const frame = old.scene.runtime.displayed
  for (const cause of ['revision', 'replacement']) {
    const gate = next.delay()
    press(next.host, 'restartLatest', byLabel(next.host, 'a'))
    const pending = receipt(next.host)
    await gate.started
    if (cause === 'revision') await changeClouds(next.e, 0.61)
    else {
      close(next.e, 'a')
      add(next.e, 'play', 'a')
      next.sessions.sync()
      const fresh = next.sessions.player('a')
      assert.notEqual(fresh, old)
      await settle()
      assert.equal(fresh.baseline.revision, 2)
    }
    gate.release()
    await settle()
    const result = next.host.receipt(pending.id)
    assert.equal(result.state, 'rejected')
    assert.equal(result.code, 'panel.stale')
    failures.push(cause + ':' + result.code)
    if (cause === 'revision') assert.equal(old.scene.runtime.displayed, frame)
    else assert.equal(byLabel(next.host, 'a').baseline, 2)
  }
  assert.equal(next.host.inspect().applied, 0)
  // Recreating A has reversed the iteration order. The second row must now
  // update A without reusing a prior row key or touching the first player.
  await changeClouds(next.e, 0.58)
  assert.deepEqual(
    rows(next.host).map((p) => p.label),
    ['b', 'a'],
  )
  const firstFrame = retained.scene.runtime.displayed
  press(next.host, 'restartLatest', byLabel(next.host, 'a'))
  await settle()
  const reordered = rows(next.host).map((p) => [p.label, p.baseline])
  assert.deepEqual(reordered, [
    ['b', 0],
    ['a', 3],
  ])
  assert.equal(retained.scene.runtime.displayed, firstFrame)
  return {
    after,
    failures,
    reordered,
    applied: host.inspect().applied,
    remaining: sessions.metrics().live.length,
  }
}

const globals = {
  React,
  document: new EventTarget(),
  requestAnimationFrame: () => 1,
  cancelAnimationFrame: () => {},
}
const installed = Object.keys(globals).filter((k) => !(k in globalThis))
for (const k of installed)
  Object.defineProperty(globalThis, k, { configurable: true, value: globals[k] })
after(() => {
  for (const k of installed) Reflect.deleteProperty(globalThis, k)
})

for (const [i, kit] of kits.slice(2, 4).entries()) {
  test('Same editor reopens and revokes held input: ' + kit.boundPanels[0].id, async (t) => {
    const { e, id, host, attach } = await setup(t, kit, i === 0)
    const height = port(host, 'feature.number', (r) => r.field === 'height')
    function edit(panel, current, raw) {
      const input = inputs(panel).find((n) => Number(n.props.value) === current)
      assert.ok(input && panel.dispatch(input, 'edit', { raw }))
    }
    edit(host, 470, '512')
    press(host, 'apply')
    await settle()
    const first = receipt(host)
    assert.equal(first.state, 'applied')
    assert.equal(e.game.revision, 1)
    edit(host, 512, '555')
    assert.ok(published(host).draft.dirty)
    const held = host.begin(action(host, 'apply'))
    assert.ok(held)

    // Reopening the identical layout is a session boundary even if every ID survives.
    take(e.openLayout(JSON.parse(JSON.stringify(e.exportLayout()))))
    assert.equal(host.release(held), false)
    assert.equal(host.read(), null)
    assert.equal(host.receipt(first.id), undefined)
    const fresh = attach(id)
    assert.notEqual(fresh, host)
    assert.equal(fresh.inspect().requests, 0)
    assert.equal(receipt(fresh), undefined)
    assert.equal(fresh.receipt(first.id), undefined)
    assert.equal(published(fresh).draft.dirty, false)
    assert.equal(published(fresh).draft.fields[height].raw, '512')
    assert.equal(e.game.revision, 1)

    edit(fresh, 512, '520')
    press(fresh, 'apply')
    await settle()
    assert.equal(receipt(fresh).state, 'applied')
    assert.notEqual(receipt(fresh).id, first.id)
    assert.equal(ready(published(fresh)[height]).current, 520)
    assert.equal(e.game.revision, 2)
  })
}

for (const [i, run] of [activity, light, comparison].entries()) {
  const pair = kits.slice(2 * i, 2 * i + 2)
  test('Existing editor and both Foundations: ' + run.name, { timeout: 30000 }, async (t) => {
    const [one, two] = pair.map((k) => k.boundPanels[0])
    assert.notEqual(one.id, two.id)
    assert.deepEqual(one.plan, two.plan)
    const body = (p) => p.bundle.catalog[p.bundle.roots[0].pkg].find((d) => d.id === p.id).body
    assert.notDeepEqual(body(one), body(two))
    const a = await run(t, pair[0], true)
    const b = await run(t, pair[1], false)
    assert.deepEqual(a, b)
    t.diagnostic(
      JSON.stringify({
        ids: [one.id, two.id],
        checks: cases.gates[['activity', 'light', 'comparison'][i]],
        observed: a,
      }),
    )
  })
}
