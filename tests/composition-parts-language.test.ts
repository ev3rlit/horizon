import test from 'node:test'
import assert from 'node:assert/strict'
import { stringify, parse } from 'yaml'
import { declarationSource } from '../packages/engine/src/authoring'
import { languageTools } from '../packages/engine/src/language'
import { seconds, type Result, type SourcePath } from '../packages/engine/src/composition'
import {
  audioGraph,
  mix,
  bus,
  speaker,
  looping,
  replaceBus,
  removeBus,
  music,
  stem,
  crossfade,
  onOutput,
  replaceRoute,
  removeRoute,
  removeStem,
  soundtrack,
} from '../packages/engine/src/audio'
import {
  vfx,
  vfxSequence,
  compileVfxResult,
  parallel,
  sparks,
  dust,
  lightFlash,
  after,
  removeLayer,
  replaceLayer,
} from '../packages/engine/src/vfx'
import {
  controller,
  slide,
  obstacles,
  block,
  post,
  enclosure,
  removeObstacle,
  replaceObstacle,
  point,
  space,
} from '../packages/engine/src/physics'
import { quantity } from '../packages/engine/src/units'
import { inspector, readout, replaceReadout, removeReadout } from '../packages/engine/src/inspection'
import {
  schemaSet,
  removeSchema,
  replaceSchema,
  schemaAlias,
  useSchema,
} from '../packages/engine/src/schemas'
const editor = languageTools()
function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}

