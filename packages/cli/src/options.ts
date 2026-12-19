import { z } from 'zod'
import { identifier, text } from './protocol.js'
import { jsonSchema, type Operation } from './registry.js'

export const options = {
  project: text,
  context: text,
  session: identifier,
  expectedRevision: identifier,
  requestId: identifier,
  emitCommand: z.boolean(),
  json: z.boolean(),
  format: z.enum(['text', 'json', 'yaml', 'ndjson']),
  timeout: z.int().min(1).max(600000),
  nonInteractive: z.boolean(),
  readOnly: z.boolean(),
  workspace: z.boolean(),
}
export const flags = { f: 'file', h: 'help' } as const
export const flagName = (key: string) => '--' + key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())

export function fields(op?: Operation) {
  const all = new Map<string, { key: string; type: unknown; schema: z.ZodType }>()
  for (const [key, schema] of Object.entries<z.ZodType>({ ...options, ...op?.args.shape })) {
    const type = jsonSchema(schema).type
    all.set(op?.tail === key ? '--' : flagName(key), { key, type, schema })
  }
  return all
}
