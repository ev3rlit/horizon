import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stringify } from 'yaml'
import { declarePanel } from '../src/panels/definition'
import { gameplay, derive, transform, compose } from '../src/panels/recipes'
import { emptyNotes } from '../src/model/package'
import { defineWorld } from '../../../src/engine/world'
import { declarationSource } from '../../../src/engine/authoring'
import * as dsl from '../../../src/engine/composition/dsl'
import {
  exportKit,
  reviewKit,
  planImport,
  projectText,
  parseProject,
  forDocument,
} from '../src/panels/library'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
const panel = declarePanel({
  id: 'meter',
  title: '실험실',
  version: 1,
  renderer: 'controls',
  targets: ['entity'],
  capabilities: ['read', 'run'],
  commands: ['runtime', 'event'],
  properties: [{ id: 'subject', type: 'text' }],
  inputs: [{ id: 'subject', type: 'entity', clock: 'selection', required: true }],
  parts: [
    {
      kind: 'add',
      row: {
        id: 'display',
        kind: 'value',
        label: '현재',
        binding: { source: 'runtime', component: 'Life', input: 'subject' },
      },
    },
    {
      kind: 'add',
      row: {
        id: 'trigger',
        kind: 'button',
        label: '전달',
        binding: { source: 'event', field: 'hit', input: 'subject' },
      },
    },
  ],
})
const canvas = compose(
  transform({
    kind: 'add',
    member: { id: 'extra', panel: { id: 'meter', version: 1 }, pins: { subject: 'pilot' } },
  }),
  transform({
    kind: 'arrange',
    layout: {
      kind: 'tabs',
      active: 0,
      children: ['extra', 'tree', 'view', 'live', 'props', 'rules', 'console', 'issues'].map((ref) => ({
        ref,
      })),
    },
  }),
)(derive(gameplay, 'bridge', '브리지'))
const notes = {
  ...emptyNotes(),
  definitions: [panel],
  recipes: [canvas],
  assignments: [{ canvas: { id: 'bridge', version: 1 }, values: { pilot: 'PrivateName' } }],
  tools: [{ id: 'meter-1', kind: 'meter', version: 1, properties: { subject: 'PrivateName' } }],
  bookmarks: [{ name: 'private', x: 0, y: 1, scale: 1 }],
}
const game = {
  id: 'world',
  revision: 0,
  world: defineWorld({
    ...source,
    simulation: {
      game: dsl.game(
        dsl.entity(
          'Raft',
          dsl.component('Hull', 100),
          dsl.rule('wave', dsl.when(dsl.event('impact'), dsl.increment('Hull', -20))),
        ),
      ),
      bindings: [],
    },
  }),
}
test('a portable library contains named inputs and versioned dependencies without session, targets or revisions', () => {
  const kit = exportKit(notes)
  const text = JSON.stringify(kit)
  assert.ok(!/PrivateName|private|revision|workspace|selectionScope|meter-1/.test(text))
  assert.equal(kit.inputs[0].ports.pilot, 'entity')
  assert.ok(kit.requires.canvases.some((d) => d.id === 'gameplay'))
  const decoded = declarationSource(stringify(kit), 'yaml').read()
  assert.ok(decoded.ok)
  const review = reviewKit(emptyNotes(), game, decoded.value)
  assert.equal(review.inputs.length, 3)
  assert.ok(review.inputs.every((i) => i.current === ''))
  assert.throws(() => planImport(review, {}))
  const changes = planImport(review, {
    'bridge@1/pilot': 'Raft',
    'meter@1/component.Life': 'Hull',
    'meter@1/event.hit': 'impact',
  })
  assert.equal(changes.mappings[0].symbols['component.Life'], 'Hull')
  assert.equal(changes.assignments[0].values.pilot, 'Raft')
  const doc = projectText('proj', 'worlds/ship.world.json', {
    ...emptyNotes(),
    definitions: changes.panels,
    ...changes,
  })
  const saved = parseProject(doc, 'proj')
  const a = forDocument(saved, 'worlds/ship.world.json')
  assert.equal(a.assignments?.[0].values.pilot, 'Raft')
  const b = forDocument(saved, 'worlds/other.world.json')
  assert.equal(b.assignments, undefined)
  assert.deepEqual(b.definitions, [panel])
  assert.deepEqual(exportKit(a), kit)
})
test('rejected conflicts, forged dependencies and unknown extensions leave the local library untouched', () => {
  const original = JSON.stringify(notes)
  const kit = exportKit(notes)
  for (const incoming of [
    { ...kit, version: 200 },
    { ...kit, run: 'no' },
    { ...kit, requires: { panels: [], canvases: [] } },
    { ...kit, panels: [{ ...panel, title: '다른 정의' }] },
    { ...kit, panels: [{ ...panel, renderer: 'file' }] },
    { ...kit, panels: [] },
    { ...kit, canvases: [{ ...canvas, base: { id: 'bridge', version: 1 } }] },
    { ...kit, panels: [{ ...panel, properties: [{ id: 'subject', type: 'text', path: '/tmp' }] }] },
  ])
    assert.throws(() => reviewKit(notes, game, incoming))
  assert.equal(JSON.stringify(notes), original)
  const review = reviewKit(notes, game, kit)
  assert.equal(review.reused.length, 2)
  assert.throws(() => planImport(review, { 'bridge@1/pilot': 'Unknown' }))
})

