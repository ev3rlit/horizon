import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse, stringify } from 'yaml'
import {
  compileGame,
  component,
  entity,
  game,
  rule,
  increment,
  when,
  event,
  seconds,
  cue,
  ref,
  query,
} from '../../../src/engine/composition'
import { defineWorld } from '../../../src/engine/world'
import { defineWorkspace } from '../src/model/workspace'
import { Editor } from '../src/model/editor'
import { readCommands } from '../src/model/commands'
import { inspectSignals, replaceSignalInput, connectionState } from '../src/model/signals'
import { declarePanel } from '../src/panels/definition'
import { exportKit, reviewKit, planImport } from '../src/panels/library'
import { analysisCanvas, derive, transform } from '../src/panels/recipes'
import { libraryFor, launchSheet } from '../src/panels/sheets'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import workspace from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }

const good = readFileSync(new URL('../../cli/examples/gravity.signals.yaml', import.meta.url), 'utf8')
function setup(name = 'Pilot', field = 'Health') {
  const subject = entity(
    name,
    component(field, 100),
    rule('wound', when(event('damage'), increment(field, -15))),
  )
  const world = defineWorld({
    ...source,
    simulation: {
      game: game(subject),
      bindings: [],
      inputs: [cue(seconds(0.25), 'damage', 1, name), cue(seconds(0.75), 'damage', 1, name)],
    },
  })
  return new Editor(defineWorkspace(workspace), world, async () => {})
}
test('source selection preserves line endings, references and comments outside the edited node', async () => {
  const editor = setup()
  for (const newline of ['\n', '\r\n']) {
    const text = ('# 보존\n' + good + '# 끝\n').replaceAll('\n', newline)
    const updated = replaceSignalInput(text, 0, 1)
    assert.ok(updated.ok)
    const projection = inspectSignals(updated.value)
    assert.ok(projection.result.ok)
    assert.deepEqual(
      projection.links.map((link) => link.inputs[0].name),
      ['Player.tension', 'Player.tension'],
    )
    assert.ok(updated.value.startsWith('# 보존' + newline))
    assert.ok(updated.value.endsWith('# 끝' + newline))
    if (newline === '\r\n') assert.ok(!/(?<!\r)\n/.test(updated.value))
    const untouched = text.slice(text.lastIndexOf('  - kind: bind'))
    assert.ok(updated.value.endsWith(untouched))
    assert.deepEqual(parse(updated.value).bindings[0].signal.steps, parse(text).bindings[0].signal.steps)
  }
  assert.ok(!replaceSignalInput(good, 2, 0).ok)
  const doc = parse(good)
  doc.game.queries = [query('amplitude', ['level'])]
  const content = stringify(doc)
  const result = inspectSignals(content).result
  assert.ok(result.ok)
  editor.addTool('signals')
  editor.text('signals-1', 'yaml', content)
  assert.ok((await editor.connect('signals-1', good)).ok)
  assert.deepEqual(editor.game.world.simulation?.game.queries, doc.game.queries)
  assert.equal(connectionState(editor.game.world, result.value.game.ir), 'installed')
  const copy = structuredClone(editor.game.world)
  delete copy.simulation!.game.queries
  assert.equal(connectionState(copy, result.value.game.ir), 'collision')
})
test('inspection is read-only, execution follows the selected baseline and a new run resets collection', () => {
  const e = setup(),
    run = e.playback
  const command = (input: unknown) => assert.ok(run.command(e.game, input).ok)
  assert.equal(run.telemetry(), undefined)
  command({ kind: 'start', telemetry: { level: 'detail' } })
  command({ kind: 'step', seconds: 1 })
  const initial = run.telemetry()
  const score = e.game.world.simulation!
  const sim = compileGame(score.game, { telemetry: { level: 'detail' } }).create({
    seed: e.game.world.seed,
    inputs: score.inputs,
  })
  sim.advanceTo(1)
  const field = ref('Pilot', 'Health')
  assert.deepEqual(run.explainCause(field), sim.explainCause(field))
  assert.deepEqual(initial, sim.telemetry())
  assert.equal(run.time, 1)
  assert.deepEqual(run.recording(), score.inputs)
  assert.ok(!run.explainCause(ref('Pilot', 'Missing'))?.ok)
  assert.deepEqual(run.telemetry(), initial)
  const previous = run.session
  command({ kind: 'restart' })
  assert.ok(previous < run.session)
  assert.equal(run.level, 'detail')
  assert.equal(run.time, 0)
  command({ kind: 'stop' })
  command({ kind: 'start' })
  assert.equal(run.level, 'off')
  command({ kind: 'step', seconds: 1 })
  assert.equal(run.read('Pilot', 'Health'), 70)
  assert.deepEqual(run.telemetry()?.entries, [])
  run.dispose()
  sim.dispose()
})

