import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  above,
  add,
  atomic,
  compareGames,
  compileGame,
  compileGameResult,
  component,
  createGameCompiler,
  defineFeature,
  derive,
  emit,
  ensure,
  entity,
  event,
  functions,
  game,
  gameSchema,
  gameTick,
  guard,
  increment,
  invoke,
  lambda,
  local,
  matching,
  multiply,
  onError,
  partial,
  payload,
  recover,
  ref,
  restoreGame,
  rule,
  seconds,
  sequence,
  set,
  spawn,
  system,
  wait,
  when,
  withValue,
  type Effect,
  type Game,
  type Result,
} from '../packages/engine/src/composition/index.js'
import {
  compilePlayheadResult,
  marker,
  playhead,
  playWhen,
} from '../packages/engine/src/animation/index.js'
import { languageTools } from '../packages/engine/src/language/index.js'
import {
  needs,
  plugin,
  plugins,
  provides,
  registry,
  writes,
} from '../packages/engine/src/plugins/index.js'

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function failure(source: unknown) {
  const result = compileGameResult(source)
  if (result.ok) assert.fail('Expected a failure')
  return result.error
}
const hp = ref('hp')
const hero = (...parts: Parameters<typeof entity>[1][]) =>
  entity('Hero', component('hp', 100), component('shield', 10), ...parts)

