import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { defineWorld } from '../../engine/src/world'
import type { Compiler } from '../../engine/src/runtime'
import { Scene } from '../src/host/scene'
import { Sessions } from '../src/host/sessions'
import { editorSource } from '../src/host/bound'
import { readOrder, type Samples, type PanelSource } from '../src/host/panel-source'
import type { View } from '../src/host/view'
import { Editor } from '../src/model/editor'
import { defineWorkspace } from '../src/model/workspace'
import type { Cause, EventWindow, NumberField, Plan, Player, RunMetrics } from '../src/panels'
import { plans } from '../../../docs/features/semantic-spatial-interface/v3/panel-contract'
import cases from '../../../docs/features/semantic-spatial-interface/v3/panel-contract-cases.json' with { type: 'json' }
import layout from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import world from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }

const ok = () => true
function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { promise, resolve, reject }
}
function fixture(t: TestContext) {
  const globals = {
    React,
    document: new EventTarget(),
    cancelAnimationFrame: () => {},
    requestAnimationFrame: () => 1,
  }
  const installed = Object.keys(globals).filter((key) => !(key in globalThis))
  for (const key of installed)
    Object.defineProperty(globalThis, key, { configurable: true, value: Reflect.get(globals, key) })
  // Keep the real Runtime, Timeline, Editor, StageGroup, Sessions and HUD.
  // Substitute only the platform compiler. No surface or worker is opened.
  let prepare: () => Promise<void> = async () => {}
  const compile: Compiler = async () => {
    await prepare()
    return {
      terrain: { positions: new Float32Array(), indices: new Uint32Array() },
      noise: new Uint8Array(),
      sections: [],
      rocks: [],
      plants: [],
    }
  }
  const boreal = structuredClone(defineWorld(world))
  const twin = structuredClone(
    boreal.simulation!.game.entities.find((e) => e.id === cases.activity.entity)!,
  )
  twin.id = cases.activity.window.other
  boreal.simulation!.game.entities.push(twin)
  const editor: Editor = new Editor(defineWorkspace(layout), boreal, (world, valid) =>
    scene.install(world, false, valid),
  )
  const scene: Scene = new Scene(
    {
      update: () => editor.notify(),
      error: (e) => {
        throw e
      },
      select: () => {},
    },
    compile,
  )
  const sessions = new Sessions(editor, scene, (events) => new Scene(events, compile))
  t.after(async () => {
    editor.playback.dispose()
    scene.views.clear()
    await sessions.dispose()
    await scene.dispose()
    for (const key of installed) Reflect.deleteProperty(globalThis, key)
  })
  function delayed() {
    const start = deferred()
    const go = deferred()
    prepare = async () => {
      prepare = async () => {}
      start.resolve()
      await go.promise
    }
    return {
      started: start.promise,
      release: () => go.resolve(),
      fail: () => go.reject(Error('load fault')),
    }
  }
  function source(plan: Plan) {
    return editorSource(editor, scene, sessions, 'following', plan)
  }
  return { editor, scene, sessions, source, delayed }
}
function capture(source: PanelSource, plan: Plan) {
  const values: Samples = {}
  for (const name of readOrder(plan.reads))
    values[name] = source.read(plan.reads[name], plan.reads, values)
  return {
    values,
    value<T>(key: string): T {
      const result = values[key]
      assert.equal(result?.ready, true, key + ' ' + result?.state)
      return result.value as T
    },
  }
}

