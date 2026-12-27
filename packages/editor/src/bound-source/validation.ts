import { z } from 'zod'
import { declarationWriter } from 'everlight-engine/authoring'
import { EngineFault, issue, type SourcePath, type EngineIssue } from 'everlight-engine/result'

export const key = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
export const identifier = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
export function reject(code: string, path: SourcePath, cause?: EngineIssue): never {
  throw new EngineFault(
    issue(code, { kind: 'rejection', phase: 'validation', path, ...(cause ? { cause } : {}) }),
  )
}

export function parse<T>(schema: z.ZodType<T>, data: unknown, code: string, at: SourcePath) {
  const result = schema.safeParse(data)
  if (result.success) return result.data
  const first = result.error.issues[0]
  const path = first.path.map((k) => (typeof k === 'number' ? k : String(k)))
  if (first.code === 'unrecognized_keys') path.push(first.keys[0])
  return reject(code, [...at, ...path])
}

// Check descriptors, cycles, depth and byte budget before reading through a schema.
// A shared source must never trigger getters or call an author's toJSON.
const json = declarationWriter('json')
export function portable(data: unknown, path: SourcePath) {
  const result = json(data)
  return result.ok ? result.value : reject('panel.schema', [...path, ...result.error.path], result.error)
}

export function freeze<T>(data: T): T {
  if (data && typeof data === 'object' && !Object.isFrozen(data)) {
    for (const item of Object.values(data)) freeze(item)
    Object.freeze(data)
  }
  return data
}