// The JSON an author or an AI writes by hand, without any TypeScript helper.
const authored = {
  version: 1,
  functions: {
    scaled: {
      kind: 'function',
      parameters: ['amount', 'rate'],
      body: {
        kind: 'multiply',
        left: { kind: 'local', id: 'amount' },
        right: { kind: 'local', id: 'rate' },
      },
    },
    alive: {
      kind: 'function',
      parameters: [],
      body: { kind: 'above', left: { kind: 'ref', component: 'hp' }, right: 0 },
    },
    // Partial application is data: the rate is already supplied.
    critical: {
      kind: 'function',
      parameters: ['amount'],
      bound: { rate: 2 },
      body: {
        kind: 'invoke',
        function: 'scaled',
        args: [
          { kind: 'local', id: 'amount' },
          { kind: 'local', id: 'rate' },
        ],
      },
    },
    hurt: {
      kind: 'function',
      parameters: ['amount'],
      body: [
        {
          kind: 'increment',
          target: { kind: 'ref', component: 'hp' },
          value: { kind: 'multiply', left: -1, right: { kind: 'local', id: 'amount' } },
        },
        { kind: 'emit', name: 'hurt', value: { kind: 'local', id: 'amount' } },
      ],
    },
  },
  entities: [
    {
      kind: 'entity',
      id: 'Hero',
      components: [
        { kind: 'component', id: 'hp', initial: 100 },
        {
          kind: 'derive',
          id: 'power',
          value: { kind: 'invoke', function: 'critical', args: [{ kind: 'ref', component: 'hp' }] },
        },
      ],
      rules: [
        {
          kind: 'when',
          id: 'hit',
          trigger: { kind: 'event', name: 'hit' },
          effects: [
            {
              kind: 'guard',
              condition: { kind: 'invoke', function: 'alive', args: [] },
              effects: [
                {
                  kind: 'invoke',
                  function: 'hurt',
                  args: [{ kind: 'invoke', function: 'critical', args: [{ kind: 'payload' }] }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  systems: [],
}

test('Plain JSON defines functions and calls them as a value, a condition and an effect', () => {
  const plan = compileGame(JSON.parse(JSON.stringify(authored)))
  const outputs: number[] = []
  const run = plan.create({ onEmit: (e) => outputs.push(e.value as number) })
  assert.equal(run.read(ref('Hero', 'power')), 200)
  run.send('hit', 30)
  assert.equal(run.read(ref('Hero', 'hp')), 40)
  assert.equal(run.read(ref('Hero', 'power')), 80)
  run.send('hit', 30)
  run.send('hit', 30) // alive is false now
  assert.equal(run.read(ref('Hero', 'hp')), -20)
  assert.deepEqual(outputs, [60, 60])
  // Definitions and calls survive in the saved declaration.
  assert.deepEqual(plan.ir.functions, authored.functions)
  assert.deepEqual(plan.ir.entities[0].rules[0].effects, authored.entities[0].rules[0].effects)
})

test('TypeScript helpers declare the same data and expand to the same program', () => {
  const scaled = lambda(['amount', 'rate'], ({ amount, rate }) => multiply(amount, rate))
  const named = compileGame(
    game(
      functions({
        scaled,
        critical: partial(
          lambda(['rate', 'amount'], ({ rate, amount }) => multiply(amount, rate)),
          2,
        ),
      }),
      hero(
        derive('power', invoke('critical', hp)),
        when(event('hit'), increment(hp, invoke('scaled', payload(), -1))),
      ),
    ),
  )
  const inline = compileGame(
    game(
      hero(derive('power', multiply(hp, 2)), when(event('hit'), increment(hp, multiply(payload(), -1)))),
    ),
  )
  assert.deepEqual(named.ir.functions?.critical.bound, { rate: 2 })
  assert.deepEqual(named.graph.rules, inline.graph.rules)
  assert.deepEqual(named.graph.nodes, inline.graph.nodes)
  for (const plan of [named, inline]) {
    const run = plan.create()
    run.send('hit', 7)
    assert.equal(run.read(ref('Hero', 'power')), 186)
  }
  assert.equal(compareGames(named, compileGame(named.ir)).equal, true)
})

test('Functions work in types, systems, queries, observations and spawned entities', () => {
  const source: Game = gameSchema.parse({
    version: 1,
    functions: {
      double: lambda(['x'], ({ x }) => multiply(x, 2)),
      positive: lambda(['x'], ({ x }) => above(x, 0)),
    },
    types: {
      stats: {
        type: 'struct',
        fields: {
          base: { type: 'number', default: 5 },
          total: {
            type: 'number',
            computed: invoke('double', { kind: 'ref', component: 'stats', path: ['base'] }),
          },
        },
        constraints: [invoke('positive', { kind: 'ref', component: 'stats', path: ['base'] })],
      },
    },
    entities: [
      entity('A', component('hp', 3), { kind: 'data', id: 'stats' }),
      entity('B', component('hp', 8)),
    ],
    systems: [
      system('growth', matching('hp'), rule('grow', when(event('grow'), set(hp, invoke('double', hp))))),
    ],
    queries: [
      {
        kind: 'query',
        id: 'strongest',
        requires: ['hp'],
        where: invoke('positive', hp),
        orderBy: [{ value: invoke('double', hp), direction: 'desc' }],
        limit: 1,
      },
    ],
  })
  const plan = compileGame(source)
  const run = plan.create()
  assert.equal(run.read({ kind: 'ref', entity: 'A', component: 'stats', path: ['total'] }), 10)
  assert.deepEqual(run.select('strongest'), ['B'])
  run.send('grow')
  assert.equal(run.read(ref('A', 'hp')), 6)
  const watched = unwrap(plan.formula('A', invoke('double', hp)))
  assert.equal(unwrap(watched.evaluate(run)), 12)
  assert.deepEqual(watched.reads, ['A.hp'])
  const seen = unwrap(plan.predicate('A', invoke('positive', hp)))
  assert.equal(unwrap(seen.evaluate(run)), true)
  run.edit(spawn(entity('C', component('hp', 50), derive('twice', invoke('double', hp)))))
  assert.equal(run.read(ref('C', 'twice')), 100)
  assert.deepEqual(run.select('strongest'), ['C'])
  // The live declaration keeps the calls of rows added while running.
  const copy = restoreGame(JSON.parse(JSON.stringify(run.snapshot())))
  assert.equal(copy.read(ref('C', 'twice')), 100)
  assert.deepEqual(copy.ir.functions, plan.ir.functions)
})

test('A list of effects takes the place of its call without changing what it reads', () => {
  const swap = lambda(['n'], ({ n }) => [set(hp, ref('shield')), set(ref('shield'), add(hp, n))])
  const both = lambda([], [invoke('swap', 0), set(ref('mana'), hp)])
  const world = (...effects: Effect[]) =>
    compileGame(
      game(
        functions({ swap, both, alias: lambda([], invoke('both')) }),
        hero(
          component('mana', 0),
          when(event('go'), set(ref('mana'), 1), ...effects, set(ref('mana'), 9)),
        ),
      ),
    )
  const named = world(invoke('swap', 5))
  const inline = world(...invoke(swap, 5))
  assert.deepEqual(named.graph.rules, inline.graph.rules)
  for (const plan of [named, inline]) {
    const run = plan.create()
    run.send('go')
    assert.deepEqual([run.read(ref('Hero', 'hp')), run.read(ref('Hero', 'shield'))], [10, 105])
  }
  // Later entries of the program map back through the spliced lists.
  const nested = world(invoke('alias'))
  const at = (i: number) => nested.declarationOf(['entities', 0, 'rules', 0, 'effects', i, 'value'])
  const call = ['entities', 0, 'rules', 0, 'effects', 1]
  assert.deepEqual(at(0), { path: ['entities', 0, 'rules', 0, 'effects', 0, 'value'], calls: [] })
  assert.deepEqual(at(2), {
    path: ['functions', 'swap', 'body', 1, 'value'],
    calls: [call, ['functions', 'alias', 'body'], ['functions', 'both', 'body', 0]],
  })
  assert.deepEqual(at(3).path, ['functions', 'both', 'body', 1, 'value'])
  assert.deepEqual(at(4), { path: ['entities', 0, 'rules', 0, 'effects', 2, 'value'], calls: [] })
  const many = Array.from({ length: 33 }, () => invoke('swap', 0))
  const problem = failure({
    ...named.ir,
    entities: [hero(component('mana', 0), when(event('go'), ...many))],
  })
  assert.equal(problem.code, 'function.limit')
  assert.deepEqual(problem.path, ['entities', 0, 'rules', 0, 'effects'])
})

test('Two calls of one function are separate instructions in a save', () => {
  const plan = compileGame(
    game(
      functions({
        later: lambda(['amount'], ({ amount }) => [wait(seconds(1)), increment(hp, amount)]),
      }),
      hero(when(event('go'), sequence(invoke('later', 1), invoke('later', 10)))),
    ),
  )
  const run = plan.create()
  run.send('go')
  run.advanceTo(1)
  assert.equal(run.read(ref('Hero', 'hp')), 101)
  const copy = plan.restore(JSON.parse(JSON.stringify(run.snapshot())))
  for (const world of [run, copy]) {
    world.advanceTo(2)
    assert.equal(world.read(ref('Hero', 'hp')), 111)
  }
})

test('A caller local keeps its meaning inside a function that binds the same name', () => {
  const plan = compileGame(
    game(
      functions({
        store: lambda(['x'], ({ x }) => withValue('n', 100, set(hp, add(x, local('n'))))),
      }),
      hero(when(event('go'), withValue('n', payload(), invoke('store', local('n'))))),
    ),
  )
  const run = plan.create()
  run.send('go', 7)
  assert.equal(run.read(ref('Hero', 'hp')), 107)
})

test('A function can recover, and a rule can recover the failure of a function', () => {
  const plan = compileGame(
    game(
      functions({
        spend: lambda(['n'], ({ n }) =>
          atomic(sequence(increment(hp, multiply(n, -1)), ensure(above(hp, 0), 'hp.low'))),
        ),
      }),
      hero(
        when(event('go'), recover([invoke('spend', payload())], onError('hp.low', emit('refused', 1)))),
      ),
    ),
  )
  const outputs: string[] = []
  const run = plan.create({ onEmit: (e) => outputs.push(e.name) })
  run.send('go', 500)
  assert.equal(run.read(ref('Hero', 'hp')), 100)
  assert.deepEqual(outputs, ['refused'])
  const [row] = unwrap(plan.failurePaths()).rules
  const site = row.handled.find((item) => item.code === 'hp.low')!
  // The report names the program. declarationOf returns the authored place.
  const { path, calls } = plan.declarationOf(site.path)
  assert.deepEqual(path, ['functions', 'spend', 'body', 'effects', 0, 'effects', 1])
  assert.deepEqual(calls, [['entities', 0, 'rules', 0, 'effects', 0, 'effects', 0]])
})

test('Wrong calls are errors with a stable code at the authored position', () => {
  const effect = ['entities', 0, 'rules', 0, 'effects', 0]
  const f = {
    twice: lambda(['x'], ({ x }) => multiply(x, 2)),
    alive: lambda([], above(hp, 0)),
    heal: lambda(['x'], ({ x }) => increment(hp, x)),
  }
  const at = (...effects: Parameters<typeof when>[1][]) =>
    game(functions(f), hero(when(event('go'), ...effects)))
  const missing = failure(at(set(hp, invoke('nope', 1))))
  assert.equal(missing.code, 'function.missing')
  assert.deepEqual(missing.path, [...effect, 'value', 'function'])
  const arity = failure(at(invoke('heal')))
  assert.equal(arity.code, 'function.arity')
  assert.deepEqual(arity.path, [...effect, 'args'])
  assert.deepEqual([arity.context.expected, arity.context.received], [1, 0])
  for (const [source, expected, received] of [
    [at(set(hp, invoke('alive'))), 'expression', 'condition'],
    [at(guard(invoke('twice', 1), set(hp, 1))), 'condition', 'expression'],
    [at(invoke('twice', 1)), 'effect', 'expression'],
    [at(set(hp, invoke('heal', 1))), 'expression', 'effect'],
  ] as const) {
    const problem = failure(source)
    assert.equal(problem.code, 'function.result')
    assert.deepEqual([problem.context.expected, problem.context.received], [expected, received])
  }
  // Without any table, every position still reports the missing function.
  for (const part of [set(hp, invoke('nope')), guard(invoke('nope'), set(hp, 1)), invoke('nope')])
    assert.equal(failure(game(hero(when(event('go'), part)))).code, 'function.missing')
})

test('Definitions are checked even when nothing calls them', () => {
  const world = (table: unknown) => ({ version: 1, functions: table, entities: [], systems: [] })
  const fn = (body: unknown, rest = {}) => ({ kind: 'function', parameters: [], body, ...rest })
  const self = failure(world({ a: fn(invoke('b')), b: fn(add(1, invoke('a'))) }))
  assert.equal(self.code, 'function.cycle')
  assert.deepEqual(self.context.cycle, ['a', 'b', 'a'])
  const unknown = failure(world({ a: fn(add(1, invoke('zzz'))) }))
  assert.equal(unknown.code, 'function.missing')
  assert.deepEqual(unknown.path, ['functions', 'a', 'body', 'right', 'function'])
  const free = failure(world({ a: fn(local('x')) }))
  assert.equal(free.code, 'function.unbound')
  assert.deepEqual(free.path, ['functions', 'a', 'body'])
  assert.equal(
    failure(world({ a: fn(local('x'), { bound: { x: local('y') } }) })).code,
    'function.unbound',
  )
  assert.equal(
    failure(world({ a: fn(1, { parameters: ['x'], bound: { x: 1 } }) })).code,
    'function.duplicateParameter',
  )
})

test('A small declaration cannot expand without a limit', () => {
  const table: Record<string, unknown> = {
    f0: lambda(['x'], ({ x }) => add(x, x)),
  }
  for (let i = 1; i < 40; i++)
    table['f' + i] = lambda(['x'], ({ x }) => invoke('f' + (i - 1), invoke('f' + (i - 1), x)))
  const start = performance.now()
  const problem = failure({ version: 1, functions: table, entities: [], systems: [] })
  assert.equal(problem.code, 'function.limit')
  assert.ok(performance.now() - start < 5000)
})

test('A mistake inside a body is reported once in the body, with the calls that reach it', () => {
  const source = game(
    functions({ bad: lambda(['x'], ({ x }) => set(ref('mana'), x)) }),
    hero(when(event('a'), invoke('bad', 1)), when(event('b'), guard(above(hp, 0), invoke('bad', 2)))),
  )
  const problem = failure(source)
  assert.deepEqual(problem.path, ['functions', 'bad', 'body', 'target', 'component'])
  assert.deepEqual(problem.context.calls, [['entities', 0, 'rules', 0, 'effects', 0]])
  // An argument belongs to the caller, not to the function that uses it.
  const argument = failure(
    game(
      functions({
        outer: lambda(['x'], ({ x }) => invoke('inner', x)),
        inner: lambda(['y'], ({ y }) => set(hp, add(1, y))),
      }),
      hero(when(event('a'), invoke('outer', ref('mana')))),
    ),
  )
  assert.deepEqual(argument.path, ['entities', 0, 'rules', 0, 'effects', 0, 'args', 0, 'component'])
})

test('Fragments share one definition and refuse two meanings for a name', () => {
  const f = functions({ twice: lambda(['x'], ({ x }) => multiply(x, 2)) })
  const merged = game(f, f, hero(derive('d', invoke('twice', hp))))
  assert.deepEqual(Object.keys(merged.functions!), ['twice'])
  assert.throws(
    () => game(f, functions({ twice: lambda(['x'], ({ x }) => multiply(x, 3)) })),
    (e: { data?: { code: string; path: unknown } }) =>
      e.data?.code === 'composition.duplicate' &&
      JSON.stringify(e.data.path) === JSON.stringify(['parts', 1, 'functions', 'twice']),
  )
})

test('The incremental compiler rebuilds rules when a function changes', () => {
  const compiler = createGameCompiler()
  const source = (rate: number, amount: number) =>
    game(
      functions({ scaled: lambda(['x'], ({ x }) => multiply(x, rate)) }),
      hero(
        rule('one', when(event('one'), increment(hp, invoke('scaled', amount)))),
        rule('two', when(event('two'), set(hp, 1))),
      ),
    )
  compiler.compile(source(2, 1))
  assert.equal(compiler.compile(source(2, 1)).report.counts.reused, 2)
  assert.deepEqual(compiler.compile(source(2, 5)).report.reused, ['Hero#two'])
  const { plan, report } = compiler.compile(source(3, 5))
  assert.equal(report.counts.compiled, 2)
  const run = plan.create()
  run.send('one')
  assert.equal(run.read(ref('Hero', 'hp')), 115)
})

test('A plugin cannot hide an undeclared access behind a function', () => {
  const expand = (body: 'hp' | 'gold', call = 'pay') => {
    const till = defineFeature(z.strictObject({}), () =>
      game(
        functions({ pay: lambda(['x'], ({ x }) => set(ref(body), x)) }),
        entity('Till', component('hp', 1), when(event('buy'), invoke(call, 3))),
      ),
    )
    const host = registry(plugin('shop', 1, provides('till', till, writes('hp'))))
    const selected = host.link(plugins(needs('shop', 1)))
    return selected.features.expandResult({ version: 1, compose: [{ use: 'till', options: {} }] })
  }
  unwrap(expand('hp'))
  const hidden = expand('gold')
  if (hidden.ok) assert.fail('Expected a failure')
  assert.equal(hidden.error.cause?.code, 'plugin.access')
  assert.equal(hidden.error.cause?.context.access, 'writes')
  assert.equal(hidden.error.cause?.context.name, 'gold')
  // A body outside the plugin cannot be checked against its contract.
  const outside = expand('hp', 'elsewhere')
  if (outside.ok) assert.fail('Expected a failure')
  assert.equal(outside.error.cause?.context.access, 'calls')
  assert.equal(outside.error.cause?.context.name, 'elsewhere')
})

test('A marker accepts function values but no opaque function effects', () => {
  unwrap(
    compilePlayheadResult(
      playhead(
        'clip',
        playWhen(event('play')),
        marker(seconds(1), set(ref('Door', 'open'), invoke('f'))),
      ),
    ),
  )
  const hidden = compilePlayheadResult(
    playhead('clip', playWhen(event('play')), marker(seconds(1), invoke('anything'))),
  )
  if (hidden.ok) assert.fail('Expected a failure')
  assert.equal(hidden.error.code, 'animation.functionCall')
  assert.deepEqual(hidden.error.path, ['markers', 0, 'effects', 0, 'function'])
})

test('The editor completes function names and the parameters in scope', () => {
  const tools = languageTools()
  function labels(sample: string) {
    const offset = sample.indexOf('|')
    const result = tools.complete(
      { name: 'camp.game.json', format: 'json', text: sample.replace('|', '') },
      offset,
    )
    return unwrap(result).map((item: { label: string }) => item.label)
  }
  const table =
    '"functions":{"twice":{"kind":"function","parameters":["amount"],"bound":{"rate":2},"body":'
  const rest =
    '}},"entities":[{"kind":"entity","id":"A","components":[],"rules":[{"trigger":{"kind":"event","name":"go"},"effects":['
  assert.deepEqual(
    labels(
      '{"version":1,' +
        table +
        '1' +
        rest +
        '{"kind":"invoke","function":"|","args":[]}]}]}],"systems":[]}',
    ),
    ['twice'],
  )
  assert.deepEqual(
    labels('{"version":1,' + table + '{"kind":"local","id":"|"}}},"entities":[],"systems":[]}').sort(),
    ['amount', 'rate'],
  )
  const kinds = labels('{"version":1,' + table + '{"kind":"|"}}},"entities":[],"systems":[]}')
  for (const kind of ['local', 'invoke', 'multiply', 'above', 'increment'])
    assert.equal(kinds.includes(kind), true, kind)
})

test('Rows without calls keep their identity and the clock still reaches a body', () => {
  const plan = compileGame(
    game(
      functions({ elapsed: lambda(['from'], ({ from }) => add(gameTick(), multiply(from, -1))) }),
      hero(derive('age', invoke('elapsed', 5))),
    ),
  )
  const run = plan.create()
  run.advanceTo(1)
  assert.equal(run.read(ref('Hero', 'age')), 1e6 - 5)
  assert.deepEqual(plan.graph.nodes.find((n) => n.id === 'Hero.age')?.inputs, ['$time'])
})
