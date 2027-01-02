/** Keep aggregate V8 kinds. Do not serialize the page or the snapshot contents. */
import assert from 'node:assert/strict'
import type { CDPSession } from 'playwright'
type Snapshot = {
  snapshot: { meta: { node_fields: string[]; node_types: unknown[] } }
  nodes: number[]
}
function allocation(text: string) {
  const {
    snapshot: { meta },
    nodes,
  }: Snapshot = JSON.parse(text)
  const fields = meta.node_fields
  const index = fields.indexOf('type'),
    bytes = fields.indexOf('self_size')
  const kinds = meta.node_types[index] as string[]
  assert(index >= 0 && bytes >= 0 && Array.isArray(kinds) && nodes.length % fields.length === 0)
  const buckets: Record<string, number> = Object.fromEntries(kinds.map((k) => [k, 0]))
  for (let i = 0; i < nodes.length; i += fields.length)
    buckets[kinds[nodes[i + index]]] += nodes[i + bytes]
  return buckets
}
export async function captureShallowBytes(client: CDPSession) {
  const chunks: string[] = []
  const append = ({ chunk }: { chunk: string }) => chunks.push(chunk)
  client.on('HeapProfiler.addHeapSnapshotChunk', append)
  try {
    await client.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false })
    return allocation(chunks.join(''))
  } finally {
    client.off('HeapProfiler.addHeapSnapshotChunk', append)
  }
}
