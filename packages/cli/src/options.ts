import { z } from 'zod'
import { identifier, reject, text } from './protocol.js'
import type { Operation } from './registry.js'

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

const globals = new Set([...Object.keys(options).map(flagName), '--help', '--request'])

export function checkArguments(op: Operation) {
  const keys = new Set(Object.keys(op.args.shape))
  const seen = new Set(globals)
  for (const key of keys) {
    const flag = flagName(key)
    if (!/^[a-z][a-zA-Z0-9-]*$/.test(key) || seen.has(flag))
      throw new Error('Invalid or conflicting option ' + flag + ' for ' + op.verb)
    seen.add(flag)
  }
  const positional = [...(op.positional ?? []), ...(op.tail === undefined ? [] : [op.tail])]
  if (positional.some((key) => !keys.has(key)) || new Set(positional).size !== positional.length)
    throw new Error('Invalid positional mapping for ' + op.verb)
  if (op.tail && z.toJSONSchema(op.args.shape[op.tail], { io: 'input' }).type !== 'array')
    throw new Error('A variadic argument must accept an array')
}

export function acceptsStdin(schema: z.ZodType): boolean {
  return (
    schema.meta()?.['x-everlight-stdin'] === true ||
    (schema instanceof z.ZodOptional && acceptsStdin(schema.unwrap() as z.ZodType))
  )
}

/** Used by dispatch, saved commands and pipeline linking. Only the standard
 * source flags and declared document operands can bind the input channel. */
export function stdinArgument(op: Operation, args: Record<string, unknown>) {
  const shape = op.args.shape
  const stdin = Object.hasOwn(shape, 'stdin') && args.stdin === true
  if (stdin && Object.hasOwn(shape, 'file') && args.file !== undefined)
    reject('input.conflict', ['arguments', 'file'], '파일과 표준 입력 중 하나만 지정하세요.')
  let target = stdin ? 'stdin' : undefined
  for (const key of Object.keys(shape)) {
    if (args[key] !== '-' || !acceptsStdin(shape[key])) continue
    if (target) reject('input.conflict', ['arguments', key], '표준 입력은 한 선언에만 사용하세요.')
    target = key
  }
  return target
}

/** A binary operand may consume host stdin, never a JSON value produced
 * by a prior step. The schema also exposes this condition to SDK clients. */
export function binaryStdin(op: Operation, args: Record<string, unknown>, channel?: string) {
  if (!channel) return false
  const schema: z.ZodType = op.args.shape[channel]
  const when = schema.meta()?.['x-everlight-binary-when']
  return (
    !!when &&
    typeof when === 'object' &&
    Object.entries(when).every(([key, value]) => args[key] === value)
  )
}

export function fields(op?: Operation) {
  const all = new Map<string, { key: string; type: unknown; schema: z.ZodType }>()
  for (const [key, schema] of Object.entries<z.ZodType>({ ...options, ...op?.args.shape })) {
    const type = z.toJSONSchema(schema, { io: 'input' }).type ?? 'json'
    all.set(op?.tail === key ? '--' : flagName(key), { key, type, schema })
  }
  return all
}