for (const format of ['json', 'yaml'] as const) {
  const encode = (input: unknown) =>
    format === 'json' ? JSON.stringify(input) : stringify(input, { aliasDuplicateObjects: false })
  function check(input: unknown, use: SourcePath, target: SourcePath, expected: string[]) {
    const text = encode(input)
    const doc = { name: '항구.' + format, format, text }
    const source = declarationSource(text, format, doc.name)
    const point = value(source.span(use)),
      dest = value(source.span(target))
    const at = point.start.offset
    const references = value(editor.definitions(doc, at + 1))
    assert.deepEqual(references, [{ path: target, start: dest.start.offset, end: dest.end.offset }])
    const hole = text.slice(0, at) + '""' + text.slice(point.end.offset)
    const choices = value(editor.complete({ ...doc, text: hole }, at + 1))
    assert.deepEqual(choices.map((s) => s.label).sort(), expected.sort())
    const word = parse(text.slice(at, point.end.offset))
    const pick = choices.find((s) => s.label === word)!
    assert.ok(pick)
    const filled = hole.slice(0, pick.start) + pick.text + hole.slice(pick.end)
    assert.deepEqual(format === 'json' ? JSON.parse(filled) : parse(filled), input)
  }

  test(format + ' · edits resolve only the obstacle identities already present at that position', () => {
    const floor = space('Pier', 'm')
    const at = (x: number, z: number) => point(floor, x, z)
    const roll = block('Barrier', at(2, 2), at(3, 3))
    const layout = controller(
      'Visitor',
      floor,
      quantity('m', 0.25),
      slide(),
      obstacles(roll, post('Lamp', at(1, 1), quantity('m', 0.1))),
      removeObstacle('Lamp'),
      replaceObstacle(block('Barrier', at(1, 2), at(2, 3))),
      enclosure('Rail', at(0, 0), at(4, 4)),
      removeObstacle('Barrier'),
    )
    check(layout, ['parts', 1, 'id'], ['parts', 0, 'parts', 1, 'id'], ['Lamp', 'Barrier'])
    check(layout, ['parts', 2, 'obstacle', 'id'], ['parts', 0, 'parts', 0, 'id'], ['Barrier'])
    check(layout, ['parts', 4, 'id'], ['parts', 2, 'obstacle', 'id'], ['Barrier', 'Rail'])
    const broken = controller(
      'Visitor',
      floor,
      quantity('m', 0.25),
      slide(),
      roll,
      replaceObstacle(block('Barrier', at(1, 1), at(-3, 2))),
    )
    const text = encode(broken)
    const report = editor.diagnostics({ name: 'bay.' + format, format, text })
    assert.equal(report[0].code, 'controller.bounds')
    assert.equal(text.slice(report[0].start.offset, report[0].end.offset), '-3')
  })

  test(
    format + ' · audio inputs skip terminals, duplicate links and feedback through another bus',
    () => {
      const original = audioGraph(
        'Mix',
        bus('air', looping('wind')),
        bus('dry', looping('extra')),
        bus('swell', mix('air')),
        speaker('output', mix('swell')),
      )
      const edit = audioGraph(
        'Wet',
        original,
        removeBus('dry'),
        bus('water', looping('waves')),
        bus('bank', mix('swell')),
        replaceBus(bus('swell', mix('air', 'water'))),
        bus('cave', looping('echo')),
      )
      check(edit, ['parts', 1, 'id'], ['parts', 0, 'parts', 1, 'id'], ['air', 'dry', 'swell', 'output'])
      check(
        edit,
        ['parts', 4, 'bus', 'id'],
        ['parts', 0, 'parts', 2, 'id'],
        ['air', 'swell', 'output', 'water', 'bank'],
      )
      check(
        edit,
        ['parts', 4, 'bus', 'input', 'inputs', 0],
        ['parts', 0, 'parts', 0, 'id'],
        ['air', 'cave'],
      )
      check(
        edit,
        ['parts', 3, 'input', 'inputs', 0],
        ['parts', 4, 'bus', 'id'],
        ['air', 'swell', 'water', 'cave'],
      )
      check(
        edit,
        ['parts', 0, 'parts', 3, 'input', 'inputs', 0],
        ['parts', 4, 'bus', 'id'],
        ['air', 'swell', 'bank', 'water', 'cave'],
      )
      const broken = audioGraph('Cycle', edit, replaceBus(bus('air', mix('bank'))))
      const text = encode(broken)
      const report = editor.diagnostics({ name: 'field.' + format, format, text })
      assert.equal(report[0].code, 'audio.cycle')
      assert.ok(
        ['air', 'bank', 'swell'].includes(
          parse(text.slice(report[0].start.offset, report[0].end.offset)),
        ),
      )
    },
  )

  test(
    format + ' · music routes and recorded outputs bind after editing, with independent namespaces',
    () => {
      const original = music(
        'Harbor',
        stem('air'),
        stem('horn'),
        stem('fog'),
        onOutput('horn', crossfade('horn', seconds(1))),
        onOutput('mist', crossfade('fog', seconds(1))),
      )
      const edit = music(
        'Ferry',
        original,
        removeRoute('mist'),
        removeStem('fog'),
        replaceRoute(onOutput('horn', crossfade('bell', seconds(1)), 'Pier')),
        stem('bell'),
        onOutput('open', crossfade('air', seconds(0.2))),
      )
      const log = soundtrack(edit, { name: 'horn', entity: 'Pier', time: 1, rule: 'dock', value: 1 })
      check(edit, ['parts', 1, 'id'], ['parts', 0, 'parts', 4, 'id'], ['mist', 'horn'])
      check(edit, ['parts', 2, 'id'], ['parts', 0, 'parts', 2, 'id'], ['air', 'horn', 'fog'])
      check(edit, ['parts', 3, 'route', 'id'], ['parts', 0, 'parts', 3, 'id'], ['horn'])
      check(edit, ['parts', 3, 'route', 'fade', 'target'], ['parts', 4, 'id'], ['air', 'horn', 'bell'])
      check(log, ['outputs', 0, 'name'], ['music', 'parts', 3, 'route', 'id'], ['horn', 'open'])
      check(
        log,
        ['music', 'parts', 3, 'route', 'fade', 'target'],
        ['music', 'parts', 4, 'id'],
        ['air', 'horn', 'bell'],
      )
      const visitor = soundtrack(edit, {
        name: 'open',
        entity: 'Guest',
        time: 1,
        rule: 'dock',
        value: 1,
      })
      check(visitor, ['outputs', 0, 'name'], ['music', 'parts', 5, 'id'], ['open'])
    },
  )

  test(
    format + ' · layer dependencies follow the effective replacement and exclude used or cyclic choices',
    () => {
      const base = vfx('Metal', parallel(sparks('hit'), dust('haze'), lightFlash('light')))
      const impact = vfx(
        'Ferry',
        base,
        removeLayer('haze'),
        replaceLayer(sparks('hit', 3)),
        after('hit', after('light', dust('drop'))),
        after('drop', dust('wave')),
        after('wave', sparks('trail')),
        lightFlash('lamp'),
      )
      check(
        impact,
        ['parts', 1, 'id'],
        ['parts', 0, 'parts', 0, 'parts', 1, 'id'],
        ['hit', 'haze', 'light'],
      )
      check(
        impact,
        ['parts', 2, 'layer', 'id'],
        ['parts', 0, 'parts', 0, 'parts', 0, 'id'],
        ['hit', 'light'],
      )
      check(impact, ['parts', 3, 'after', 1], ['parts', 2, 'layer', 'id'], ['hit', 'lamp'])
      check(
        vfxSequence(impact),
        ['effect', 'parts', 3, 'after', 1],
        ['effect', 'parts', 2, 'layer', 'id'],
        ['hit', 'lamp'],
      )
    },
  )

  test(
    format +
      ' · readouts and schema edits see the original item before substitution and the new one before removal',
    () => {
      const deck = inspector(
        'Deck',
        inspector('Probe', readout('level', '위치', 'deck')),
        replaceReadout(readout('level', '대상', 'pier')),
        removeReadout('level'),
        readout('level', '표시', 'dock'),
      )
      check(deck, ['parts', 1, 'row', 'id'], ['parts', 0, 'parts', 0, 'id'], ['level'])
      check(deck, ['parts', 2, 'id'], ['parts', 1, 'row', 'id'], ['level'])
      const forms = schemaSet(
        'Tools',
        schemaAlias('tune', useSchema('music')),
        replaceSchema(schemaAlias('tune', useSchema('soundtrack'))),
        removeSchema('tune'),
        useSchema('task'),
      )
      check(forms, ['parts', 1, 'entry', 'id'], ['parts', 0, 'id'], ['tune'])
      check(forms, ['parts', 2, 'id'], ['parts', 1, 'entry', 'id'], ['tune'])
    },
  )
}

