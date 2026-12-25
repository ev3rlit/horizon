import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { parse, stringify } from 'yaml'
import * as expr from '../packages/engine/src/composition'
import {
  component,
  compose,
  declares,
  defineFeature,
  entity,
  library,
  refersTo,
  symbols,
} from '../packages/engine/src/composition'
import { languageTools } from '../packages/engine/src/language'
import { gameFeatures } from '../works/library'
import { openCatalogs } from '../packages/engine/src/game-data'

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
  assert.deepEqual(complete(game + 'withV|', 'json').labels, ['withValue'])
  const bind = game + 'withValue","id":"rate","'
  assert.deepEqual(complete(bind + 'value":{"kind":"loc|', 'json').labels, [])
  assert.deepEqual(complete(bind + 'effects":[{"kind":"emit","value":{"kind":"loc|', 'json').labels, [
    'local',
  ])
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
    'examples/studio/worlds/01-boreal.json',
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
  assert.deepEqual(complete('{"version":1,"entities":[], |}', 'json').labels, [
    'types',
    'functions',
    'templates',
    'systems',
    'queries',
    'relationTypes',
    'catalog',
    'processors',
  ])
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

const denied = (key: string) => expr.reason('sale.short', expr.detail(key, 2))
const refusal = expr.recover(
  expr.sequence(
    expr.guard(expr.equals(expr.payload(), 1), expr.reject(denied('available'))),
    expr.guard(
      expr.equals(expr.payload(), 2),
      expr.ensure(
        expr.equals(1, 0),
        expr.reason('sale.short', expr.detail('available', 3), expr.detail('required', 6)),
      ),
    ),
    expr.guard(expr.equals(expr.payload(), 3), expr.fail(denied('lost'))),
    expr.guard(
      expr.equals(expr.payload(), 4),
      expr.reject(expr.reason('sale.closed', expr.detail('hour', 22))),
    ),
    expr.recover(
      expr.reject(denied('hidden')),
      expr.onError(
        'sale.short',
        expr.fail(expr.reason('sale.short', expr.detail('forwarded', expr.reported('hidden')))),
      ),
    ),
  ),
  expr.onError(
    { code: 'sale.short', kind: 'rejection' },
    expr.emit('restock', expr.reported('available', expr.reported('required', 0))),
  ),
  expr.onError('sale.short', expr.emit('alert', expr.reported('forwarded', 0))),
)
const cart = expr.game(expr.entity('Cart', expr.when(expr.event('buy'), refusal)))
for (const format of ['json', 'yaml'] as const) {
  const serialize = (v: unknown) =>
    format === 'json' ? JSON.stringify(v) : stringify(v, { aliasDuplicateObjects: false })
  const locate = (text: string, word: string, occurrence: number) => {
    const offsets = Array.from(
      text.matchAll(new RegExp(word.replaceAll('.', '\\.'), 'g')),
      (hit) => hit.index,
    )
    const offset = offsets.at(occurrence)
    assert.notEqual(offset, undefined, word)
    return offset!
  }
  const ask = (text: string, word: string, n: number, prefix = 0) => {
    const offset = locate(text, word, n) + prefix
    return complete(text.slice(0, offset) + '|' + text.slice(offset), format)
  }
  const places = (text: string, word: string, n: number) => {
    const at = service.definitions({ name: 'cart.' + format, format, text }, locate(text, word, n) + 1)
    if (!at.ok) assert.fail(JSON.stringify(at.error))
    return at.value.map((item) => item.start)
  }
  test(
    format +
      ' · a local name resolves to the nearest visible declaration, including inside a shadow initializer',
    () => {
      const price = expr.local('quotedRate')
      const quantity = expr.local('packSize')
      const total = expr.local('subTotal')
      const offer = expr.withValue(
        price,
        6,
        expr.sequence(
          expr.withValue(
            quantity,
            price,
            expr.withValue(
              price,
              expr.add(price, 1),
              expr.withValue(
                total,
                expr.multiply(price, quantity),
                expr.recover(
                  expr.reject(expr.reason('offer.full', expr.detail('original', price))),
                  expr.onError('offer.full', expr.emit('change', expr.reported('original', total))),
                ),
              ),
            ),
          ),
          expr.emit('end', price),
        ),
      )
      const rule = expr.when(expr.event('checkout'), offer)
      const game = expr.game(expr.entity('Desk', rule))
      const dormant = expr.game(
        expr.entity('Empty'),
        expr.dynamic(expr.system('Orders', expr.matching('open'), rule)),
      )
      for (const root of [
        game,
        dormant,
        { kind: 'network', game },
        { simulation: { game } },
        { kind: 'everlight.save', snapshot: { game } },
        { kind: 'streaming', chunks: [{ source: game }] },
      ]) {
        const text = serialize(root)
        const quote = format === 'json' ? 1 : 0
        const at = (i: number) => locate(text, 'quotedRate', i) - quote
        assert.deepEqual(places(text, 'quotedRate', 1), [at(0)])
        assert.deepEqual(places(text, 'quotedRate', 3), [at(0)])
        assert.deepEqual(places(text, 'quotedRate', 4), [at(2)])
        assert.deepEqual(places(text, 'quotedRate', 5), [at(2)])
        assert.deepEqual(places(text, 'quotedRate', -1), [at(0)])
        assert.deepEqual(places(text, 'subTotal', -1), [locate(text, 'subTotal', 0) - quote])
        assert.deepEqual(ask(text, 'quotedRate', 3).labels.sort(), ['packSize', 'quotedRate'])
        assert.deepEqual(ask(text, 'quotedRate', -1).labels, ['quotedRate'])
        assert.deepEqual(ask(text, 'subTotal', -1).labels.sort(), ['packSize', 'quotedRate', 'subTotal'])
        const edit = ask(text, 'quotedRate', 4, 4)
        assert.deepEqual(edit.labels, ['quotedRate'])
        assert.equal(edit.apply('quotedRate'), text)
      }
    },
  )
  test(format + ' · hidden values and opaque options cannot supply a binding', () => {
    const absent = expr.local('notDeclared')
    const spare = expr.withValue(absent, absent, expr.emit('point', absent))
    const use = expr.when(
      expr.event('write'),
      expr.parallel(spare, expr.emit('other', absent)),
      expr.emit('wrong', absent),
    )
    const doc = serialize(expr.game(expr.entity('Dock', use)))
    for (const index of [1, 3, 4]) {
      assert.deepEqual(places(doc, 'notDeclared', index), [])
      assert.deepEqual(ask(doc, 'notDeclared', index).labels, [])
    }
    const opaque = serialize({
      entities: [
        {
          rules: [
            {
              effects: [
                {
                  kind: 'withValue',
                  id: 'secret',
                  effects: [
                    {
                      kind: 'emit',
                      value: { kind: 'call', options: { kind: 'local', id: 'secret' }, args: [] },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    })
    assert.deepEqual(places(opaque, 'secret', 1), [])
    assert.deepEqual(ask(opaque, 'secret', 1).labels, [])
  })
  test(format + ' · the nearest matching error handler sees only its own named observations', () => {
    for (const wrapped of [
      cart,
      { kind: 'network', game: cart },
      { simulation: { game: cart } },
      { kind: 'everlight.save', snapshot: { game: cart } },
    ]) {
      const text = serialize(wrapped)
      assert.deepEqual(ask(text, 'available', -1).labels.sort(), ['available', 'required'])
      assert.deepEqual(ask(text, 'required', -1).labels.sort(), ['available', 'required'])
      assert.deepEqual(ask(text, 'forwarded', -1).labels.sort(), ['forwarded', 'lost'])
      assert.deepEqual(ask(text, 'hidden', -1).labels, ['hidden'])
      const quote = format === 'json' ? 1 : 0
      assert.deepEqual(
        places(text, 'available', -1),
        [0, 1].map((i) => locate(text, 'available', i) - quote),
      )
      assert.deepEqual(places(text, 'hidden', -1), [locate(text, 'hidden', 0) - quote])
      assert.deepEqual(places(text, 'forwarded', -1), [locate(text, 'forwarded', 0) - quote])
      const edit = ask(text, 'required', -1, 2)
      assert.deepEqual(edit.labels, ['required'])
      assert.equal(edit.apply('required'), text)
    }
  })
  test(format + ' · recovery codes jump to each local source and honor earlier typed selectors', () => {
    const text = serialize(cart)
    const start = (n: number) => locate(text, 'sale.short', n) - (format === 'json' ? 1 : 0)
    assert.deepEqual(places(text, 'sale.short', -2), [start(0), start(1)])
    assert.deepEqual(places(text, 'sale.short', -1), [start(2), start(5)])
    assert.deepEqual(places(text, 'sale.short', 4), [start(3)])
    assert.deepEqual(ask(text, 'sale.short', -2, 5).labels.sort(), ['sale.closed', 'sale.short'])
    assert.deepEqual(ask(text, 'sale.short', -1, 5).labels.sort(), ['sale.closed', 'sale.short'])
    const filtered = expr.game(
      expr.entity(
        'Door',
        expr.when(
          expr.event('unlock'),
          expr.recover(
            expr.sequence(expr.reject('key.wrong'), expr.fail('key.lost')),
            expr.onError({ code: 'key.wrong', kind: 'rejection' }, expr.emit('error')),
            expr.onError('key.lost', expr.emit('missing')),
          ),
        ),
      ),
    )
    const sample = serialize(filtered)
    assert.deepEqual(ask(sample, 'key.wrong', -1).labels, ['key.wrong'])
    assert.deepEqual(ask(sample, 'key.lost', -1).labels, ['key.lost'])
  })
}

test('Unfinished handler IDs resolve in an open rule without binding primitives or interpreting opaque options', () => {
  const text = JSON.stringify(cart)
  const cut = text.lastIndexOf('"available"')
  assert.deepEqual(complete(text.slice(0, cut) + '"ava|', 'json').labels, ['available'])
  const options = { kind: 'call', id: 'audit.read', version: 1, options: { ...refusal }, args: [] }
  const sealed = JSON.stringify(
    expr.game(expr.entity('Cart', expr.when(expr.event('buy'), expr.emit('x', 1)))),
  ).replace('"value":1', '"value":' + JSON.stringify(options))
  const pos = sealed.lastIndexOf('"available"') + 2
  assert.deepEqual(complete(sealed.slice(0, pos) + '|' + sealed.slice(pos), 'json').labels, [])
  assert.deepEqual(service.definitions({ name: 'audit.json', format: 'json', text: sealed }, pos), {
    ok: true,
    value: [],
  })
})