test('PA01–04: shared execution distinguishes delivery, committed field changes and missing collection', (t) => {
  const { editor, source } = fixture(t)
  const { activity } = plans
  const panel = source(activity)
  const run = editor.playback
  editor.entities.set('canvas/' + editor.canvasOf('following'), 'Corona')
  assert.equal(capture(panel, activity).values.opening.state, 'stopped')
  const command = (input: unknown) => assert.ok(run.command(editor.game, input).ok)
  // Use the unmodified scene for the exact aggregate counts.
  editor.game = { ...editor.game, world: defineWorld(world) }
  command({ kind: 'start', telemetry: { level: 'detail' } })
  command({ kind: 'pause' })
  command({ kind: 'send', entity: 'Corona', event: 'sunbreak', value: 1 })
  for (const expected of cases.activity.samples) {
    if (expected.tick) command({ kind: 'step', seconds: 1 })
    const before = run.metrics()
    const sample = capture(panel, activity)
    assert.deepEqual(run.metrics(), before)
    const { stages, evaluations, changes, outputs, failures } = expected
    assert.deepEqual(sample.value<RunMetrics>('totals'), {
      stages,
      evaluations,
      changes,
      outputs,
      failures,
      omitted: 0,
    })
    assert.equal(sample.value('strength'), expected.strength)
    assert.ok(Math.abs(sample.value<number>('opening') - expected.opening) < 1e-9)
    assert.equal(sample.value<Cause>('strength-cause').coverage, expected.strengthCause)
    const cause = sample.value<Cause>('opening-cause')
    assert.equal(cause.coverage, expected.openingCause)
    assert.equal(cause.changes.length, expected.tick ? 1 : 0)
    if (expected.tick) {
      assert.equal(cause.changes[0].before, 0)
      assert.ok(Math.abs(cause.changes[0].after - 0.2) < 1e-9)
    }
    assert.equal(sample.value<EventWindow>('history').rows.length, 1)
  }
  command({ kind: 'start', telemetry: { level: 'detail', capacity: 1 } })
  command({ kind: 'send', entity: 'Corona', event: 'sunbreak', value: 1 })
  command({ kind: 'step', seconds: 1 })
  const partial = capture(panel, activity).value<Cause>('opening-cause')
  assert.equal(partial.coverage, 'partial')
  assert.ok(partial.omitted > 0)
  command({ kind: 'start', telemetry: { level: 'summary' } })
  assert.equal(capture(panel, activity).value<Cause>('opening-cause').coverage, 'summary')
  command({ kind: 'start' })
  const off = capture(panel, activity)
  assert.equal(off.values.totals.state, 'unavailable')
  assert.equal(off.value<Cause>('opening-cause').coverage, 'disabled')
  assert.deepEqual(off.value<EventWindow>('history').rows, [])
  command({ kind: 'stop' })
  assert.equal(capture(panel, activity).values.history.state, 'stopped')
})

test('PA03: retention is global and matching precedes limit, including ties and a new run', (t) => {
  const { editor, source } = fixture(t)
  const { activity } = plans
  const panel = source(activity)
  const run = editor.playback
  const { at, last, other } = cases.activity.window
  editor.entities.set('canvas/' + editor.canvasOf('following'), 'Corona')
  const command = (input: unknown) => assert.ok(run.command(editor.game, input).ok)
  command({ kind: 'start' })
  command({ kind: 'pause' })
  const snapshots = new Set<string>()
  for (let i = 1; i <= 40; i++) {
    command({ kind: 'send', entity: at.includes(i) ? 'Corona' : other, event: 'sunbreak', value: i })
    snapshots.add(panel.stamp())
  }
  assert.equal(snapshots.size, 40)
  const window = capture(panel, activity).value<EventWindow>('history')
  assert.deepEqual([window.retained, window.omitted, window.matching], [32, 8, 6])
  assert.deepEqual(
    window.rows.map((x) => Number(x.value)),
    last,
  )
  const smaller = structuredClone(activity)
  smaller.reads.history.limit = 3
  assert.deepEqual(capture(panel, smaller).value<EventWindow>('history').rows, window.rows.slice(0, 3))
  command({ kind: 'restart' })
  command({ kind: 'send', entity: 'Corona', event: 'sunbreak', value: 34 })
  const after = capture(panel, activity).value<EventWindow>('history')
  assert.equal(after.omitted, 0)
  assert.equal(after.rows.length, 1)
  assert.ok(!window.rows.some((r) => r.key === after.rows[0].key))
})

