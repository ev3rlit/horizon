// Run with Node 24 in a project with @everlight/cli installed.
import { declarations, printExample } from './authoring.mjs'

export async function authorCharacter(run) {
  const { pipe, template } = declarations(run)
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
  const character = await template('Character', health)
  return { character, health, current }
}

export async function authorDamage(run, current) {
  const { pipe } = declarations(run)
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
  return pipe(['create', 'system', 'Damage', '--query', '["Health"]', '--stdin'], rule)
}

export async function authorLiving(run, current) {
  const { pipe } = declarations(run)
  const alive = await pipe(['create', 'predicate', 'above', '--stdin', '--value', '0'], current)
  return pipe(['create', 'query', 'Living', '--requires', '["Health"]', '--predicate', '-'], alive)
}

export async function authorEncounter(run) {
  const { pipe, initial, extend, template } = declarations(run)
  const { character, health, current } = await authorCharacter(run)
  const mass = await pipe(
    ['create', 'component', 'Mass', '--type', '-'],
    await pipe(['create', 'numeric', '--stdin'], { type: 'number', unit: 'kg', exclusiveMin: 0 }),
  )

  const system = await authorDamage(run, current)
  const living = await authorLiving(run, current)

  const bridge = await template('Bridge', health)
  const rock = await template('Rock', mass)
  const elite = await extend('Elite', character, await initial('Health', { current: 150, maximum: 150 }))
  const rowan = await extend('Rowan', elite, await initial('Health', { current: 120 }))
  const mira = await extend('Mira', elite)
  const gate = await extend('Gate', bridge)
  const stone = await extend('Stone', rock, await initial('Mass', 10))

  return pipe(['create', 'game', '--stdin'], [rowan, mira, gate, stone, system, living])
}

if (import.meta.main) await printExample(authorEncounter)
