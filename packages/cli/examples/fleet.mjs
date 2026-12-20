import { declarations, printExample } from './authoring.mjs'
import { authorCharacter, authorDamage } from './encounter.mjs'

export async function authorFleet(run) {
  const { pipe, template, extend } = declarations(run)
  const { character, health, current } = await authorCharacter(run)
  const damage = await authorDamage(run, current)
  const propulsion = await pipe(['create', 'component', 'Propulsion', '--type', '-'], {
    type: 'number',
    default: 10,
  })
  const crewMember = await pipe(['create', 'component', 'CrewMember', '--type', '-'], { type: 'tag' })
  const ship = await template('Ship', health, propulsion)
  const crew = await extend('Crew', character, crewMember)
  const piloting = await run([
    'create',
    'relation-type',
    'Piloting',
    '--from',
    '["CrewMember"]',
    '--to',
    '["Propulsion"]',
    '--inverse',
    'crew',
    '--outgoing',
    '{"max":1}',
    '--fields',
    '{"seat":{"type":"integer","min":0,"max":3}}',
    '--unique',
    '[["target","seat"]]',
    '--on-source-delete',
    'detach',
    '--on-target-delete',
    'detach',
  ])
  const first = await run(['create', 'relation', 'Piloting', '--to', 'One', '--fields', '{"seat":0}'])
  return pipe(
    ['create', 'game', '--stdin'],
    [
      damage,
      piloting,
      await extend('One', ship),
      await extend('Two', ship),
      await extend('Ana', crew, first),
      await extend('Bea', crew),
    ],
  )
}

if (import.meta.main) await printExample(authorFleet)