test('PB01–02: the owner validates both numeric fields and commits one undoable revision', async (t) => {
  const { editor, source, delayed } = fixture(t)
  const { light } = plans
  const { height, haze, clouds } = light.reads
  const panel = source(light)
  const sample = () => capture(panel, light)
  const current = () => ['height', 'haze', 'clouds'].map((k) => sample().value<NumberField>(k).current)
  assert.deepEqual(current(), [470, 1, 0.47])
  assert.equal(sample().value<NumberField>('height').unit, 'm')
  assert.equal(sample().value<NumberField>('haze').max, 3)
  const changes = [
    { read: height, value: 512 },
    { read: haze, value: 0.7 },
  ]
  await assert.rejects(panel.apply([changes[0], { read: haze, value: 4 }], ok), /panel.denied/)
  await assert.rejects(panel.apply([{ read: clouds, value: 0.82 }], ok), /panel.denied/)
  const hold = delayed()
  let valid = true
  const pending = panel.apply(changes, () => valid)
  await hold.started
  valid = false
  hold.release()
  await assert.rejects(pending, /panel.stale/)
  assert.equal(editor.game.revision, 0)
  assert.deepEqual(current(), [470, 1, 0.47])
  await panel.apply(changes, ok)
  assert.equal(editor.game.revision, 1)
  assert.deepEqual(current(), [512, 0.7, 0.47])
  editor.select('scene', 'east-guard')
  assert.deepEqual(current(), [470, 0.7, 0.47])
  editor.select('scene', 'west-guard')
  assert.ok((await editor.travelGame('undo')).ok)
  assert.equal(editor.game.revision, 2)
  assert.deepEqual(current(), [470, 1, 0.47])
})

test('PB03–04: focus targets exactly one linked, connected and visible view', (t) => {
  const { editor, scene, source } = fixture(t)
  const { light } = plans
  const panel = source(light)
  const makeView = (id: string, instance: number) =>
    ({
      id,
      instance,
      visible: true,
      canvas: { isConnected: true },
      abort: new AbortController(),
    }) as View
  const other = makeView('other', 1)
  const selected = makeView('view', 2)
  scene.views.set('other', other)
  scene.views.set('view', selected)
  assert.equal(capture(panel, light).values.camera.state, 'empty')
  t.mock.method(editor, 'propertiesOf', () => ({ view: 'view' }))
  const version = panel.guard()
  for (const [id, expected] of Object.entries(cases.light.poses)) {
    editor.select('scene', id)
    panel.focus(id, 'view')
    const pose = selected.camera!.pose()
    assert.equal(pose.fov, 47)
    for (const k of ['eye', 'target'] as const)
      assert.ok(pose[k].every((n, i) => Math.abs(n - expected[k][i]) < 1e-9))
    assert.equal(other.camera, undefined)
  }
  assert.equal(editor.game.revision, 0)
  assert.throws(() => panel.focus('east-guard', 'other'), /panel.stale/)
  selected.visible = false
  assert.throws(() => panel.focus('east-guard', 'view'), /panel.stale/)
  selected.visible = true
  Object.defineProperty(selected.canvas, 'isConnected', { value: false })
  assert.equal(capture(panel, light).values.camera.state, 'empty')
  editor.select('scene', 'west-guard')
  scene.views.set('view', makeView('view', 3))
  assert.notEqual(panel.guard(), version)
})

async function players(t: TestContext) {
  const context = fixture(t)
  const { editor, source, sessions } = context
  editor.game = { ...editor.game, world: defineWorld(world) }
  const panel = source(plans.comparison)
  const rows = () => capture(panel, plans.comparison).value<Player[]>('copies')
  for (const id of ['a', 'b', 'unopened']) {
    const result = editor.addTool('play', undefined, id)
    assert.ok(result.ok, JSON.stringify(result))
  }
  sessions.sync()
  assert.deepEqual(rows(), [])
  const [a, b] = ['a', 'b'].map((id) => sessions.player(id))
  await new Promise<void>((resolve) => {
    const stop = editor.subscribe(() => {
      if (!a.loading && !b.loading) {
        stop()
        resolve()
      }
    })
  })
  const stamp = panel.stamp()
  for (const [i, p] of [a, b].entries()) {
    const run = p.scene.runtime
    for (let n = 0; n <= i; n++) assert.ok(run.trySend('sunbreak', n + 1, 'Corona').ok)
    run.seekFrame((i + 1) * 24)
    run.draw()
  }
  assert.equal(panel.stamp(), stamp)
  const change = async (value: number) =>
    assert.ok(
      (
        await editor.edit([
          {
            kind: 'parameter',
            document: 'world',
            revision: editor.game.revision,
            path: 'environment.clouds',
            unit: 'normalized',
            value,
          },
        ])
      ).ok,
    )
  assert.equal(rows().filter((p) => p.different).length, 0)
  await change(0.82)
  return { ...context, panel, rows, a, b, change }
}

