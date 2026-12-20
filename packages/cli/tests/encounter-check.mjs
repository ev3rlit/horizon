import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { authorEncounter } from '../examples/encounter.mjs'

const source = resolve(
  import.meta.dirname,
  '../../../docs/features/entity-modeling-language/examples/character',
)
const read = (name) => readFile(join(source, name), 'utf8')

function reason({ code, context, path }) {
  if (code === 'target.depleted') return 'depleted'
  if (code === 'input.component') return 'missing ' + context.missing.join(',')
  if (code === 'input.field') return 'invalid ' + path.at(-1)
  assert.fail(code)
}

// Exercise real file and stdin arguments. In the consumer, each step runs
// the installed executable. No prepared game is an input to this recipe.
export async function buildEncounter(dir, cli) {
  let next = 0
  return authorEncounter(async (argv, operands = {}) => {
    const args = [...argv]
    let body = ''
    for (const [name, value] of Object.entries(operands)) {
      if (name === '-') body = JSON.stringify(value)
      else {
        const index = args.indexOf(name)
        assert.notEqual(index, -1, name)
        const file = 'encounter-part-' + next++ + '.json'
        await writeFile(join(dir, file), JSON.stringify(value), { flag: 'wx' })
        args[index] = file
      }
    }
    return (await cli(args, 0, body)).value
  })
}

export async function verifyEncounter(dir, cli, typed) {
  const authored = await buildEncounter(dir, cli)
  const expected = JSON.parse(await read('expected.json'))
  const files = [
    ['yaml', 'encounter.model.yaml', await read('encounter.model.yaml')],
    ['json', 'encounter.game.json', await read('encounter.game.json')],
  ]
  if (typed) files.push(['ts', 'encounter.ts.json', JSON.stringify(typed)])
  files.push(['cli', 'encounter.cli.json', JSON.stringify(authored)])
  let ir
  const results = []
  for (const [format, name, bytes] of files) {
    const path = join(dir, name)
    await writeFile(path, bytes, { flag: 'wx' })
    const args = ['-f', name, '--read-only']
    assert.equal((await cli(['validate', 'game', ...args])).value.valid, true)
    const compiled = (await cli(['compile', 'game', ...args])).value
    assert.deepEqual(
      compiled.entities.map((e) => e.id),
      Object.keys(expected.initial),
    )
    assert.equal(compiled.entities.length + Object.keys(compiled.templates).length, 8)
    if (!ir) ir = compiled
    assert.deepEqual(compiled, ir)
    if (typed) assert.deepEqual(compiled, typed)
    const session = 'encounter-' + format
    const checkpoint = join(dir, '.everlight.session.' + session + '.json')
    const scope = ['--session', session]
    let status = (await cli(['create', 'session', session, '-f', name])).value
    const world = structuredClone(expected.initial)
    const history = []
    const events = []
    async function check() {
      const { value: page } = await cli(['get', 'entities', ...scope])
      const all = {}
      const rows = Object.entries(world).map(([id, entry]) => {
        const values = Object.hasOwn(entry, 'Mass')
          ? entry
          : {
              'Health.current': entry.current,
              'Health.maximum': entry.maximum,
              'Health.ratio': entry.ratio,
              'Health.regeneration': 0,
            }
        for (const [key, value] of Object.entries(values)) all[id + '.' + key] = value
        return { id, values }
      })
      assert.deepEqual(page.items, rows)
      assert.deepEqual(status.state.values, all)
      const watched = (await cli(['watch', 'events', ...scope, '--filter', 'output.Damaged'])).value
      assert.deepEqual(
        watched.events.map(({ data }) => [data.entity, data.name, data.value]),
        events,
      )
      assert.equal(await readFile(path, 'utf8'), bytes)
    }
    await check()
    for (const step of expected.steps) {
      const { target, amount } = step
      const before = await readFile(checkpoint)
      const ok = step.result === 'accepted'
      const reply = await cli(
        [
          'send',
          'event',
          'hit',
          ...scope,
          '--entity',
          target,
          '--value',
          JSON.stringify({ amount }),
          '--expected-revision',
          status.revision,
        ],
        ok ? 0 : 1,
      )
      if (ok) {
        assert.equal(reply.value.applied, true)
        assert.equal(reply.value.baseRevision, status.revision)
        assert.equal(reply.value.generation, status.generation + 1)
        status = reply.value
        world[target].current = step.remaining
        world[target].ratio = step.remaining / world[target].maximum
        events.push([target, 'Damaged', step.remaining])
      } else {
        assert.equal(reply.error.kind, 'rejection')
        assert.equal(reply.error.context.committed, false)
        assert.equal(reason(reply.error), step.reason)
        assert.equal(reply.observed.applied, false)
        assert.deepEqual(reply.observed.state, status.state)
        assert.deepEqual(await readFile(checkpoint), before)
      }
      history.push([target, amount, ok ? step.remaining : reply.error.code])
      await check()
    }
    assert.deepEqual(events, expected.events)
    const living = (
      await cli(['get', 'entities', ...scope, '--named', 'Living', '--select', 'Health.current'])
    ).value.items
    assert.deepEqual(
      living.map((row) => row.id),
      expected.living,
    )
    assert.deepEqual(
      living.map((row) => row.id),
      Object.keys(world)
        .filter((id) => world[id].current > 0)
        .sort(),
    )
    if (format === 'yaml' || format === 'json') assert.equal(await read(name), bytes)
    const result = { history, events, living }
    if (results.length) assert.deepEqual(result, results[0])
    results.push(result)
  }
  return { formats: files.map(([format]) => format), ...results[0] }
}
