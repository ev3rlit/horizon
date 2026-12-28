// 01 baseline for the existing contracts. Run from the repository root with node --import tsx.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { component, entity, game } from '../../../packages/engine/src/composition/index.ts'
import { compileWorlds, manageWorlds } from '../../../packages/engine/src/worlds/index.ts'
import { defineWorld } from '../../../packages/engine/src/world.ts'
import { defineWorkspace } from '../../../packages/editor/src/model/workspace.ts'
import { Editor } from '../../../packages/editor/src/model/editor.ts'
import { builtins } from '../../../packages/editor/src/model/registry.ts'
import { validateWires } from '../../../packages/editor/src/panels/bindings.ts'
import { initialPanels, standalone } from '../../../packages/editor/src/live-world/model.ts'
import { TrainingSession } from '../../../packages/editor/src/rl/workspace/session.ts'

const file = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const clone = (value) => JSON.parse(JSON.stringify(value))
const fault = (code) => (error) => error.data?.code === code

async function outputs() {
  const def = { id: 'room', game: game(entity('Target', component('hp', 5))), assets: ['mesh'] }
  const source = { version: 1, definitions: [def] }
  assert.throws(
    () => compileWorlds({ ...source, definitions: [{ ...def, defaultView: 'main' }] }),
    (e) => fault('schema.invalid')(e) && e.message.includes('defaultView'),
  )
  const plan = compileWorlds(source)
  let borrowed = 0
  const live = plan.create({
    async load() {
      borrowed++
      return { value: 'mesh', release: () => borrowed-- }
    },
  })
  const other = plan.create()
  const a = live.instantiate('room', 'A')
  const b = other.instantiate('room', 'A')
  const base = live.stats()
  const draws = []
  let disposed = 0
  const mount = (_, view) => ({
    draw: (f) => draws.push([view.id, f.steps, f.values['Target.hp']]),
    dispose: () => disposed++,
  })
  const spec = { id: 'left', camera: 'main', target: 'display', assets: ['mesh'] }
  try {
    assert.deepEqual(a, b)
    assert.throws(() => live.inspect(b), fault('world.stale'))
    assert.throws(() => live.inspect(clone(a)), fault('world.stale'))
    const before = live.inspect(a)
    const left = await live.openView(a, spec, mount)
    await assert.rejects(live.openView(a, spec, mount), fault('world.duplicate'))
    await assert.rejects(
      live.openView(a, { ...spec, id: 'x', assets: ['other'] }, mount),
      fault('world.asset'),
    )
    const right = await live.openView(
      a,
      { ...spec, id: 'right', target: 'texture', camera: 'unknown' },
      mount,
    )
    live.render(left)
    live.render(right)
    const during = live.stats()
    assert.deepEqual(during, { ...base, views: 2, resources: 1, references: 2 })
    assert.deepEqual(live.inspect(a), before)
    assert.deepEqual(draws, [
      ['left', 0, 5],
      ['right', 0, 5],
    ])
    assert.equal(right.camera, 'unknown') // opaque to the runtime
    live.closeView(left)
    live.render(right)
    live.closeView(right)
    for (let i = 0; i < 100; ++i) live.closeView(await live.openView(a, spec, mount))
    assert.equal(disposed, 102)
    assert.equal(borrowed, 0)
    assert.deepEqual(live.stats(), base)
    const row = manageWorlds(live).frame().worlds[0]
    assert.equal(row.values['Target.hp'], 5)
    console.log('runtime', { a, draws, during, after: live.stats(), disposed, fields: Object.keys(row) })
  } finally {
    live.close()
    other.close()
  }
}

function manager() {
  const client = standalone(parse(file('../../../examples/multi-world-runtime/project.yaml')))
  try {
    const before = client.frame()
    const panels = initialPanels(before)
    const wire = clone(before)
    assert.deepEqual(initialPanels(wire), panels)
    console.log(
      'manager',
      panels,
      wire.worlds.map((row) => [row.handle, row.definition, row.values['Knight.helm']]),
    )
  } finally {
    client.close()
  }
}

function layout() {
  return new Editor(
    defineWorkspace(JSON.parse(file('../spatial-editor/boreal.workspace.json'))),
    defineWorld(JSON.parse(file('../../../examples/studio/worlds/01-boreal.json'))),
    async () => assert.fail('unexpected document install'),
  )
}

