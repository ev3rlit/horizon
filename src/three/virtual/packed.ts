import { checksum, maxPageClusters, maxTriangles, maxVertices } from './archive'

// Little-endian stream: directory, pinned roots, then refinements. Every
// page is self-contained. Its local indices never name another GPU slot.
const magic = 0x32475641 // AVG2
export const headerBytes = 24
export const absent = 0xffffffff
export type Sphere = [number, number, number, number]
export type Variant = { first: number; length: number; faces: number; domain: Sphere }
export type PackedPage = {
  offset: number
  size: number
  hash: number
  start: number
  sphere: Sphere
  error: number
  // Children consume individual clusters. A child can depend on several pages.
  children: number[]
}
export type Directory = { bytes: number; variants: Variant[]; pages: PackedPage[] }
export type SourceGeometry = {
  position: Float32Array
  normal: Float32Array
  uv: Float32Array
}
export type Corners = Uint16Array | Uint32Array

// Compute tight bounds from the exact integer positions pulled by the
// shader. The directory sphere encloses a whole subtree and can be orders
// of magnitude larger than an individual cluster. No unpacked mesh cache.
export type Occluded = (x: number, y: number, z: number, r: number) => boolean
export function clusterBounds(
  page: PackedPage,
  words: Uint32Array,
  out: Float32Array,
  occluded?: Occluded,
) {
  for (let i = 0; i < page.children.length; i++) {
    let x0 = 65535,
      y0 = 65535,
      z0 = 65535,
      x1 = 0,
      y1 = 0,
      z1 = 0
    const header = words[i + 1]
    const end = (header >>> 8) + (header & 255)
    for (let j = header >>> 8; j < end; j++) {
      const t = words[j]
      for (let shift = 0; shift < 30; shift += 10) {
        const at = words[0] + ((t >>> shift) & 1023) * 4
        const x = words[at] & 65535,
          y = words[at] >>> 16,
          z = words[at + 1] & 65535
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        y0 = Math.min(y0, y)
        y1 = Math.max(y1, y)
        z0 = Math.min(z0, z)
        z1 = Math.max(z1, z)
      }
    }
    const k = (page.start + i) * 4
    const x = (x0 + x1) / 131070 - 0.5
    const y = (y0 + y1) / 131070 - 0.5
    const z = (z0 + z1) / 131070 - 0.5
    const r = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 131070
    out[k] = x
    out[k + 1] = y
    out[k + 2] = z
    out[k + 3] = occluded?.(x, y, z, r) ? -1 : r
  }
}

function q(x: number) {
  if (!Number.isFinite(x) || x < -0.00001 || x > 1.00001)
    throw Error('Attribute outside the packing domain ' + x)
  return Math.min(65535, Math.max(0, Math.round(x * 65535)))
}
const pair = (x: number, y: number) => q(x) | (q(y) << 16)
function oct(x: number, y: number, z: number) {
  const norm = Math.abs(x) + Math.abs(y) + Math.abs(z)
  if (!norm) return pair(0.5, 1)
  x /= norm
  y /= norm
  const u = z < 0 ? (1 - Math.abs(y)) * (x < 0 ? -1 : 1) : x
  const v = z < 0 ? (1 - Math.abs(x)) * (y < 0 ? -1 : 1) : y
  return pair(u * 0.5 + 0.5, v * 0.5 + 0.5)
}

