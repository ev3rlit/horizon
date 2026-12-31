import { z } from 'zod'
import { checkTree, treeViolation, walkData } from '../declarations.js'

// Keep the execution bundle and its checksums unchanged. Only long, ordered
// histories may span multiple trees. Runtime state still has the ordinary budget.
const histories = ['queue', 'outstanding', 'recent', 'events', 'undo', 'redo']
const recorded = ['commands', 'events']
const pageSize = 256
const pagesSchema = z.strictObject({
  kind: z.literal('inputRows-1'),
  count: z.int().positive(),
  pages: z.array(z.string()).min(1),
})

function validateState(value: unknown) {
  walkData(value, {
    table: (path) =>
      (path.length === 1 && histories.includes(String(path[0]))) ||
      (path.length === 2 && path[0] === 'record' && recorded.includes(String(path[1]))),
  })
}

function mapHistories(value: unknown, map: (list: unknown) => unknown) {
  const data = { ...(value as Record<string, unknown>) }
  const record = { ...(data.record as Record<string, unknown>) }
  for (const key of histories) data[key] = map(data[key])
  for (const key of recorded) record[key] = map(record[key])
  return { ...data, record }
}

// Match the bundle's stable object key order, while retaining array order.
function ordered(_key: string, value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

function encode(list: unknown) {
  if (!Array.isArray(list)) throw Error('input.history')
  if (!list.length) return list
  const pages: string[] = []
  function append(start: number, rows: unknown[]) {
    try {
      checkTree(rows)
    } catch (error) {
      if (rows.length === 1 || treeViolation(error)?.code !== 'declaration.limit') throw error
      // An edit can carry a whole declaration. Split at a row boundary.
      const half = Math.floor(rows.length / 2)
      append(start, rows.slice(0, half))
      append(start + half, rows.slice(half))
      return
    }
    pages.push(JSON.stringify([start, rows], ordered))
  }
  for (let i = 0; i < list.length; i += pageSize) append(i, list.slice(i, i + pageSize))
  return { kind: 'inputRows-1', count: list.length, pages }
}

function decode(list: unknown) {
  if (Array.isArray(list)) return list
  const { count, pages } = pagesSchema.parse(list)
  const result: unknown[] = []
  for (const page of pages) {
    const pair: unknown = JSON.parse(page)
    if (!Array.isArray(pair) || pair.length !== 2 || pair[0] !== result.length) throw Error('input.page')
    const rows: unknown = pair[1]
    if (!Array.isArray(rows) || !rows.length || rows.length > pageSize) throw Error('input.rows')
    checkTree(rows)
    result.push(...rows)
  }
  if (result.length !== count) throw Error('input.count')
  return result
}

export function captureState(value: unknown): unknown {
  try {
    checkTree(value)
    return value
  } catch (error) {
    if (treeViolation(error)?.code !== 'declaration.limit') throw error
  }
  validateState(value)
  return mapHistories(value, encode)
}

export function restoreState(value: unknown): unknown {
  checkTree(value)
  const data = mapHistories(value, decode)
  validateState(data)
  return data
}
