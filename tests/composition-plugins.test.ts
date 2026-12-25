import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { parse, stringify } from 'yaml'
import {
  component,
  defineFeature,
  entity,
  compileGame,
  expandGame,
  when,
  deadline,
  changed,
  event,
  increment,
  ref,
  emit,
  derive,
  related,
  guard,
  above,
  sequence,
  recover,
  onError,
  reject,
  fail,
  system,
  matching,
  dynamic,
  set,
  type Result,
} from '../packages/engine/src/composition'
import { declarationSource } from '../packages/engine/src/authoring'
import { languageTools } from '../packages/engine/src/language'
import {
  registry,
  registryResult,
  plugin,
  needs,
  plugins,
  provides,
  reads,
  writes,
  emits,
  raises,
  type Contract,
} from '../packages/engine/src/plugins'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function error(result: Result<unknown>) {
  if (result.ok) assert.fail('Expected a failure')
  return result.error
}
let expanded = 0
const grove = (initial: number) =>
  defineFeature(z.strictObject({ id: z.string() }), ({ id }) => {
    expanded++
    return entity(
      id,
      component('trees', initial),
      when(event('grow'), increment('trees', 1), emit('bloom')),
    )
  })
const forest = (version: number) =>
  plugin(
    'simulation.forest',
    version,
    provides('grove', grove(version * 5), reads('trees'), writes('trees'), emits('bloom')),
  )
const dep = needs('simulation.forest', 1)
const left = plugin('biome.alpine', 1, dep)
const right = plugin('biome.winter', 2, dep)
const genre = plugin('genre.reserve', 1, needs('biome.alpine', 1), needs('biome.winter', 2))
const chosen = plugins(needs('genre.reserve', 1))
const live = { version: 1, compose: [{ use: 'grove', options: { id: 'Birch' } }] }

test('A selected diamond links each exact version once without invoking dormant features', () => {
  expanded = 0
  const entries = [forest(2), right, genre, forest(1), left]
  const host = registry(entries)
  const chosenJSON = value(host.resolve(JSON.parse(JSON.stringify(chosen))))
  const chosenYAML = value(registry(...entries.reverse()).resolve(parse(stringify(chosen))))
  assert.equal(expanded, 0)
  assert.deepEqual(chosenJSON.lock, chosenYAML.lock)
  assert.ok(Object.isFrozen(chosenJSON.lock))
  assert.deepEqual(
    chosenJSON.lock.packages.map((x) => [x.id, x.version]),
    [
      ['simulation.forest', 1],
      ['biome.alpine', 1],
      ['biome.winter', 2],
      ['genre.reserve', 1],
    ],
  )
  assert.deepEqual(
    host.search('trees').map((x) => x.version),
    [1, 2],
  )
  assert.deepEqual(
    chosenJSON.features.search().map((x) => x.use),
    ['grove'],
  )
  assert.equal(expanded, 0)
  const run = compileGame(expandGame(chosenJSON.features, live)).create()
  assert.equal(expanded, 1)
  assert.equal(run.read(ref('Birch', 'trees')), 5)
  assert.equal(run.send('grow')[0].name, 'bloom')
  assert.equal(run.read(ref('Birch', 'trees')), 6)
  run.dispose()
  const v2 = value(host.resolve(plugins(needs('simulation.forest', 2))))
  const other = compileGame(expandGame(v2.features, live)).create()
  assert.equal(other.read(ref('Birch', 'trees')), 10)
  const service = languageTools({ features: v2.features })
  const text = 'version: 1\ncompose:\n  - use: gr'
  assert.deepEqual(
    value(service.complete({ name: 'a.yaml', format: 'yaml', text }, text.length)).map((x) => x.label),
    ['grove'],
  )
  assert.deepEqual(service.diagnostics({ name: 'a.yaml', format: 'yaml', text: stringify(live) }), [])
  assert.deepEqual(JSON.parse(JSON.stringify(host.catalog())), host.catalog())
})