// 4 words per unique vertex: position xy, z, octahedral normal, UV.
// All pages of a variant use one domain, preserving a common edge bit for bit.
// 10 bits per corner address up to 16 meshlets of 64 distinct vertices.
export function packGeometry(source: SourceGeometry, clusters: readonly Corners[]) {
  if (!clusters.length || clusters.length > maxPageClusters) throw Error('Invalid meshlet count')
  const remap = new Map<number, number>()
  const count = clusters.reduce((s, a) => s + a.length / 3, 0)
  const base = 1 + clusters.length + count
  const out = new Uint32Array(base + 4 * Math.min(1024, count * 3))
  let t = 1 + clusters.length
  const { position: p, normal: n, uv } = source
  const local = (v: number) => {
    const index = remap.get(v)
    if (index !== undefined) return index
    const j = remap.size
    if (v >= p.length / 3 || j > 1023) throw Error('Invalid vertex reference')
    remap.set(v, j)
    const o = base + 4 * j
    out[o] = pair(p[v * 3] + 0.5, p[v * 3 + 1] + 0.5)
    out[o + 1] = q(p[v * 3 + 2] + 0.5)
    out[o + 2] = oct(n[v * 3], n[v * 3 + 1], n[v * 3 + 2])
    out[o + 3] = pair(uv[v * 2], uv[v * 2 + 1])
    return j
  }
  for (const [i, a] of clusters.entries()) {
    if (a.length % 3 || a.length < 3 || a.length > maxTriangles * 3 || new Set(a).size > maxVertices)
      throw Error('Invalid meshlet')
    out[1 + i] = (t << 8) | (a.length / 3)
    for (let k = 0; k < a.length; k += 3)
      out[t++] = local(a[k]) | (local(a[k + 1]) << 10) | (local(a[k + 2]) << 20)
  }
  out[0] = base
  return new Uint8Array(out.buffer, 0, (base + 4 * remap.size) * 4)
}
export function checkPayload(p: PackedPage, bytes: Uint8Array) {
  if (bytes.byteLength !== p.size || bytes.byteOffset % 4 || checksum(bytes) !== p.hash)
    throw Error('Invalid page checksum')
  const w = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
  const vertices = (w.length - w[0]) / 4
  if (!Number.isInteger(vertices) || vertices < 1 || vertices > 1024) throw Error('Invalid vertex table')
  let cursor = 1 + p.children.length
  for (let j = 1; j <= p.children.length; j++) {
    const n = w[j] & 255
    if (w[j] >>> 8 !== cursor || n === 0 || n > maxTriangles) throw Error('Invalid cluster span')
    cursor += n
  }
  if (cursor !== w[0]) throw Error('Invalid triangle table')
  for (let i = p.children.length + 1; i < cursor; i++) {
    const tri = w[i]
    if ((tri & 1023) >= vertices || ((tri >>> 10) & 1023) >= vertices || tri >>> 20 >= vertices)
      throw Error('Invalid packed corner')
  }
  return w
}

