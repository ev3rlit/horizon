import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { Editor } from '../src/model/editor'
import { defineWorkspace } from '../src/model/workspace'
import { fieldInfo, readField, rowsOf } from '../src/panels/controls'
import { planImport, reviewKit } from '../src/panels/library'
import { gameCommand } from '../src/panels/game'
import { readControl, runButton } from '../src/panels/interaction'
import { validateExample } from '../src/panels/candidates'
import { attempt } from '../../../src/engine/result'
import { ref } from '../../../src/engine/composition/dsl'
import { defineWorld } from '../../../src/engine/world'
import world from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import layout from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import encounter from '../../../docs/features/entity-modeling-language/examples/character/encounter.game.json' with { type: 'json' }

const setup = (game = encounter) =>
  new Editor(
    defineWorkspace(layout),
    defineWorld({ ...world, simulation: { game, bindings: [] } }),
    async () => {},
  )
const kit = parse(readFileSync(new URL('../examples/vitals.library.yaml', import.meta.url), 'utf8'))
const initial = { source: 'initial' as const, component: 'Health', path: ['current'], input: 'target' }
const target = ref('Rowan', 'Health', 'current')
test('one edit scope per command, with a pinned running copy and atomic validation', async () => {
  const editor = setup()
  const hp = (id: string) => fieldInfo(editor.game, initial, id).value
  assert.deepEqual([hp('Rowan'), hp('Mira')], [120, 150])
  const play = editor.playback
  assert.ok(play.command(editor.game, { kind: 'start' }).ok)
  assert.ok(
    play.command(editor.game, { kind: 'send', entity: 'Rowan', event: 'hit', value: { amount: 20 } }).ok,
  )
  const submit = (value: number, template?: string) =>
    editor.edit([
      gameCommand(editor.game, { kind: 'initial', target, value, ...(template && { template }) }),
    ])
  assert.ok((await submit(130, 'Elite')).ok)
  assert.deepEqual([hp('Rowan'), hp('Mira')], [120, 130])
  assert.ok((await submit(110)).ok)
  const before = editor.game
  assert.ok(!(await submit(151)).ok)
  assert.equal(editor.game, before)
  assert.deepEqual([hp('Rowan'), hp('Mira')], [110, 130])
  assert.equal(play.read('Rowan', 'Health', ['current']), 100)
  assert.ok(play.command(editor.game, { kind: 'restart' }).ok)
  assert.equal(play.read('Rowan', 'Health', ['current']), 120)
  assert.ok(play.command(editor.game, { kind: 'latest' }).ok)
  assert.equal(play.read('Rowan', 'Health', ['current']), 110)
  const ratio = fieldInfo(editor.game, { ...initial, source: 'computed', path: ['ratio'] }, 'Rowan')
  assert.equal(ratio.value, 110 / 150)
  assert.equal(ratio.write, false)
  const denied = attempt(() => fieldInfo(editor.game, { ...initial, path: ['ratio'] }, 'Rowan'))
  assert.ok(!denied.ok && denied.error.code === 'control.readonly')
  const invalid = attempt(() =>
    readField(
      { id: 'hp', kind: 'number', label: 'hp', unit: 'kg' },
      fieldInfo(editor.game, initial, 'Rowan'),
    ),
  )
  assert.ok(!invalid.ok && invalid.error.code === 'control.unit')
  play.command(editor.game, { kind: 'stop' })
})

test('portable vitals attach to two entities, reject missing paths, rebind names and isolate layout undo', async () => {
  const first = setup()
  const review = reviewKit({}, first.game, kit)
  const choices = { 'field-kit@1/vitals-1-target': 'Rowan', 'field-kit@1/vitals-2-target': 'Mira' }
  const change = planImport(review, choices)
  const panel = change.panels[0]
  const rows = rowsOf(panel).rows.map((row) => row.item)
  const action = rows.find((row) => row.label === '피해')!
  const value = rows.find((row) => row.label === '현재 체력')!
  const gauge = rows.find((row) => row.kind === 'progress')!
  assert.deepEqual(rows[0].binding, initial)
  assert.ok(first.installPanels([panel]).ok)
  const panels = ['Rowan', 'Mira'].map((target) => {
    const result = first.addTool(panel.id)
    assert.ok(result.ok)
    assert.ok(first.configurePanel(result.value, { target }).ok)
    return result.value
  })
  assert.ok(first.playback.command(first.game, { kind: 'start' }).ok)
  assert.ok(runButton(first, panels[0], panel, action).ok)
  assert.deepEqual(
    panels.map((id) => readControl(first, id, panel, value).value),
    ['100', '150'],
  )
  assert.deepEqual(
    panels.map((id) => readControl(first, id, panel, gauge).info.value),
    [100 / 150, 1],
  )
  const broken = structuredClone(panel)
  broken.parts = broken.parts.map((p) =>
    p.kind === 'add' && p.row.id === value.id
      ? { ...p, row: { ...p.row, binding: { ...value.binding!, path: ['removed'] } } }
      : p,
  )
  assert.throws(() => validateExample(first.game, 'Rowan', broken))
  assert.deepEqual(value.binding?.path, ['current'])
  const other = setup(
    JSON.parse(
      JSON.stringify(encounter)
        .replaceAll('Health', 'Hull')
        .replaceAll('"hit"', '"impact"')
        .replaceAll('Rowan', 'Skiff')
        .replaceAll('Mira', 'Raft'),
    ),
  )
  const mapped = reviewKit({}, other.game, kit)
  assert.throws(() => planImport(mapped, choices))
  const second = planImport(mapped, {
    'vitals@1/component.Health': 'Hull',
    'vitals@1/event.hit': 'impact',
    'field-kit@1/vitals-1-target': 'Skiff',
    'field-kit@1/vitals-2-target': 'Raft',
  })
  validateExample(other.game, 'Skiff', second.panels[0], 'target', second.mappings)
  assert.deepEqual(second.panels[0], panel)
  const pinned = first.game
  assert.ok(first.canLayout('undo'))
  assert.ok(first.travelLayout('undo').ok)
  assert.equal(first.game, pinned)
  assert.equal(first.playback.read('Rowan', 'Health', ['current']), 100)
})