async function canvas() {
  const lookup = (id) => builtins.find((p) => p.id === id)
  const wire = {
    from: { tool: 'rl-environments', port: 'decision' },
    to: { tool: 'viewport', port: 'world' },
  }
  assert.deepEqual(lookup('viewport').inputs, [])
  assert.throws(() => validateWires([wire], lookup), fault('binding.port'))
  const editor = layout()
  const reopened = layout()
  const run = {
    id: 'analysis-run',
    attemptId: 'attempt-1',
    phase: 'running',
    revision: 1,
    version: 1,
    generation: 1,
    steps: 0,
    buffered: 0,
    updates: 0,
    canControl: false,
    worldView: { kind: 'spellimals-v1', slots: ['A', 'B'] },
  }
  let answer
  const manager = (notify) => {
    notify({ runs: [run], connected: true, owner: false, instance: 'analysis-manager', skipped: 0 })
    return {
      select: () => () => {},
      worldFrame: () =>
        new Promise((resolve) => {
          answer = resolve
        }),
      close() {},
    }
  }
  let detach
  try {
    assert(editor.tab({ kind: 'new', at: editor.activeTab.id }).ok)
    assert.deepEqual(editor.activeTab.layout, { kind: 'canvas', children: [] })
    const ids = []
    for (const [id, members, links] of [
      ['training-monitor', 6, 5],
      ['training-review', 14, 15],
    ]) {
      const before = editor.notes.bindings?.length ?? 0
      const inserted = editor.insertCanvas(
        { id, version: 1 },
        {},
        { sheet: editor.activeTab.id, revision: editor.layoutRevision },
      )
      assert(inserted.ok)
      assert.equal(inserted.value.size, members)
      assert.equal(editor.notes.bindings.length - before, links)
      ids.push(inserted.value)
    }
    const session = new TrainingSession(editor, manager)
    detach = session.subscribe(() => {})
    const show = (name) => session.view(ids[0].get(name))
    session.connect(show('session').node)
    session.load(show('session').node, run)
    const select = (slot) => session.selectWorld(show('environments'), slot)
    select('A')
    assert.equal(show('environment').step, undefined)
    assert.equal(show('environment').live, true)
    const delayed = async (back, abort) => {
      const control = new AbortController()
      const read = session.worldFrame(show('environment'), 'A', 0, control.signal)
      if (abort) control.abort()
      select('B')
      if (back) select('A')
      answer({ generation: 1, episode: 1, sequence: 10, slot: 'A', decision: 0, scene: {} })
      const result = await read
      select('A')
      return result?.sequence ?? null
    }
    // Isolate the session guard. The mounted observer separately aborts its requests.
    const replies = [await delayed(false, false), await delayed(true, false), await delayed(true, true)]
    assert.deepEqual(replies, [null, 10, null])
    const saved = clone(editor.exportLayout())
    assert.doesNotMatch(JSON.stringify(saved), /analysis-manager|analysis-run|attempt-1/)
    assert(reopened.openLayout(saved).ok)
    assert.deepEqual(clone(reopened.exportLayout()), saved)
    const original = new Set(ids.flatMap((members) => [...members.values()]))
    assert.equal(original.size, 20)
    const source = reopened.activeTab.id
    assert(reopened.tab({ kind: 'new', at: source, copy: true }).ok)
    assert.notEqual(reopened.activeTab.id, source)
    const copied = reopened.notes.bindings.filter((wire) => !original.has(wire.from.tool))
    assert.equal(reopened.notes.bindings.length, 40)
    assert.equal(copied.length, 20)
    assert(copied.every((wire) => !original.has(wire.to.tool)))
    const endpoints = new Set(copied.flatMap((wire) => [wire.from.tool, wire.to.tool]))
    assert.equal(endpoints.size, 20)
    const both = clone(reopened.exportLayout())
    assert.doesNotMatch(JSON.stringify(both), /analysis-manager|analysis-run|attempt-1/)
    assert(reopened.openLayout(both).ok)
    assert.deepEqual(clone(reopened.exportLayout()), both)
    console.log('canvas', {
      members: ids.map((m) => m.size),
      wires: editor.notes.bindings.length,
      copied: { tools: endpoints.size, wires: copied.length },
      incoming: lookup('viewport').inputs,
      slotBeforeStep: show('environment').slot,
      replies,
    })
  } finally {
    detach?.()
    editor.instances.dispose()
    reopened.instances.dispose()
  }
}

await outputs()
manager()
await canvas()