test('a scoped export follows dependencies, and reattachment checks each pinned instance', async () => {
  const { selectKit } = await import('../src/panels/library')
  const extra = { ...panel, id: 'unused' }
  const all = { ...notes, definitions: [extra, panel] }
  assert.deepEqual(selectKit(all, 'canvas:bridge@1'), exportKit(notes))
  assert.deepEqual(selectKit(all, 'panel:meter@1'), exportKit({ definitions: [panel] }))
  const unrelated = {
    ...game,
    world: defineWorld({
      ...source,
      simulation: {
        game: dsl.game(
          dsl.entity('Empty', dsl.component('Capacity', 10)),
          ...game.world.simulation!.game.entities,
        ),
        bindings: [],
      },
    }),
  }
  const incoming = reviewKit({}, unrelated, exportKit(notes))
  assert.throws(() =>
    planImport(incoming, {
      'meter@1/component.Life': 'Hull',
      'meter@1/event.hit': 'impact',
      'bridge@1/pilot': 'Empty',
    }),
  )
  const prior = parseProject(projectText('p', 'a.world.json', notes), 'p')
  assert.throws(() => projectText('p', 'a.world.json', { definitions: [extra] }, prior))
})

test('text inputs to a portable panel accept an explicit literal without enumerating project objects', () => {
  const label = declarePanel({
    id: 'label',
    version: 1,
    title: '관측',
    renderer: 'controls',
    inputs: [{ id: 'caption', type: 'text', clock: 'document' }],
    properties: [{ id: 'caption', type: 'text' }],
    parts: [
      {
        kind: 'add',
        row: {
          id: 'title',
          label: '설명',
          kind: 'value',
          binding: { source: 'property', field: 'caption' },
        },
      },
    ],
  })
  const notes = {
    definitions: [label],
    recipes: [
      compose(
        transform({
          kind: 'add',
          member: { id: 'summary', panel: { id: 'label', version: 1 }, pins: { caption: 'message' } },
        }),
        transform({
          kind: 'arrange',
          layout: {
            kind: 'tabs',
            active: 0,
            children: ['summary', 'tree', 'view', 'live', 'props', 'rules', 'console', 'issues'].map(
              (ref) => ({ ref }),
            ),
          },
        }),
      )(derive(gameplay, 'dashboard', '관측 화면')),
    ],
  }
  const review = reviewKit({}, game, exportKit(notes))
  assert.equal(review.inputs[0].options, undefined)
  const result = planImport(review, { 'dashboard@1/message': '수리 진행 중' })
  assert.equal(result.assignments[0].values.message, '수리 진행 중')
  assert.throws(() => planImport(review, { 'dashboard@1/message': '   ' }))
  assert.throws(() => planImport(review, { 'dashboard@1/message': 'x'.repeat(257) }))
})
