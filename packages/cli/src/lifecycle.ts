import { z } from 'zod'
import { changeSchema, gameSchema } from './core.js'
import { attach, changes, despawn, detach, spawn } from './core-changes.js'
import { passThrough, readFile } from './contracts.js'
import { readSource, source } from './input.js'
import { orderedParts } from './ordered-parts.js'
import { reject } from './protocol.js'
import { operation, type IdentifierQuery } from './registry.js'

const entities = gameSchema.shape.entities
const { id, components } = entities.element.shape
const placements = orderedParts(entities.element, entities.nonempty())
export const spawnInput = placements.schema
const recipe = { id: 'required', effect: 'read', permissions: ['read'], result: changeSchema } as const

// These declarations can be combined with guards, relation edits and batches.
// Only the simulation can resolve a type, allocate a generation or check a placement.
export const entityLifecycle = [
  operation({
    ...readFile,
    verb: 'spawn',
    summary: 'Prepare an ordered change list from one entity declaration or an array of placements',
    args: z.strictObject({ ...source, passThrough }),
    result: changeSchema,
    async run({ env }, args) {
      const rows = placements.read(await readSource(env, args))
      return changes(rows.map(spawn))
    },
  }),
  operation({
    ...recipe,
    verb: 'despawn',
    summary: 'Prepare removal of an entity and any dependants selected by relation policies',
    args: z.strictObject({ passThrough }),
    run({ command }) {
      return changes(despawn(command.resource.id!))
    },
  }),
]

// For attach, -f holds the component itself rather than a game.
export async function attachmentNames({ env, file }: IdentifierQuery) {
  if (!file) return []
  const doc = await readSource(env, { file })
  return [doc.interpret(components.element.parse).id]
}

export const componentLifecycle = [
  operation({
    ...recipe,
    verb: 'attach',
    identifier: id.describe('Local component name'),
    summary: 'Prepare an attachment from a component declaration or a data type in the game',
    args: z.strictObject({
      ...source,
      to: z.templateLiteral([z.literal('entity/').optional(), id]).describe('Target ID or entity/ID'),
      passThrough,
    }),
    argumentPermissions: { file: ['filesystem'], stdin: ['filesystem'] },
    async run({ command, env }, args) {
      const name = command.resource.id!
      const target = args.to.replace(/^entity\//, '')
      if (!args.file && !args.stdin && !args.inputFormat)
        return changes(attach(target, { kind: 'data', id: name }))
      const doc = await readSource(env, args)
      const column = doc.interpret((raw) => {
        const value = components.element.parse(raw)
        if (value.id !== name)
          reject('component.identity', ['id'], '부착할 컴포넌트 이름이 선언과 다릅니다.', {
            expected: name,
            actual: value.id,
          })
        return value
      })
      return changes(attach(target, column))
    },
  }),
  operation({
    ...recipe,
    verb: 'detach',
    summary: 'Prepare removal of a local or inherited component',
    args: z.strictObject({ passThrough }),
    run({ command }) {
      const [target, name] = command.resource.id!.split('.')
      return changes(detach(target, name))
    },
  }),
]
