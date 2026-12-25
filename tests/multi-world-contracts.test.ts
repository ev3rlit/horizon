import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { standardSchemas } from '../packages/engine/src/schemas'
import {
  compileWorlds,
  projectSchema,
  worldCommandSchema,
  worldReplaySchema,
  worldSnapshotSchema,
  type WorldDefinition,
  type WorldProject,
} from '../packages/engine/src/worlds'

const project: WorldProject = parse(readFileSync('examples/multi-world-runtime/project.yaml', 'utf8'))

test('portable multi-world contracts are selectable without reinterpreting v1 world documents', () => {
  assert.equal(standardSchemas.match(undefined, 'fort.world.json')?.id, 'world')
  const plan = compileWorlds(project)
  const live = plan.create()
  try {
    const h = live.instantiate('battle', 'game', 71)
    live.start(h)
    const saved = live.snapshot(h)
    const replay = { steps: 60, inputs: [{ step: 0, event: 'attack' }] }
    for (const [name, schema, value] of [
      ['worldProject', projectSchema, project],
      ['worldSnapshot', worldSnapshotSchema, saved],
      ['worldCommand', worldCommandSchema, { op: 'fork', source: saved, id: 'charge' }],
      ['worldReplay', worldReplaySchema, replay],
    ] as const) {
      assert.equal(standardSchemas.match(undefined, 'citadel.' + name + '.yaml')?.id, name)
      assert.equal(standardSchemas.validator(name), schema)
      assert.ok(schema.safeParse(value).success, name)
      const json = standardSchemas.json(name)
      assert.ok(json.ok, name)
      assert.deepEqual(
        json.value,
        JSON.parse(readFileSync('docs/schemas/' + name + '.schema.json', 'utf8')),
      )
    }
    assert.equal(standardSchemas.match(saved.kind)?.id, 'worldSnapshot')
  } finally {
    live.close()
  }
})

test('a definition and a scene require a game document at compile time as well as runtime', () => {
  // @ts-expect-error a host callback is not a declarative game
  const invalid: WorldDefinition = { id: 'battle', game: () => true }
  // @ts-expect-error a scene must include a valid game
  const scene: NonNullable<WorldProject['scenes']>[number] = { id: 'gate', game: { version: 99 } }
  assert.equal(projectSchema.safeParse({ version: 1, definitions: [invalid] }).success, false)
  assert.equal(projectSchema.safeParse({ ...project, scenes: [scene] }).success, false)
})