test('Resolve missing requirements, incompatible pins and cycles to selection paths before expansion', () => {
  expanded = 0
  const incomplete = registry(genre, left, right)
  const missing = error(incomplete.resolve(chosen))
  assert.equal(missing.code, 'plugin.missing')
  assert.deepEqual(missing.path, ['requires', 0])
  assert.equal(missing.context.id, 'simulation.forest')
  assert.deepEqual(missing.context.chain, ['genre.reserve@1', 'biome.alpine@1', 'simulation.forest@1'])
  const yaml = stringify(chosen)
  const source = declarationSource(yaml, 'yaml')
  const [location] = source.diagnose(missing)
  assert.match(yaml.slice(location.start.offset, location.end.offset), /genre.reserve/)
  const conflict = error(
    registry(genre, left, right, forest(1), forest(2)).resolve(
      plugins(needs('genre.reserve', 1), needs('simulation.forest', 2)),
    ),
  )
  assert.equal(conflict.code, 'plugin.conflict')
  assert.deepEqual(conflict.path, ['requires', 1])
  assert.deepEqual(conflict.cause?.path, ['requires', 0])
  const cycle = registry(plugin('zone', 1, needs('snow', 1)), plugin('snow', 1, needs('zone', 1)))
  const loop = error(cycle.resolve(plugins(needs('zone', 1))))
  assert.equal(loop.code, 'plugin.cycle')
  assert.deepEqual(loop.context.chain, ['zone@1', 'snow@1', 'zone@1'])
  assert.equal(expanded, 0)
})
test('Duplicate releases and ambiguous exports are rejected, while unrelated providers stay dormant', () => {
  const duplicate = error(registryResult(forest(1), forest(1)))
  assert.equal(duplicate.code, 'plugin.duplicate')
  const second = plugin(
    'private',
    1,
    provides('grove', grove(1), reads('trees'), writes('trees'), emits('bloom')),
  )
  const host = registry(second, forest(1))
  value(host.resolve(plugins(dep)))
  const collision = error(host.resolve(plugins(dep, needs('private', 1))))
  assert.equal(collision.code, 'plugin.ambiguous')
  assert.deepEqual(collision.path, ['requires', 1])
  assert.deepEqual(collision.cause?.path, ['requires', 0])
  assert.equal(error(host.resolve(plugins(needs('private', 2)))).code, 'plugin.version')
})

for (const [trigger, key] of [
  [deadline(related('clock', 'due')), 'tick'],
  [changed(related('clock', 'due')), 'source'],
] as const)
  test(trigger.kind + ' must declare its read even when there are no matching ECS rows', () => {
    const plan = defineFeature(z.strictObject({}), () =>
      dynamic(system('Bells', matching('present'), when(trigger, emit('ring')))),
    )
    const host = registry(plugin('bells', 1, provides('chime', plan, reads('present'), emits('ring'))))
    const selected = host.link(plugins(needs('bells', 1)))
    const problem = error(
      selected.features.expandResult({ version: 1, compose: [{ use: 'chime', options: {} }] }),
    )
    assert.equal(problem.cause?.code, 'plugin.access')
    assert.equal(problem.cause.context.access, 'reads')
    assert.equal(problem.cause.context.name, 'due')
    assert.deepEqual((problem.cause.context.fragmentPath as string[]).slice(-2), ['trigger', key])
  })

test('A feature cannot hide an undeclared effect in a handler or a currently empty ECS query', () => {
  const plan = defineFeature(z.strictObject({}), () =>
    dynamic(
      system(
        'Weather',
        matching('rain'),
        when(
          event('wind'),
          recover(
            reject('air.calm'),
            onError(
              'air.calm',
              sequence(
                guard(above(ref('wind'), 2), set('surface', ref('rain'))),
                emit('snow'),
                fail('air.frost'),
              ),
            ),
          ),
        ),
      ),
    ),
  )
  const permissions = [
    reads('rain'),
    raises('air.calm'),
    reads('wind'),
    writes('surface'),
    emits('snow'),
    raises('air.frost'),
  ]
  const expected: [keyof Contract, string][] = [
    ['reads', 'rain'],
    ['raises', 'air.calm'],
    ['reads', 'wind'],
    ['writes', 'surface'],
    ['emits', 'snow'],
    ['raises', 'air.frost'],
  ]
  const request = plugins(needs('weather', 2))
  const input = { version: 1, compose: [{ use: 'weatherSystem', options: {} }] }
  for (const [index, [access, name]] of expected.entries()) {
    const selected = registry(
      plugin('weather', 2, provides('weatherSystem', plan, permissions.slice(0, index))),
    ).link(request)
    const problem = error(selected.features.expandResult(input))
    assert.equal(problem.code, 'feature.expand')
    assert.deepEqual(problem.path, ['compose', 0, 'options'])
    assert.equal(problem.cause?.code, 'plugin.access')
    assert.equal(problem.cause.context.access, access)
    assert.equal(problem.cause.context.name, name)
    assert.equal(problem.cause.context.plugin, 'weather')
    assert.ok(Array.isArray(problem.cause.context.fragmentPath))
    assert.deepEqual(JSON.parse(JSON.stringify(problem)), problem)
  }
  const weather = registry(plugin('weather', 2, provides('weatherSystem', plan, permissions))).link(
    request,
  )
  const compiled = compileGame(expandGame(weather.features, input))
  assert.equal(compiled.graph.rules.length, 0)
})

test('Component definitions, derived columns and relation reads are checked on each output, including arrays', () => {
  const cells = defineFeature(z.strictObject({}), () => [
    entity('Sea', component('water', 4)),
    entity('Gulf', derive('flow', related('tide', 'water'))),
  ])
  const host = registry(plugin('oceans', 1, provides('currents', cells, writes('water', 'flow'))))
  const selected = host.link(plugins(needs('oceans', 1)))
  const invalid = error(
    selected.features.expandResult({ version: 1, compose: [{ use: 'currents', options: {} }] }),
  )
  assert.equal(invalid.cause?.code, 'plugin.access')
  assert.equal(invalid.cause.context.name, 'water')
  assert.equal(invalid.cause.context.access, 'reads')
  assert.deepEqual(invalid.cause.context.fragmentPath, [1, 'components', 0, 'value'])
})

