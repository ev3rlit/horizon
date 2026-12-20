import { declarations, printExample } from './authoring.mjs'
import { authorLiving } from './encounter.mjs'
import { itemGames } from './inventory.mjs'

export async function authorGuild(run, shared) {
  const { pipe, template, initial } = declarations(run)
  const { pack, item, owns, wears, place, current } = shared ?? (await itemGames(run))
  const json = JSON.stringify
  const tag = (id) => pipe(['create', 'component', id, '--type', '-'], { type: 'tag' })
  const guild = await tag('Guild')
  const skill = await tag('Skill')
  const quest = await tag('Quest')
  const role = (id, target, inverse, fields, ...options) =>
    run([
      'create',
      'relation-type',
      id,
      '--from',
      '["Health"]',
      '--to',
      json([target]),
      '--inverse',
      inverse,
      '--on-source-delete',
      'detach',
      '--fields',
      json(fields),
      ...options,
    ])
  const membership = await role(
    'Membership',
    'Guild',
    'members',
    {
      rank: { type: 'enum', choices: ['member', 'officer', 'leader'], default: 'member' },
    },
    '--on-target-delete',
    'detach',
    '--outgoing',
    '{"max":1}',
  )
  const learned = await role(
    'Learned',
    'Skill',
    'students',
    {
      proficiency: { type: 'number', min: 0, max: 1, default: 0 },
    },
    '--on-target-delete',
    'restrict',
  )
  const progress = await role(
    'Progress',
    'Quest',
    'participants',
    {
      stage: { type: 'integer', min: 0, default: 0 },
    },
    '--on-target-delete',
    'restrict',
  )

  const metres = await pipe(['create', 'numeric', '--stdin'], {
    type: 'number',
    unit: 'm',
    space: 'world',
    default: 0,
  })
  const fields = [],
    coordinates = []
  for (const key of ['x', 'y', 'z']) {
    fields.push(await pipe(['create', 'property', key, '--stdin'], metres))
    coordinates.push(await run(['create', 'formula', 'ref', 'Position', '--path', json([key])]))
  }
  const position = await pipe(
    ['create', 'component', 'Position', '--type', '-'],
    await pipe(['create', 'struct', '--stdin'], fields),
  )
  const has = async (relation, ...options) =>
    pipe(
      ['create', 'predicate', 'above', '--stdin', '--value', '0'],
      await run(['create', 'formula', 'count', relation, ...options]),
    )
  const where = await pipe(
    ['compose', 'predicate', 'and', '--stdin'],
    [await has('Membership'), await has('Equipped', '--where', '{"slot":"mainHand"}')],
  )
  const nearby = await run(['compose', 'query', 'Nearby', '--stdin', '--with', 'nearby.json'], {
    '-': await authorLiving(run, current),
    'nearby.json': {
      requires: ['Position'],
      where,
      within: { coordinates, center: [0, 0, 0], radius: 5, unit: 'm', space: 'world' },
      orderBy: [{ value: current, direction: 'desc' }],
      include: ['Contains', 'Equipped'],
      limit: 10,
    },
  })

  const link = (role, to) => run(['create', 'relation', role, '--to', to])
  const links = [
    await link('Membership', 'Sun'),
    await link('Learned', 'Archery'),
    await link('Progress', 'Trail'),
  ]
  const member = async (name, weapon, x) =>
    pack(
      name,
      2,
      position,
      await initial('Position', { x, y: 4 }),
      ...links,
      await owns(weapon),
      await wears(weapon, 'mainHand'),
    )
  return place(
    membership,
    learned,
    progress,
    nearby,
    await member('Rowan', 'Blade', 3),
    await member('Mira', 'Sabre', 4),
    await item('Blade', 'sword'),
    await item('Sabre', 'sword'),
    await template('Sun', guild),
    await template('Moon', guild),
    await template('Archery', skill),
    await template('Trail', quest),
  )
}

if (import.meta.main) await printExample(authorGuild)
