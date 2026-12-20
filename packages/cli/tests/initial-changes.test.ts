import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  compileGame,
  component,
  entity,
  game,
  ref,
  EngineFault,
} from '../../../src/engine/composition/index.js'
import { opening } from './model-session.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { fragment } from './fragments.js'
import { root } from './process.js'

const original = await readFile(
  root + 'docs/features/entity-modeling-language/examples/character/encounter.game.json',
  'utf8',
)
const input = JSON.parse(original)
const plan = compileGame(input)
const rowan = ref('Rowan', 'Health', 'current')
const mira = ref('Mira', 'Health', 'current')
const elite = { target: rowan, template: 'Elite', value: 130 }
const personal = { target: mira, value: 95 }
const preview = ['plan', 'initial-changes', '-f', 'battle.json', '--with', '-', '--read-only']

test('a placement edit and a base edit compose into one reusable input in order', async () => {
  const shared = await fragment([
    'create',
    'initial-change',
    'Rowan.Health.current',
    '--template',
    'Elite',
    '--value',
    '130',
  ])
  const change = await fragment(['create', 'initial-change', 'Mira.Health.current', '--value', '95'])
  assert.deepEqual(shared, elite)
  assert.deepEqual(change, personal)
  const pair = await fragment(['compose', 'initial-changes', '-f', 'base.json', '--with', '-'], {
    'base.json': shared,
    '-': change,
  })
  assert.deepEqual(pair, [elite, personal])
  const ir = await fragment(['edit', 'game', '-f', 'battle.json', '--with', '-'], {
    'battle.json': input,
    '-': pair,
  })
  assert.deepEqual(ir, plan.withInitial(elite, personal).ir)
  for (const value of [null, false, 'great', [1, 2], { rarity: 'rare' }]) {
    const edit = await fragment([
      'create',
      'initial-change',
      'S.Stock.labels',
      '--value',
      JSON.stringify(value),
    ])
    assert.deepEqual(edit, { target: ref('S', 'Stock', 'labels'), value })
  }
})

test('preview reports selected and shadowed inputs without creating a simulation or editing the game', async (t) => {
  const { dir, run } = await opening(t)
  const path = join(dir, 'battle.json')
  await writeFile(path, original)
  const result = (await run(preview, 0, elite)).value
  assert.equal(result.matched, 2)
  const revised = plan.withInitial(elite)
  for (const [i, target] of [rowan, mira].entries()) {
    const row = result.items[i]
    const { inputs, ...source } = revised.sourceOf(target)!
    assert.deepEqual(row.source, source)
    assert.deepEqual(row.before, { initial: i === 0 ? 120 : 150, inputs: plan.sourceOf(target)!.inputs })
    assert.deepEqual(row.after, { initial: i === 0 ? 120 : 130, inputs })
    assert.deepEqual(row.edits, [0])
    assert.equal(row.effective, i === 0 ? undefined : 0)
  }
  const combined = (await run([...preview, '--offset', '1', '--limit', '1'], 0, [elite, personal])).value
  assert.equal(combined.matched, 2)
  assert.equal(combined.items.length, 1)
  const last = combined.items[0]
  assert.equal(last.after.initial, 95)
  assert.deepEqual(last.edits, [0, 1])
  assert.equal(last.effective, 1)
  const reverse = (await run(preview, 0, [personal, elite])).value
  assert.equal(reverse.items[1].after.initial, 95)
  assert.deepEqual(reverse.items[1].edits, [1, 0])
  assert.equal(reverse.items[1].effective, 0)
  assert.equal(await readFile(path, 'utf8'), original)
})

test('preview uses plan inputs for scalars, defaults and an absent optional value', async (t) => {
  const { run, dir } = await opening(t)
  const ir = game(
    entity(
      'Bag',
      component('Weight', 4),
      component('Meta', {
        type: 'struct',
        fields: {
          label: { type: 'string', default: 'ore' },
          note: { type: 'string', optional: true },
        },
      }),
    ),
  )
  const edits = [
    { target: ref('Bag', 'Weight'), value: 5 },
    { target: ref('Bag', 'Meta', 'label'), value: 'tin' },
    { target: ref('Bag', 'Meta', 'note'), value: 'rare' },
  ]
  await writeFile(join(dir, 'battle.json'), JSON.stringify(ir))
  const { items } = (await run(preview, 0, edits)).value
  const after = Object.fromEntries(
    items.map(
      (item: {
        source: { ref: typeof rowan }
        before: { initial?: unknown }
        after: { initial?: unknown }
        effective: number
      }) => [
        [item.source.ref.component, ...(item.source.ref.path ?? [])].join('.'),
        [item.before.initial, item.after.initial, item.effective],
      ],
    ),
  )
  assert.deepEqual(after, {
    Weight: [4, 5, 0],
    'Meta.label': ['ore', 'tin', 1],
    'Meta.note': [undefined, 'rare', 2],
  })
})

test('preview authority is checked before reading either document and does not require execution', async () => {
  const registry = createRegistry()
  const command = parseArgv(preview.slice(0, -1), registry, 'edit').command
  const reads: string[] = []
  const env = {
    project: '.',
    async read(path: string) {
      reads.push(path)
      return original
    },
    async stdin() {
      reads.push('-')
      return JSON.stringify(elite)
    },
  }
  const denied = await execute(command, { ...env, permissions: ['read', 'filesystem'] }, registry)
  assert.equal(denied.ok, false)
  assert.equal(denied.error.context.permission, 'preview')
  assert.deepEqual(reads, [])
  const ok = await execute(command, { ...env, permissions: ['read', 'filesystem', 'preview'] }, registry)
  assert.equal(ok.ok, true)
  assert.deepEqual(reads, ['battle.json', '-'])
})

test('invalid initial changes keep core errors and select their values, targets or definitions', async (t) => {
  const { run, dir } = await opening(t)
  await writeFile(join(dir, 'battle.json'), original)
  for (const [edits, file, source] of [
    [[personal, { ...elite, value: -1 }], '-', [1, 'value']],
    [[personal, { ...personal, value: 1 }], '-', [1]],
    [[{ target: ref('Mira', 'Health', 'missing'), value: 1 }], '-', [0, 'target']],
    [[{ ...elite, template: 'Rock' }], '-', [0, 'template']],
    [
      [{ target: ref('Mira', 'Health', 'ratio'), value: 1 }],
      'battle.json',
      ['types', 'Health', 'fields', 'ratio'],
    ],
    [[{ target: rowan, value: 999 }], 'battle.json', ['types', 'Health', 'constraints', 0]],
  ] as const) {
    const result = await run(preview, 1, edits)
    assert.equal(result.ok, false)
    assert.throws(
      () => plan.withInitial([...edits]),
      (err) => {
        assert.ok(err instanceof EngineFault)
        assert.deepEqual(result.error, err.data)
        return true
      },
    )
    assert.equal(result.locations?.[0].file, file)
    assert.deepEqual(result.locations?.[0].source, source)
    if (result.error.code === 'field.duplicate') assert.deepEqual(result.locations?.[1].source, [0])
    if (result.error.code === 'component.constraint')
      assert.deepEqual(result.locations?.[1].source, [0, 'value'])
  }
})