test('Malformed generated fragments retain the provider and cause in a serializable invariant error', () => {
  const broken = defineFeature(z.strictObject({}), () => ({ ...entity('Area'), id: 'bad name' }))
  const selected = registry(plugin('fault', 2, provides('area', broken))).link(
    plugins(needs('fault', 2)),
  )
  const problem = error(
    selected.features.expandResult({ version: 1, compose: [{ use: 'area', options: {} }] }),
  )
  assert.equal(problem.kind, 'invariant')
  assert.equal(problem.cause?.code, 'plugin.output')
  assert.equal(problem.cause.context.plugin, 'fault')
  assert.equal(problem.cause.context.version, 2)
  assert.equal(problem.cause.cause?.code, 'schema.invalid')
  assert.deepEqual(JSON.parse(JSON.stringify(problem)), problem)
})
test('Language tools validate pinned requirements and list installed IDs without running features', () => {
  const host = registry(forest(1), left, right, genre)
  const tools = languageTools({ registry: host })
  const text = 'kind: plugins\nversion: 1\nrequires:\n  - {id: simu, version: 2}'
  const doc = { name: 'choice.yaml', format: 'yaml' as const, text }
  const ids = value(tools.complete(doc, text.indexOf('simu') + 4))
  assert.deepEqual(
    ids.map((x) => x.label),
    ['simulation.forest'],
  )
  assert.equal(tools.diagnostics(doc)[0]?.code, 'plugin.missing')
  const installed = { ...doc, text: text.replace('simu', 'simulation.forest') }
  assert.equal(tools.diagnostics(installed)[0]?.code, 'plugin.version')
  assert.deepEqual(tools.diagnostics({ ...doc, text: stringify(chosen) }), [])
  assert.deepEqual(languageTools().diagnostics(installed), [])
})

test('The grove runs without gameplay and the orchard compiles to the same replay with no installed plug-ins', async () => {
  const { readFileSync } = await import('node:fs')
  const { forest, orchard, gamePlugins } = await import('../works/plugins')
  const { compileScenario } = await import('../packages/engine/src/scenario')
  const read = (path: string) => parse(readFileSync('works/' + path + '.yaml', 'utf8'))
  const bare = registry(forest)
  const selection = read('grove.plugins')
  const chosen = bare.link(selection)
  assert.deepEqual(chosen.lock, gamePlugins.link(selection).lock)
  const plan = compileGame(expandGame(chosen.features, read('grove.compose')))
  assert.equal(plan.accepts('pick'), false)
  const wild = plan.create()
  const group = read('orchard.plugins')
  const incomplete = error(registry(orchard, forest).resolve(group))
  assert.deepEqual(incomplete.context.chain, ['genre.orchard@1', 'gameplay.harvest@1'])
  const selected = gamePlugins.link(group)
  const story = compileScenario(read('orchard.scenario'), selected)
  const offline = compileScenario(JSON.parse(JSON.stringify(story.ir)))
  const outputs: number[] = [],
    copied: number[] = []
  const game = story.create({ onEmit: (o) => outputs.push(o.time) })
  const replay = offline.create({ onEmit: (o) => copied.push(o.time) })
  const early = game.trySend('pick')
  assert.equal(error(early).code, 'grove.empty')
  assert.deepEqual(outputs, [])
  assert.equal(game.read(ref('Pear', 'fruit')), 0)

  // Independent oracle keeps one entry per plant. Each adult bears one
  // fruit and creates one seedling. Last year's seedlings take empty slots.
  let plants = ['adult', 'adult'],
    stock = 0
  for (let season = 1; season <= 48; season++) {
    const old = plants.filter((x) => x === 'adult')
    stock += old.length
    plants = [...plants.slice(0, 15).map(() => 'adult'), ...old.map(() => 'young')]
    wild.advanceTo(season)
    game.advanceTo(season)
    replay.advanceTo(season)
    const expected = {
      'Pear.trees': plants.filter((x) => x === 'adult').length,
      'Pear.seedlings': plants.filter((x) => x === 'young').length,
      'Pear.fruit': stock,
    }
    assert.deepEqual({ ...wild.inspect().values }, expected)
    const picked = Number(season >= 2) + Number(season >= 3)
    assert.deepEqual({ ...game.inspect().values }, { ...expected, 'Pear.fruit': stock - picked })
    assert.deepEqual(game.inspect(), replay.inspect())
  }
  assert.deepEqual(outputs, [1.5, 2.5])
  assert.deepEqual(copied, outputs)
  wild.dispose()
  game.dispose()
  replay.dispose()
})
