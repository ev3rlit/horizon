import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { parse } from 'yaml'
import {
  component,
  compose,
  declares,
  defineFeature,
  entity,
  library,
  refersTo,
  symbols,
} from '../src/engine/composition'
import { languageTools } from '../src/engine/language'
import { gameFeatures } from '../works/library'
import { openCatalogs } from '../src/engine/game-data'

const service = languageTools({ features: gameFeatures })
function complete(sample: string, format: 'json' | 'yaml' = 'yaml', tools = service) {
  const offset = sample.indexOf('|')
  assert.ok(offset >= 0)
  const text = sample.replace('|', '')
  const result = tools.complete({ name: 'camp.' + format, format, text }, offset)
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  const items = result.value
  return {
    items,
    labels: items.map((x) => x.label),
    apply(label: string) {
      const item = items.find((x) => x.label === label)
      if (!item) assert.fail('expected ' + label + ' among ' + items.map((x) => x.label).join(','))
      return text.slice(0, item.start) + item.text + text.slice(item.end)
    },
  }
}
test('In-progress JSON keys and values insert quotes and replace just the token', () => {
  const offered = complete(
    '{"version":1,"compose":[{"use":"tr|a","options":{"id":"R","heat":15,"pace":4}}]}',
    'json',
  )
  assert.deepEqual(offered.labels, ['traveller'])
  assert.equal(JSON.parse(offered.apply('traveller')).compose[0].use, 'traveller')
  assert.match(offered.items[0].description ?? '', /cold/)
  const empty = complete('{"compose":[{"use":|}]}', 'json')
  assert.ok(empty.labels.includes('polarRelay'))
  assert.equal(JSON.parse(empty.apply('crosswind')).compose[0].use, 'crosswind')
  const key = complete('{"compose":[{"use":"traveller","options":{"id":"Scout","he|":80}}]}', 'json')
  assert.equal(JSON.parse(key.apply('heat')).compose[0].options.heat, 80)
  const unfinished = complete('{"compose":[{"use":"crosswind","options":{"co|', 'json')
  assert.ok(unfinished.apply('cooling').endsWith('"cooling": '))
})
test('Block YAML, flow mappings, half-typed strings and an incomplete scenario use only the selected declaration', () => {
  const items = complete(
    'kind: scenario\ncompose:\n  - use: traveller\n    options:\n      id: A\n      |',
  )
  assert.deepEqual(items.labels.sort(), ['heat', 'insulation', 'pace', 'shelterSeconds'])
  assert.equal(items.items.find((x) => x.label === 'pace')?.required, true)
  assert.equal(items.items.find((x) => x.label === 'insulation')?.required, false)
  assert.ok(items.apply('heat').endsWith('heat: '))
  const single = complete("compose:\n  - use: 'trav|eller'\n    options: {}")
  assert.equal(parse(single.apply('traveller')).compose[0].use, 'traveller')
  const inline = complete('compose: [{ use: crosswind, options: { interval: 2, | } }]')
  assert.deepEqual(inline.labels, ['cooling'])
  const material = complete('compose:\n  - use: meridian\n    options: {material: s|}')
  assert.deepEqual(material.labels.sort(), ['sand', 'snow'])
  assert.equal(parse(material.apply('snow')).compose[0].options.material, 'snow')
  const nested = complete(
    'kind: intent\nsource:\n  compose:\n    - use: crosswind\n      options:\n        c|',
  )
  assert.deepEqual(nested.labels, ['cooling'])
})
test('Follow recursive game effects and filter kind-specific fields, including nested atomic actions', () => {
  const game =
    '{"version":1,"entities":[{"kind":"entity","id":"Camp","rules":[{"kind":"when","effects":[{"kind":"atomic","effects":[{"kind":"'
  const actions = complete(game + 're|', 'json')
  assert.ok(actions.labels.includes('recover'))
  assert.ok(actions.labels.includes('reject'))
  assert.ok(!actions.labels.includes('relation'))
  const reject = complete(game + 'reject",|}]}]}]}]}', 'json')
  assert.deepEqual(reject.labels, ['code', 'details'])
  const model = game + 'ensure","details":[{"id":"stock","value":{"kind":"re|"}}]}]}]}]}]}'
  assert.deepEqual(complete(model, 'json').labels.sort(), ['ref', 'related'])
  const catchArm = game + 'recover","handlers":[{"effects":[{"kind":"emit","value":{"kind":"re|'
  assert.deepEqual(complete(catchArm, 'json').labels.sort(), ['ref', 'related', 'reported'])
  const protectedArm = game + 'recover","effects":[{"kind":"emit","value":{"kind":"re|'
  assert.deepEqual(complete(protectedArm, 'json').labels.sort(), ['ref', 'related'])
})
test('A host-supplied library changes completions without a name table', () => {
  const features = library({
    lantern: defineFeature(
      z.strictObject({ tint: z.enum(['ice', 'amber']), lumens: z.number() }).describe('Light the cave.'),
      (o) => entity('Lantern', component('power', o.lumens)),
    ),
  })
  const own = languageTools({ features })
  const at = (text: string) => complete(text, 'yaml', own)
  assert.deepEqual(at('compose:\n  - use: |').labels, ['lantern'])
  assert.deepEqual(at('compose:\n  - use: lantern\n    options: { tint: | }').labels.sort(), [
    'amber',
    'ice',
  ])
  assert.deepEqual(at('compose:\n  - use: traveller\n    options: { | }').labels, [])
  assert.deepEqual(at('# compose:\n#   - use: |').labels, [])
})

