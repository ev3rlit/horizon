// Run this trusted host in an installed project. Documents never name modules.
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { createRegistry, operation, reject, text, unwrap } from '@everlight/cli'
import { runCli } from '@everlight/cli/cli'
import { localEnvironment, readStdin } from '@everlight/cli/node'
import { declarationReader, declarationWriter } from 'everlight-engine/authoring'
import { compileGame, gameSchema } from 'everlight-engine/composition'

const file = text.endsWith('.json')
const id = gameSchema.shape.entities.element.shape.id
const count = z.int().nonnegative()
const stock = z.strictObject({ entity: id, stock: count })
const change = z.strictObject({
  entity: id,
  before: count,
  after: count,
  baseRevision: text,
  nextRevision: text,
  applied: z.boolean(),
})
const reader = declarationReader(compileGame)
const write = declarationWriter('json')

async function open(env, path) {
  if (!env.documents) reject('storage.unavailable', ['context', 'project'], 'Document storage required')
  const original = await env.read(path)
  const { ir } = reader.json(original)
  const counters = ir.entities.flatMap((entity) => {
    const item = entity.components.find((field) => field.id === 'stock')
    return item?.kind === 'component' ? [stock.parse({ entity: entity.id, stock: item.initial })] : []
  })
  return { ir, counters, storage: env.documents, revision: env.documents.revision(original) }
}

export const marketResources = [
  {
    kind: 'counter',
    aliases: ['counters'],
    summary: 'Ticket counters with declared starting stock',
    schemas: { 'ticket-stock': stock },
    operations: [
      operation({
        verb: 'get',
        summary: 'List the initial stock at each ticket counter',
        effect: 'read',
        permissions: ['read', 'filesystem'],
        args: z.strictObject({ file }),
        result: z.strictObject({ revision: text, items: z.array(stock) }),
        async run({ env }, args) {
          const { revision, counters } = await open(env, args.file)
          return { revision, items: counters }
        },
      }),
    ],
  },
  {
    kind: 'stock',
    summary: 'Initial ticket supply in a JSON game',
    identifier: id,
    async identifiers({ env, file }) {
      return file ? (await open(env, file)).counters.map((row) => row.entity) : []
    },
    operations: [
      operation({
        verb: 'set',
        id: 'required',
        summary: 'Set one declared stock value in a checked copy',
        effect: 'edit',
        permissions: ['read', 'filesystem', 'edit'],
        previewPermissions: ['read', 'filesystem', 'preview'],
        revision: true,
        args: z.strictObject({ file, count, dryRun: z.boolean().optional() }),
        result: change,
        async run({ env, command }, { file, count, dryRun }) {
          const { ir, counters, storage, revision } = await open(env, file)
          const { expectedRevision } = command.context
          if (!dryRun && !expectedRevision)
            reject(
              'revision.required',
              ['context', 'expectedRevision'],
              'Read the current revision first',
            )
          if (expectedRevision && expectedRevision !== revision)
            reject('revision.conflict', ['context', 'expectedRevision'], 'The source has changed')
          const entity = command.resource.id
          const current = counters.find((item) => item.entity === entity)
          if (!current)
            reject('counter.missing', ['resource', 'id'], 'Select a counter with an initial stock')
          const copy = structuredClone(ir)
          copy.entities
            .find((entry) => entry.id === entity)
            .components.find((item) => item.id === 'stock').initial = count
          const next = unwrap(write(compileGame(copy).ir))
          const receipt = change.parse({
            entity,
            before: current.stock,
            after: count,
            baseRevision: revision,
            nextRevision: storage.revision(next),
            applied: !dryRun,
          })
          if (dryRun) await storage.check(file, revision, next)
          else await storage.commit(file, revision, next)
          return receipt
        },
      }),
    ],
  },
]

if (import.meta.main) {
  const registry = createRegistry()
  const remove = registry.registerAll(...marketResources)
  try {
    const result = await runCli(process.argv.slice(2), registry, randomUUID(), ({ command, timeout }) =>
      localEnvironment(command.context.project, { stdin: () => readStdin(timeout) }),
    )
    if (result.stdout) process.stdout.write(result.stdout)
    if (result.stderr) process.stderr.write(result.stderr)
    process.exitCode = result.code
  } finally {
    remove()
  }
}