export function packArchive(dir: Directory, payloads: Uint8Array[]) {
  if (payloads.length !== dir.pages.length) throw Error('Missing payload')
  const words =
    headerBytes / 4 + 7 * dir.variants.length + dir.pages.reduce((s, p) => s + 10 + p.children.length, 0)
  const parented = new Set(dir.pages.flatMap((p) => p.children.filter((c) => c !== absent)))
  const order = dir.pages
    .map((_, i) => i)
    .sort((a, b) => Number(parented.has(a)) - Number(parented.has(b)))
  const bytes = words * 4 + payloads.reduce((sum, part) => sum + part.length, 0)
  const bin = new Uint8Array(bytes)
  const w = new Uint32Array(bin.buffer, 0, words),
    f = new Float32Array(bin.buffer, 0, words)
  w.set([magic, words, bytes, dir.variants.length, dir.pages.length, 0])
  dir.bytes = bytes
  let off = 4 * words,
    k = 6
  for (const id of order) {
    const p = dir.pages[id],
      data = payloads[id]
    p.offset = off
    p.size = data.length
    p.hash = checksum(data)
    bin.set(data, off)
    off += data.length
  }
  for (const v of dir.variants) {
    w.set([v.first, v.length, v.faces], k)
    f.set(v.domain, k + 3)
    k += 7
  }
  for (const p of dir.pages) {
    w.set([p.offset, p.size, p.hash, p.start, p.children.length], k)
    f.set(p.sphere, k + 5)
    f[k + 9] = p.error
    w.set(p.children, k + 10)
    k += 10 + p.children.length
  }
  w[5] = checksum(bin.subarray(headerBytes, words * 4))
  const parsed = readDirectory(bin)
  for (const p of parsed.pages) checkPayload(p, bin.subarray(p.offset, p.offset + p.size))
  return bin
}
export function readHeader(bytes: Uint8Array) {
  if (bytes.length < headerBytes) throw Error('Short AVG header')
  const [signature, words, size, variants, pages, digest] = new Uint32Array(
    bytes.buffer,
    bytes.byteOffset,
    6,
  )
  if (
    signature !== magic ||
    variants < 1 ||
    pages < variants ||
    pages > 1e6 ||
    words * 4 >= size ||
    words < 6 + 7 * variants + 11 * pages ||
    words > 6 + 7 * variants + (10 + maxPageClusters) * pages
  )
    throw Error('Invalid AVG header')
  return { words, size, variants, pages, digest }
}
export type Layout = Directory & {
  parents: number[][]
  ranks: number[]
  roots: number[]
  slotWords: number
}
export function readDirectory(bytes: Uint8Array): Layout {
  const { words, size, variants: models, pages: count, digest } = readHeader(bytes)
  if (bytes.length < words * 4 || digest !== checksum(bytes.subarray(headerBytes, words * 4)))
    throw Error('Invalid directory checksum')
  const w = new Uint32Array(bytes.buffer, bytes.byteOffset, words),
    f = new Float32Array(bytes.buffer, bytes.byteOffset, words)
  let k = 6
  const bounds = (i: number): Sphere => [f[i], f[i + 1], f[i + 2], f[i + 3]]
  const variants: Variant[] = [],
    pages: PackedPage[] = [],
    roots: number[] = [],
    ranks: number[] = []
  const parents = Array.from({ length: count }, (): number[] => [])
  let next = 0,
    slotWords = 0
  for (let i = 0; i < models; i++, k += 7) {
    const first = w[k],
      length = w[k + 1],
      faces = w[k + 2],
      domain = bounds(k + 3)
    if (
      first !== next ||
      !length ||
      first + length > count ||
      !faces ||
      !domain.every(Number.isFinite) ||
      domain[3] <= 0
    )
      throw Error('Invalid model range')
    variants.push({ first, length, faces, domain })
    next += length
  }
  if (next !== count) throw Error('Unowned page')
  for (const v of variants) {
    let cluster = 0
    for (let i = v.first; i < v.first + v.length; i++) {
      const offset = w[k],
        size = w[k + 1],
        hash = w[k + 2],
        start = w[k + 3],
        n = w[k + 4],
        sphere = bounds(k + 5),
        error = f[k + 9]
      if (
        k + 10 + n > words ||
        !n ||
        n > maxPageClusters ||
        offset % 4 ||
        size % 4 ||
        size < 4 ||
        size > 4 * (1 + n * (1 + maxTriangles + 4 * maxVertices)) ||
        !sphere.every(Number.isFinite) ||
        sphere[3] < 0 ||
        !Number.isFinite(error) ||
        error < 0
      )
        throw Error('Invalid packed page')
      const children = Array.from(w.subarray(k + 10, k + 10 + n))
      k += 10 + n
      for (const id of children)
        if (id !== absent) {
          if (id <= i || id >= v.first + v.length) throw Error('Invalid page dependency')
          if (!parents[id].includes(i)) parents[id].push(i)
        }
      if (!parents[i].length) roots.push(i)
      ranks.push(parents[i].reduce((r, dep) => Math.max(r, ranks[dep] + 1), 0))
      slotWords = Math.max(slotWords, size / 4)
      cluster += n
      pages.push({ offset, size, hash, start, sphere, error, children })
    }
    const seen = new Uint8Array(cluster)
    for (let i = v.first; i < v.first + v.length; i++) {
      const p = pages[i]
      for (let j = p.start; j < p.start + p.children.length; j++) {
        if (j >= cluster || seen[j]) throw Error('Overlapping cluster IDs')
        seen[j] = 1
      }
    }
  }
  let end = words * 4
  for (const p of pages.toSorted((a, b) => a.offset - b.offset)) {
    if (p.offset !== end) throw Error('Non-contiguous archive')
    end += p.size
  }
  if (k !== words || end !== size) throw Error('Invalid file size')
  let start = words * 4
  for (const id of roots) {
    if (pages[id].offset !== start) throw Error('Invalid root block')
    start += pages[id].size
  }
  return { bytes: size, variants, pages, parents, ranks, roots, slotWords }
}