test('semantic failures point to the dependency, cut, replacement or readout in the original document', () => {
  const theme = music('Ridge', stem('water'), onOutput('go', crossfade('water', seconds(1))))
  const missing = music('Broken', theme, removeStem('water'), stem('wind'))
  const invalid = vfx('Invalid', after('gone', sparks()))
  const o = { time: 1, name: 'go', entity: 'Bridge', value: 1, rule: 'step' }
  for (const [doc, code, path] of [
    [missing, 'music.target', ['parts', 0, 'parts', 1, 'fade', 'target']],
    [soundtrack(theme, o, { ...o, time: 0 }), 'music.order', ['outputs', 1, 'time']],
    [invalid, 'vfx.dependency', ['parts', 0, 'after', 0]],
    [vfxSequence(invalid), 'vfx.dependency', ['effect', 'parts', 0, 'after', 0]],
    [inspector('Empty', removeReadout('gone')), 'inspector.unknown', ['parts', 0, 'id']],
  ] as const) {
    for (const format of ['json', 'yaml'] as const) {
      const text = format === 'json' ? JSON.stringify(doc) : stringify(doc)
      const errors = editor.diagnostics({ text, format, name: '사운드.' + format })
      assert.equal(errors.length, 1, code)
      assert.equal(errors[0].code, code)
      assert.deepEqual(errors[0].source, path)
      assert.equal(errors[0].match, 'exact')
    }
  }
})

test('candidate keys for validation come from installed bindings while a reference can name a different suffix', () => {
  const draft = 'kind: schemaSet\nparts:\n  - kind: useSchema\n    id: score\n    key: mus'
  const results = value(
    editor.complete({ text: draft, format: 'yaml', name: 'project.yaml' }, draft.length),
  )
  assert.deepEqual(
    results.map((s) => s.label),
    ['music'],
  )
})

test('YAML distinguishes a flow sequence of ids from the first property in a sequence of mappings', () => {
  const links =
    'kind: vfx\nparts:\n  - {kind: particles, id: Lamp}\n  - {kind: particles, id: Flood}\n  - kind: particles\n    id: Spray\n    after: [Lamp, F]'
  const keys = 'kind: vfx\nparts:\n  - ki'
  const fields = (text: string, offset: number) =>
    value(editor.complete({ text, format: 'yaml', name: 'draft.yaml' }, offset)).map((s) => s.label)
  assert.deepEqual(fields(links, links.length - 1), ['Flood'])
  assert.deepEqual(fields(keys, keys.length), ['kind'])
})

test('all four-layer DAGs in a fixed topological order offer exactly the unused acyclic dependencies', (t) => {
  const names = ['Sun', 'Rain', 'Fog', 'Wind']
  const edges = names.flatMap((_, i) => names.slice(0, i).map((name) => ({ layer: i, name })))
  let positions = 0,
    choices = 0
  for (let bits = 0; bits < 1 << edges.length; bits++) {
    const layers = names.map((name) => lightFlash(name))
    for (const [bit, { layer, name }] of edges.entries())
      if ((bits >> bit) & 1) layers[layer] = after(name, layers[layer])
    for (const [index, layer] of layers.entries()) {
      const base = vfx('Base', parallel(layers), dust('Removed'))
      const draft = vfx('Scene', base, removeLayer('Removed'), replaceLayer(after('', layer)))
      const text = JSON.stringify(draft)
      const pos = text.indexOf('""')
      assert.ok(pos >= 0)
      const candidates = value(editor.complete({ format: 'json', name: 'deck.vfx.json', text }, pos + 1))
      const expected = names.filter(
        (name) =>
          !layer.after.includes(name) &&
          compileVfxResult(vfx('Scene', base, removeLayer('Removed'), replaceLayer(after(name, layer))))
            .ok,
      )
      assert.deepEqual(
        candidates.map((s) => s.label).sort(),
        expected.sort(),
        JSON.stringify({ bits, index }),
      )
      for (const candidate of candidates) {
        const fixed = text.slice(0, candidate.start) + candidate.text + text.slice(candidate.end)
        assert.ok(compileVfxResult(JSON.parse(fixed)).ok)
        choices++
      }
      positions++
    }
  }
  t.diagnostic(JSON.stringify({ graphs: 64, positions, choices }))
})
