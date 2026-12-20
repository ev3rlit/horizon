import { declarations, printExample } from './authoring.mjs'

export async function authorFactory(run) {
  const { pipe, template } = declarations(run)
  const station = await pipe(['create', 'component', 'Station', '--type', '-'], { type: 'tag' })
  const feed = await run([
    'create',
    'relation-type',
    'Feed',
    '--from',
    '["Station"]',
    '--to',
    '["Station"]',
    '--inverse',
    'suppliedBy',
    '--fields',
    '{"capacity":{"type":"integer","exclusiveMin":0}}',
    '--on-source-delete',
    'detach',
    '--on-target-delete',
    'detach',
  ])
  const sink = async (from, to) =>
    template(
      from,
      station,
      await run(['create', 'relation', 'Feed', '--to', to, '--fields', '{"capacity":10}']),
    )
  const network = await run([
    'create',
    'query',
    'Network',
    '--requires',
    '["Station"]',
    '--traverse',
    '{"start":"A","relation":"Feed"}',
  ])
  return pipe(
    ['create', 'game', '--stdin'],
    [feed, await sink('C', 'A'), await sink('A', 'B'), await sink('B', 'C'), network],
  )
}

// Traversing Feed can visit each station once. Computing both outputs at the
// same instant would require each to already know the other one's value.
export async function instantCycle(run) {
  const { pipe, template } = declarations(run)
  async function output(id, other) {
    const ref = await run(['create', 'formula', 'ref', other + '.output'])
    const column = await pipe(['create', 'component', 'output', '--expression', '-'], ref)
    return template(id, column)
  }
  return pipe(
    ['create', 'game', '--fragment', '--stdin'],
    [await output('A', 'B'), await output('B', 'A')],
  )
}

if (import.meta.main) await printExample(authorFactory)
