import { z } from 'zod'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import {
  collection as c,
  compile,
  execute,
  inputs,
  list,
  type Declaration,
  type Operation,
} from '../operation/index.js'
import { normalize } from '../operation/normal.js'
import { EngineFault, issue, schemaIssue, type Result, type SourcePath } from '../result.js'
import type { Part, Domain } from './types.js'

const spec = { sections: z.array(z.array(z.string())) }
export const sections = inputs(spec).sections
export const ids = freeze(c.flatMap(sections, (x) => x))
export function fail(
  code: string,
  path: SourcePath = [],
  context: Record<string, string | number> = {},
): never {
  throw new EngineFault(
    issue('progressive.' + code, { kind: 'rejection', phase: 'validation', path, context }),
  )
}
export function take<T>(r: Result<T>): T {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}

/** Map a host's allowed preset to the same expressions used by direct callers. */
export function partitionFor(name: string, size?: number): Operation<string[][]> {
  switch (name) {
    case 'sections':
      return sections
    case 'each':
      return c.chunk(ids, 1)
    case 'chunk':
      return c.chunk(ids, size ?? 0)
    case 'within':
      return c.flatMap(sections, (row) => c.chunk(row, size ?? 0))
    case 'all':
      return list(ids)
    default:
      return fail('partition', ['partition'])
  }
}
const normal = (expr: Declaration<string[][]>) => normalize(expr, new Set(['sections'])).document
const standard = normal(sections)

export function policy(expr: Declaration<string[][]>) {
  const plan = take(compile(expr, { inputs: spec }))
  const { ports, reads } = plan.explain()
  if (ports.length || reads.some((key) => /^(tick|seed)(\.|$)/.test(key)))
    fail('partition', ['partition'])
  const doc = plan.document
  // Use a size hint only to regenerate the entire known expression. Unknown expressions
  // are still useful, but only after their input is sealed.
  const value = doc.value
  let name = 'sealed',
    size = 0
  if (sameData(doc, standard)) name = 'sections'
  else if (value && typeof value === 'object') {
    const within = 'select' in value && value.select === 'flatMap'
    const root = within && 'by' in value ? value.by : value
    const body = root && typeof root === 'object' && 'in' in root ? root.in : null
    const inner = body && typeof body === 'object' && 'by' in body ? body.by : null
    const range = inner && typeof inner === 'object' && 'from' in inner ? inner.from : null
    const mul = range && typeof range === 'object' && 'args' in range ? range.args[0] : null
    const n = mul && typeof mul === 'object' && 'args' in mul ? mul.args[1] : null
    const mode = within ? 'within' : 'chunk'
    if (
      typeof n === 'number' &&
      Number.isSafeInteger(n) &&
      n > 0 &&
      sameData(doc, normal(partitionFor(mode, n)))
    ) {
      name = mode
      size = n
    }
  }
  return {
    name,
    size,
    document: doc,
    calculate: (rows: string[][]) => take(execute(plan, { inputs: { sections: rows } })),
  }
}
export type Policy = ReturnType<typeof policy>
export type Entry<T> = { key: string; item: T; digest: string; bytes: number; path: SourcePath }
export type Unit<T> = { row: number; leaves: Entry<T>[]; cut?: boolean }
const encoder = new TextEncoder()
export const nameSchema = z.string().min(1).max(256)
export function entry<T extends Part>(
  domain: Domain<T>,
  raw: unknown,
  prefix: (string | number)[],
  path: SourcePath,
): Entry<T> {
  const parsed = domain.schema.safeParse(raw)
  if (!parsed.success) throw new EngineFault(schemaIssue(parsed.error, path))
  const item = parsed.data
  checkTree(item)
  if (!nameSchema.safeParse(item?.id).success) fail('input', [...path, 'id'])
  const key = JSON.stringify([...prefix, item.id])
  const bytes = encoder.encode(JSON.stringify(item))
  return { key, item: freeze(item), digest: bytesToHex(sha256(bytes)), bytes: bytes.length, path }
}
export function limits(count: number, bytes: number) {
  if (count > 1024 || bytes > 4194304)
    fail('limit', ['items'], { count, bytes, maxCount: 1024, maxBytes: 4194304 })
}
export const leaves = <T>(units: Unit<T>[]) => units.flatMap((u) => u.leaves)
export function checkGroup<T extends Part>(domain: Domain<T>, units: Unit<T>[]) {
  const items = leaves(units)
  if (domain.maxBatch !== undefined && items.length > domain.maxBatch)
    fail('boundary', items[domain.maxBatch].path, { max: domain.maxBatch })
  if (domain.validate) take(domain.validate(items.map((e) => e.item)))
}

// A child group is one unsplittable unit. A mandatory cut terminates a region
// before the parent expression sees it.
export function split<T>(p: Policy, units: Unit<T>[], end: boolean, more: boolean) {
  const ready: Unit<T>[][] = []
  let tail: Unit<T>[] = []
  function region(chunk: Unit<T>[], closed: boolean) {
    if (!closed && p.name === 'sealed') {
      tail = chunk
      return
    }
    const rows: string[][] = []
    chunk.forEach((u, i) => {
      if (u.row !== chunk[i - 1]?.row) rows.push([])
      rows.at(-1)!.push(u.leaves[0].key)
    })
    const result = p.calculate(rows)
    if (!Array.isArray(result) || result.length > chunk.length) fail('partition', ['partition'])
    let at = 0
    for (const group of result) {
      if (!Array.isArray(group) || !group.length) fail('partition', ['partition', at])
      const start = at
      for (const actual of group) {
        const expected = chunk[at]?.leaves[0]
        if (!expected || actual !== expected.key)
          fail('partition', expected?.path ?? ['partition', at], {
            expected: expected?.key ?? '',
            actual: String(actual).slice(0, 256),
          })
        at++
      }
      const last = at === chunk.length
      const incomplete =
        p.name === 'sections' ? more : group.length < p.size && (more || p.name === 'chunk')
      if (!closed && last && incomplete) tail = chunk.slice(start)
      else ready.push(chunk.slice(start, at))
    }
    if (at !== chunk.length)
      fail('partition', chunk[at].leaves[0].path, { expected: chunk[at].leaves[0].key })
  }
  let start = 0
  for (let i = 0; i < units.length; i++)
    if (units[i].cut) {
      region(units.slice(start, i + 1), true)
      start = i + 1
    }
  if (start < units.length) region(units.slice(start), end)
  return { ready, tail }
}