const panel = declarePanel({
  id: 'vitals',
  version: 1,
  title: '활력',
  renderer: 'controls',
  targets: ['entity'],
  capabilities: ['read'],
  commands: ['runtime'],
  properties: [{ id: 'subject', type: 'text' }],
  inputs: [{ id: 'subject', type: 'entity', clock: 'selection', required: true }],
  parts: [
    {
      kind: 'add',
      row: {
        id: 'reading',
        kind: 'value',
        label: '현재',
        binding: { source: 'runtime', component: 'Health', input: 'subject' },
      },
    },
  ],
})
const recipe = transform({
  kind: 'override',
  id: 'metrics',
  patch: {
    panel: { id: 'vitals', version: 1 },
    pins: { subject: 'crew' },
  },
})(derive(analysisCanvas, 'cockpit', '조종석'))

test('a derived execution canvas shares its panels and wiring across projects without sharing live state', async () => {
  const original = JSON.stringify(analysisCanvas)
  const baseline = setup()
  const basePlan = libraryFor(baseline).get(analysisCanvas)
  for (const panel of [
    'viewport',
    'entity-inspector',
    'rule-graph',
    'execution-trace',
    'execution-metrics',
    'timeline',
  ])
    assert.ok(basePlan.members.some((m) => m.panel.id === panel))
  assert.ok(baseline.installLibrary([panel], [recipe]).ok)
  const kit = exportKit(baseline.notes)
  assert.ok(kit.requires.canvases.some((k) => k.id === analysisCanvas.id))
  for (const [owner, component] of [
    ['Pilot', 'Health'],
    ['Boat', 'Hull'],
  ]) {
    const e = setup(owner, component)
    const play = e.playback
    assert.ok(play.command(e.game, { kind: 'start', telemetry: { level: 'detail' } }).ok)
    assert.ok(play.command(e.game, { kind: 'step', seconds: 1 }).ok)
    const state = structuredClone(e.game)
    const before = play.telemetry()
    const review = reviewKit(e.notes, e.game, parse(stringify(kit)))
    const change = planImport(review, {
      'cockpit@1/crew': owner,
      'vitals@1/component.Health': component,
    })
    assert.ok((await e.publishLibrary(change)).ok)
    const attached = launchSheet(e, e.activeTab.id, recipe, change.assignments[0].values, e.game.world)
    assert.ok(e.openLayout({ kind: 'everlight.editor', version: 2, ...attached.desk }).ok)
    e.focusTab(attached.sheet)
    assert.equal(e.propertiesOf(attached.ids.get('metrics')!).subject, owner)
    const reopened = setup(owner, component)
    assert.ok(reopened.openLayout(JSON.parse(JSON.stringify(e.exportLayout()))).ok)
    assert.deepEqual(libraryFor(reopened).get(recipe), libraryFor(e).get(recipe))
    assert.deepEqual(libraryFor(e).get(recipe).bindings, basePlan.bindings)
    assert.equal(reopened.notes.origins?.find((x) => x.sheet === attached.sheet)?.recipe.id, recipe.id)
    assert.deepEqual(reopened.notes.recipes?.find((x) => x.id === recipe.id)?.base, {
      id: 'execution',
      version: 1,
    })
    assert.deepEqual(exportKit(reopened.notes), kit)
    assert.ok(!JSON.stringify(kit).includes(owner))
    assert.deepEqual(e.game, state)
    assert.deepEqual(play.telemetry(), before)
    assert.equal(play.read(owner, component), 70)
    assert.equal(reopened.playback.baseline, undefined)
    play.dispose()
  }
  assert.equal(JSON.stringify(analysisCanvas), original)
})
test('a large replacement is reviewed under the same authority as a small game edit', () => {
  const e = setup()
  const world = structuredClone(e.game.world)
  const base = { document: workspace.documents.world, layout: 0, game: 0 }
  const command = {
    kind: 'everlight.commands',
    id: 'import',
    version: 1,
    base,
    steps: [
      {
        id: 'install',
        kind: 'game.edit',
        change: { kind: 'replace', document: 'world', revision: 0, world },
      },
    ],
  }
  const original = e.game
  const result = e.review(command, { workspace: true, game: false })
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'commands.denied')
  assert.equal(e.game, original)
  world.simulation!.game = game(
    Array.from({ length: 30_000 }, (_, i) => entity('Pod' + i, component('size', i))),
  )
  assert.ok(readCommands(command).ok)
  assert.ok(!e.review(command, { workspace: true, game: false }).ok)
  assert.equal(e.game, original)
})