test('PC01, PC02, PC04: inspecting, moving and restarting one copy leaves other owners intact', async (t) => {
  const { panel, editor, sessions, a, b, rows } = await players(t)
  const shape = () =>
    rows().map(({ label, baseline, tick, inputs }) => ({
      label: label.toUpperCase(),
      baseline,
      tick,
      inputs,
    }))
  assert.deepEqual(shape(), cases.comparison.before)
  assert.deepEqual(
    rows()
      .filter((p) => p.different)
      .map((p) => p.label),
    ['a', 'b'],
  )
  assert.equal(sessions.metrics().live.length, 2)
  const [first, second] = rows()
  const unchanged = b.scene.runtime.displayed
  assert.ok(editor.tab({ kind: 'transfer', tool: 'a' }).ok)
  sessions.sync()
  assert.equal(sessions.player('a'), a)
  assert.deepEqual(rows(), [first, second])
  await panel.restart(first.key, ok)
  assert.deepEqual(shape(), cases.comparison.after)
  assert.deepEqual(
    rows()
      .filter((p) => p.different)
      .map((p) => p.label),
    ['b'],
  )
  assert.equal(b.scene.runtime.displayed, unchanged)
  assert.deepEqual(rows()[1], second)
  assert.notEqual(rows()[0].key, first.key)
  await assert.rejects(panel.restart(first.key, ok), /panel.stale/)
  assert.equal(editor.game.revision, 1)
  assert.ok(editor.tab({ kind: 'close', id: editor.canvasOf('a') }).ok)
  assert.deepEqual(rows(), [second])
  assert.equal(sessions.metrics().live.length, 1)
})

test('PC03: revoke, install fault, late revision, competing restart and a same-slot replacement', async (t) => {
  const { panel, editor, sessions, a, rows, change, delayed } = await players(t)
  const [first, second] = rows()
  const before = a.scene.runtime.displayed
  for (const failure of ['revoke', 'install', 'revision']) {
    const wait = delayed()
    let allowed = true
    const pending = panel.restart(first.key, () => allowed)
    await wait.started
    assert.ok(rows()[0].loading)
    assert.equal(rows()[0].canRestart, false)
    await assert.rejects(panel.restart(first.key, ok), /panel.busy/)
    if (failure === 'revoke') allowed = false
    if (failure === 'revision') await change(0.72)
    if (failure === 'install') wait.fail()
    else wait.release()
    await assert.rejects(pending, failure === 'install' ? /panel.install/ : /panel.stale/)
    assert.equal(a.scene.runtime.displayed, before)
    assert.deepEqual(rows(), [first, second])
  }
  // Close the owner, recreate a copy with the same object id and drop the
  // old result even when the replacement sees the same document.
  await sessions.restart(a)
  const [updated] = rows()
  const hold = delayed()
  const pending = panel.restart(updated.key, ok)
  await hold.started
  assert.ok(editor.layout([{ kind: 'close', id: 'a' }]).ok)
  assert.ok(editor.addTool('play', undefined, 'a').ok)
  sessions.sync()
  const replacement = sessions.player('a')
  assert.notEqual(replacement, a)
  hold.release()
  await assert.rejects(pending, /panel.stale/)
  assert.ok(!rows().some((row) => row.key === updated.key))
  assert.deepEqual(
    rows().find((p) => p.label === 'b'),
    second,
  )
})

test('PA04: entity connection precedes pin and scope and does not borrow a missing pin', (t) => {
  const { editor, source } = fixture(t)
  const plan: Plan = { reads: { chosen: { op: 'selection.entity', scope: 'workspace' } } }
  const panel = source(plan)
  const chosen = () => capture(panel, plan)
  editor.entities.set('canvas/' + editor.canvasOf('following'), 'CloudTwin')
  assert.equal(chosen().values.chosen.state, 'empty')
  editor.entities.set('workspace', 'Corona')
  assert.equal(chosen().value('chosen'), 'Corona')
  let pin = 'CloudTwin'
  t.mock.method(editor, 'propertiesOf', (tool: string) =>
    tool === 'following' ? { target: pin } : { target: 'Corona' },
  )
  assert.equal(chosen().value('chosen'), 'CloudTwin')
  pin = 'Missing'
  assert.equal(chosen().values.chosen.state, 'empty')
  editor.notes.bindings = [
    { from: { tool: 'pinned', port: 'selection' }, to: { tool: 'following', port: 'target' } },
  ]
  assert.equal(chosen().value('chosen'), 'Corona')
})
