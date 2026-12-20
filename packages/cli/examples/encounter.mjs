// Run with Node 24 in a project with @everlight/cli installed.
// Each step consumes only complete documents returned by earlier commands.
export async function authorEncounter(run) {
  const pipe = (argv, value) => run(argv, { '-': value })
  const numeric = (attributes) =>
    pipe(['create', 'numeric', '--stdin'], { type: 'number', ...attributes })
  const property = async (name, attributes) =>
    pipe(['create', 'property', name, '--stdin'], await numeric(attributes))

  async function resource(name) {
    const field = (id) => run(['create', 'formula', 'ref', name, '--path', JSON.stringify([id])])
    const current = await field('current')
    const maximum = await field('maximum')
    const pair = { '-': current, 'maximum.json': maximum }
    const ratio = await run(['compose', 'formula', 'divide', '--stdin', '--with', 'maximum.json'], pair)
    const overflow = await run(
      ['create', 'predicate', 'above', '--stdin', '--with', 'maximum.json'],
      pair,
    )
    const valid = await pipe(['compose', 'predicate', 'not', '--stdin'], overflow)
    const type = await run(['create', 'struct', '--stdin', '--condition', 'valid.json'], {
      '-': [
        await property('current', { default: 100, min: 0 }),
        await property('maximum', { default: 100, exclusiveMin: 0 }),
        await property('ratio', { computed: ratio }),
      ],
      'valid.json': valid,
    })
    return { type, current }
  }

  const { type, current } = await resource('Health')
  const pool = await run(['compose', 'struct', '--stdin', '--with', 'regen.json'], {
    '-': type,
    'regen.json': await property('regeneration', { default: 0, min: 0 }),
  })
  const health = await pipe(['create', 'component', 'Health', '--type', '-'], pool)
  const mass = await pipe(
    ['create', 'component', 'Mass', '--type', '-'],
    await numeric({ unit: 'kg', exclusiveMin: 0 }),
  )

  const amount = await run([
    'create',
    'event-field',
    'amount',
    '--type',
    'number',
    '--min',
    String(Number.MIN_VALUE),
    '--max',
    String(Number.MAX_VALUE),
  ])
  const hit = await pipe(
    ['create', 'trigger', 'event', 'hit', '--target', 'required', '--fields', '-'],
    amount,
  )
  const payload = await run(['create', 'formula', 'payload', 'amount'])
  const damage = await pipe(
    ['create', 'effect', 'damage', 'Health', '--path', '["current"]', '--expression', '-'],
    payload,
  )
  const emit = await pipe(['create', 'effect', 'emit', 'Damaged', '--expression', '-'], current)
  const ability = await pipe(['compose', 'effect', 'ability', '--stdin'], [damage, emit])
  const rule = await run(
    ['create', 'rule', 'OnHit', '--stdin', '--effects', 'action.json', '--access', 'access.json'],
    {
      '-': hit,
      'action.json': ability,
      'access.json': { reads: [current], writes: [current], emits: ['Damaged'] },
    },
  )
  const system = await pipe(['create', 'system', 'Damage', '--query', '["Health"]', '--stdin'], rule)
  const alive = await pipe(['create', 'predicate', 'above', '--stdin', '--value', '0'], current)
  const living = await pipe(
    ['create', 'query', 'Living', '--requires', '["Health"]', '--predicate', '-'],
    alive,
  )

  const initial = (component, value) => pipe(['create', 'values', component, '--stdin'], value)
  const extend = (id, base, ...parts) =>
    run(['compose', 'entity', id, '--stdin', '--with', 'parts.json'], {
      '-': base,
      'parts.json': parts,
    })
  const template = async (id, component) => extend(id, await run(['create', 'entity', id]), component)
  const character = await template('Character', health)
  const bridge = await template('Bridge', health)
  const rock = await template('Rock', mass)
  const elite = await extend('Elite', character, await initial('Health', { current: 150, maximum: 150 }))
  const rowan = await extend('Rowan', elite, await initial('Health', { current: 120 }))
  const mira = await extend('Mira', elite)
  const gate = await extend('Gate', bridge)
  const stone = await extend('Stone', rock, await initial('Mass', 10))

  return pipe(['create', 'game', '--stdin'], [rowan, mira, gate, stone, system, living])
}

// The installed example uses the public command service with private inputs.
// Write the finished game to stdout only after every step succeeds.
if (import.meta.main) {
  const { createRegistry, execute } = await import('@everlight/cli')
  const { parseArgv } = await import('@everlight/cli/cli')
  const registry = createRegistry()
  const game = await authorEncounter(async (argv, files = {}) => {
    async function read(name) {
      if (!Object.hasOwn(files, name)) throw Error('Missing operand ' + name)
      return JSON.stringify(files[name])
    }
    const { command } = parseArgv(argv, registry, 'encounter')
    const response = await execute(
      command,
      {
        project: '.',
        permissions: Object.keys(files).length ? ['read', 'filesystem'] : ['read'],
        read,
        stdin: () => read('-'),
      },
      registry,
    )
    if (!response.ok) throw Error(argv.join(' ') + ' ' + JSON.stringify(response.error))
    return response.value
  })
  process.stdout.write(JSON.stringify(game, null, 2) + '\n')
}
