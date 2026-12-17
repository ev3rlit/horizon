// Page indices reference the survey's existing finest, immutable position/UV
// dictionary. Only those referenced by the active cut enter a render mesh.
export interface Cluster {
  indices: Uint16Array
  center: [number, number, number]
  radius: number
}
export interface Page {
  start: number
  count: number
  offset: number
  size: number
  hash: number
}
export interface Refinement {
  // All replacement clusters must be active before expanding this group.
  parents: number[]
  page: number
  sphere: [number, number, number, number]
  error: number
}
export interface Hierarchy {
  vertices: number
  root: number
  groups: Refinement[]
}
export interface Archive {
  version: number
  source: number
  bytes: number
  pages: Page[]
  variants: Hierarchy[]
}
export const maxVertices = 64
export const maxTriangles = 64
export const maxPageClusters = 16
export function checksum(data: Uint8Array) {
  let value = 2166136261
  for (const byte of data) value = Math.imul(value ^ byte, 16777619)
  return value >>> 0
}

// Independent, little-endian pages. A cluster carries a conservative sphere,
// a table of dictionary indices, and a byte per triangle corner.
export function encodePage(clusters: Cluster[]) {
  if (!clusters.length || clusters.length > maxPageClusters) throw Error('Invalid page size')
  const bytes: number[] = []
  for (const { indices, center, radius } of clusters) {
    const table = [...new Set(indices)]
    const n = indices.length / 3
    if (!Number.isInteger(n) || n < 1 || n > maxTriangles || table.length > maxVertices)
      throw Error('Invalid cluster')
    const sphere = new DataView(new ArrayBuffer(16))
    for (const [i, value] of [...center, radius].entries()) sphere.setFloat32(4 * i, value, true)
    bytes.push(table.length, n, ...new Uint8Array(sphere.buffer))
    const local = new Map(table.map((v, i) => [v, i]))
    for (const v of table) bytes.push(v & 255, v >> 8)
    for (const index of indices) bytes.push(local.get(index)!)
  }
  return Uint8Array.from(bytes)
}

export function decodePage(page: Page, data: Uint8Array, vertices: number): Cluster[] {
  if (
    data.byteLength !== page.size ||
    checksum(data) !== page.hash ||
    page.count < 1 ||
    page.count > maxPageClusters
  )
    throw Error('Invalid cluster page')
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let p = 0
  const clusters = Array.from({ length: page.count }, () => {
    const v = view.getUint8(p++),
      t = view.getUint8(p++)
    if (!v || v > maxVertices || !t || t > maxTriangles) throw Error('Invalid meshlet size')
    const read = () => {
      const x = view.getFloat32(p, true)
      p += 4
      if (!Number.isFinite(x)) throw Error('Invalid bounds')
      return x
    }
    const center: Cluster['center'] = [read(), read(), read()]
    const radius = read()
    if (radius < 0) throw Error('Invalid radius')
    const dictionary = Uint16Array.from({ length: v }, () => {
      const index = view.getUint16(p, true)
      p += 2
      if (index >= vertices) throw Error('Invalid vertex')
      return index
    })
    const indices = Uint16Array.from({ length: 3 * t }, () => {
      const local = view.getUint8(p++)
      if (local >= v) throw Error('Invalid local index')
      return dictionary[local]
    })
    return { center, radius, indices }
  })
  if (p !== data.byteLength) throw Error('Trailing cluster bytes')
  return clusters
}

// Ensure that even a full refinement can never draw a triangle twice due to
// a malformed link, or leave a gap by consuming a missing parent.
export function validateArchive(archive: Archive, source: Uint8Array) {
  if (archive.version !== 1 || archive.source !== checksum(source))
    throw Error('Incompatible geometry archive')
  let end = 0
  for (const page of archive.pages.toSorted((a, b) => a.offset - b.offset)) {
    if (
      !Number.isSafeInteger(page.size) ||
      page.size < 1 ||
      page.offset !== end ||
      !Number.isSafeInteger(page.start + page.count) ||
      page.start < 0 ||
      !Number.isInteger(page.count) ||
      page.count < 1 ||
      page.count > maxPageClusters
    )
      throw Error('Invalid page range')
    end += page.size
  }
  if (end !== archive.bytes) throw Error('Invalid archive size')
  const owners = new Map<number, number>()
  let prefix = 0
  for (const variant of archive.variants) {
    if (!Number.isInteger(variant.vertices) || variant.vertices < 3 || variant.vertices > 65536)
      throw Error('Invalid dictionary size')
    if (archive.pages[variant.root]?.offset !== prefix) throw Error('Invalid root prefix')
    prefix += archive.pages[variant.root].size
    const active = new Set<number>(),
      seen = new Set<number>()
    const insert = (id: number) => {
      if (owners.has(id) || !archive.pages[id]) throw Error('Invalid page owner')
      owners.set(id, variant.vertices)
      const { start, count } = archive.pages[id]
      for (let j = start; j < start + count; j++) {
        if (seen.has(j)) throw Error('Duplicate cluster')
        seen.add(j)
        active.add(j)
      }
    }
    insert(variant.root)
    for (const step of variant.groups) {
      if (
        !step.parents.length ||
        step.sphere.length !== 4 ||
        !step.sphere.every(Number.isFinite) ||
        step.sphere[3] < 0 ||
        !Number.isFinite(step.error) ||
        step.error < 0
      )
        throw Error('Invalid refinement')
      for (const parent of step.parents) if (!active.delete(parent)) throw Error('Invalid cluster DAG')
      insert(step.page)
    }
  }
  if (owners.size !== archive.pages.length) throw Error('Unreachable cluster page')
  return owners
}
