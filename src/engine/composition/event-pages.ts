import type { Fields } from './fields.js'
import type { EventValue } from './schema.js'
import type { EntityHandle } from './structure.js'

// One KiB per page, from 128 scalar rows down to four 32-field rows.
// Recycle the backing store only. A retired target cannot survive in the pool.
const width = 128
type Page = {
  event: string
  revision: number
  fields: Fields
  data: Float64Array
  stride: number
  written: number
  pending: number
}

/** Numeric fields are contiguous per event. The ring retains the original
 * mixing of events, targets and broadcasts. A page cannot be overwritten
 * while any entry in the ring still points at it. */
export function eventPages(capacity: number) {
  const pages = new Array<Page | undefined>(capacity)
  const targets = new Array<EntityHandle | undefined>(capacity)
  const rows = new Uint8Array(capacity)
  const tails = new Map<string, Page>()
  const pool: Float64Array[] = []
  let head = 0,
    size = 0,
    allocated = 0

  function put(
    event: string,
    fields: Fields,
    value: EventValue,
    target: EntityHandle | undefined,
    revision: number,
  ) {
    let page = tails.get(event)
    if (!page || page.revision !== revision || page.written === page.stride) {
      let data = pool.pop()
      if (!data) {
        data = new Float64Array(width)
        allocated++
      }
      page = {
        event,
        fields,
        revision,
        data,
        stride: Math.floor(width / (fields?.length ?? 1)),
        written: 0,
        pending: 0,
      }
      tails.set(event, page)
    }
    const row = page.written++
    // Even when two recipients declare the same fields in different orders,
    // every subsequent row uses the first row's column order.
    if (page.fields) {
      const record = value as Record<string, number>
      for (let i = 0; i < page.fields.length; i++)
        page.data[i * page.stride + row] = record[page.fields[i].id]
    } else page.data[row] = value as number
    const slot = (head + size) % capacity
    rows[slot] = row
    pages[slot] = page
    targets[slot] = target
    page.pending++
    size++
  }
  function read(offset: number) {
    const slot = (head + offset) % capacity
    const { event, fields, revision, data, stride } = pages[slot]!
    const row = rows[slot]
    let value: EventValue
    if (fields) {
      const record: Record<string, number> = {}
      for (let i = 0; i < fields.length; i++) record[fields[i].id] = data[i * stride + row]
      // A continuation can outlive this page and the entire buffer.
      value = Object.freeze(record)
    } else value = data[row]
    return { event, value, target: targets[slot], revision }
  }
  function consume() {
    const page = pages[head]!
    if (--page.pending === 0) {
      if (tails.get(page.event) === page) tails.delete(page.event)
      pool.push(page.data)
    }
    pages[head] = undefined
    targets[head] = undefined
    head = (head + 1) % capacity
    size--
  }
  function stats() {
    return Object.freeze({
      activePages: allocated - pool.length,
      reservedBytes: allocated * width * Float64Array.BYTES_PER_ELEMENT,
    })
  }
  return {
    put,
    read,
    consume,
    stats,
    get size() {
      return size
    },
  }
}