test('Shipping worlds, authored sources, clocks, replays, scenarios, intent and catalogs are recognized without dispatching actions', () => {
  const bundle = 'works/data/catalog.json'
  const tools = languageTools({
    features: gameFeatures,
    data: openCatalogs(JSON.parse(readFileSync(bundle, 'utf8'))),
  })
  for (const name of [
    'worlds/01-boreal.json',
    'works/expedition.yaml',
    'works/expedition.clock.yaml',
    'works/expedition.compose.yaml',
    'works/expedition.replay.json',
    'works/expedition.scenario.yaml',
    'works/deformation.compose.yaml',
    'works/deformation.replay.json',
    'works/scout.intent.yaml',
    'works/sunbreak.replay.json',
    bundle,
  ]) {
    assert.deepEqual(
      tools.diagnostics({
        name,
        text: readFileSync(name, 'utf8'),
        format: name.endsWith('.json') ? 'json' : 'yaml',
      }),
      [],
      name,
    )
  }
  const body =
    '{"version":1,"entities":[{"kind":"entity","id":"A","components":[],"rules":[{"kind":"when","trigger":{"kind":"at","time":0},"effects":[{"kind":"fail","code":"game.stop"}]}]}],"systems":[]}'
  assert.deepEqual(tools.diagnostics({ name: 'headless.json', text: body, format: 'json' }), [])
})

test('Do not offer completions in prose or duplicate a property, and reject invalid offsets as data', () => {
  const doc = { name: 'partial.json', format: 'json' as const, text: '{"version":1,"entities":[]}' }
  for (const offset of [Number.NaN, -1, 1000, 0.5]) {
    const failure = service.complete(doc, offset)
    assert.equal(failure.ok, false)
    if (!failure.ok) assert.equal(failure.error.code, 'language.offset')
  }
  assert.deepEqual(complete('{"version":1,"entities":[], |}', 'json').labels, ['systems'])
  assert.deepEqual(complete('{"version":1,"message":"use: tr|"}', 'json').labels, [])
  assert.deepEqual(complete('compose: [] # tra|').labels, [])
})

for (const format of ['json', 'yaml'] as const)
  test(
    format + ' · linking plugin option names needs no expansions, class names or neighboring document',
    () => {
      let calls = 0
      const build = () => {
        calls++
        return entity('Light', component('power', 1))
      }
      const light = defineFeature(
        z.strictObject({
          name: z
            .string()
            .meta(symbols(compose(declares('fixture'), declares('dimmer', 'dial', 'power')))),
          dial: z.boolean().optional(),
          power: z.number().optional(),
        }),
        build,
      )
      const switchboard = defineFeature(
        z.strictObject({
          channel: z.string().meta(symbols(refersTo('dimmer'))),
          room: z.string().meta(symbols(refersTo('fixture'))),
          lamp: z.string().meta(symbols(refersTo('fixture'), refersTo('dimmer'))),
        }),
        build,
      )
      const ignored = defineFeature(
        z.strictObject({
          name: z
            .string()
            .meta({ 'x-everlight-symbols': [{ kind: 'declare', space: 'fixture', requires: 5 }] }),
        }),
        build,
      )
      const own = languageTools({
        features: library({ bulb: light, beacon: light, panel: switchboard, ignored }),
      })
      const bulb = (name: string, dial?: boolean, power?: number | null, use = 'bulb') => ({
        use,
        options: { name, dial, power },
      })
      const source = {
        compose: [
          { use: 'panel', options: { room: 'Hall', channel: 'Dim', lamp: 'Hall' } },
          bulb('Dim', false, 0),
          bulb('Hall', true),
          bulb('Null', true, null),
          bulb('true', true, 2, 'beacon'),
          bulb('Dim', true, 3, 'beacon'),
          bulb('bad label', true, 1),
          bulb('Foreign', true, 2, 'other'),
          bulb('Malformed', true, 2, 'ignored'),
        ],
      }
      const text = JSON.stringify({ compose: [bulb('Outer', true, 2)], source }, null, 2)
      const root = { name: 'nested.' + format, format, text }
      const channel = text.indexOf('"Dim"') + 1
      const offer = (position: number) =>
        complete(text.slice(0, position) + '|' + text.slice(position), format, own)
      const items = offer(channel)
      assert.deepEqual(items.labels, ['Dim', 'true'])
      assert.equal(parse(items.apply('true')).source.compose[0].options.channel, 'true')
      assert.deepEqual(offer(text.indexOf('"Hall"') + 1).labels, ['Dim', 'Hall', 'Null', 'true'])
      assert.deepEqual(offer(text.indexOf('"Hall"', channel) + 1).labels, [
        'Dim',
        'Hall',
        'Null',
        'true',
      ])
      const selected = own.definitions(root, channel + 1)
      if (!selected.ok) assert.fail(selected.error.code)
      assert.deepEqual(
        selected.value.map((s) => s.path),
        [1, 5].map((i) => ['source', 'compose', i, 'options', 'name']),
      )
      assert.deepEqual(
        selected.value.map((s) => text.slice(s.start, s.end)),
        ['"Dim"', '"Dim"'],
      )
      assert.deepEqual(service.definitions(root, channel + 1), { ok: true, value: [] })
      assert.deepEqual(complete(text.slice(0, channel) + '|' + text.slice(channel), format).labels, [])
      assert.equal(calls, 0)
    },
  )
