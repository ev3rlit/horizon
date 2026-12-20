import * as T from 'three/webgpu'
import { absent, checkPayload, type Layout } from './packed'
import type { ReadRange } from './residency'

// Read a fixed cut directly without downloading earlier simplifications.
// A child's rank exceeds the rank of every parent consuming it. The cut
// thus replaces all of its parents' corresponding clusters together.
// The default leaf cut is the non-streamed control for the GPU experiment.
export async function indexedScan(
  layout: Layout,
  read: ReadRange,
  signal: AbortSignal,
  level = Infinity,
) {
  const keep = (child: number) => child === absent || layout.ranks[child] > level
  const cut = layout.pages.filter((p, i) => layout.ranks[i] <= level && p.children.some(keep))
  if (layout.variants.length !== 1 || !cut.length) throw Error('Expected a single survey')
  const start = Math.min(...cut.map((p) => p.offset))
  const end = Math.max(...cut.map((p) => p.offset + p.size))
  const data = await read(start, end - start, signal)
  if (data.length !== end - start) throw Error('Truncated survey')
  const raw = new Uint32Array(data.buffer, data.byteOffset, data.length / 4)
  let faces = 0
  const pages = cut.map((page) => {
    const base = page.offset - start
    const words = checkPayload(page, data.subarray(base, base + page.size))
    for (let i = 0; i < page.children.length; i++)
      if (keep(page.children[i])) faces += words[i + 1] & 255
    return { page, base: base / 4, words }
  })
  if (level === Infinity && faces !== layout.variants[0].faces) throw Error('Incomplete survey leaves')
  const limit = pages.reduce((n, { words }) => n + (words.length - words[0]) / 4, 0)
  const keys = new Uint32Array(limit)
  const slots = new Uint32Array(2 ** Math.ceil(Math.log2(limit * 1.5)))
  const indices = new Uint32Array(faces * 3)
  let vertices = 0,
    corners = 0
  function intern(at: number) {
    const a = raw[at],
      b = raw[at + 1],
      c = raw[at + 2],
      d = raw[at + 3]
    const hash = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791) ^ d
    let k = (hash ^ (hash >>> 16)) & (slots.length - 1)
    while (slots[k]) {
      const other = keys[slots[k] - 1]
      if (a === raw[other] && b === raw[other + 1] && c === raw[other + 2] && d === raw[other + 3])
        return slots[k] - 1
      k = (k + 1) & (slots.length - 1)
    }
    keys[vertices] = at
    slots[k] = ++vertices
    return vertices - 1
  }
  const remap = new Uint32Array(1024)
  for (const { page, base, words } of pages) {
    for (let k = words[0]; k < words.length; k += 4) remap[(k - words[0]) / 4] = intern(base + k)
    for (let i = 0; i < page.children.length; i++) {
      if (!keep(page.children[i])) continue
      const descriptor = words[i + 1]
      const end = (descriptor >>> 8) + (descriptor & 255)
      for (let j = descriptor >>> 8; j < end; j++) {
        const triangle = words[j]
        indices[corners++] = remap[triangle & 1023]
        indices[corners++] = remap[(triangle >>> 10) & 1023]
        indices[corners++] = remap[triangle >>> 20]
      }
    }
  }
  if (corners !== indices.length) throw Error('Incomplete survey cut')
  const xyz = new Float32Array(3 * vertices)
  const normals = new Float32Array(3 * vertices)
  const uv = new Float32Array(2 * vertices)
  const n = new T.Vector3()
  for (let i = 0; i < vertices; i++) {
    const k = keys[i]
    xyz[3 * i] = (raw[k] & 65535) / 65535 - 0.5
    xyz[3 * i + 1] = (raw[k] >>> 16) / 65535 - 0.5
    xyz[3 * i + 2] = raw[k + 1] / 65535 - 0.5
    const x = ((raw[k + 2] & 65535) / 65535) * 2 - 1
    const y = ((raw[k + 2] >>> 16) / 65535) * 2 - 1
    const z = 1 - Math.abs(x) - Math.abs(y),
      t = Math.max(0, -z)
    n.set(x + (x >= 0 ? -t : t), y + (y >= 0 ? -t : t), z)
      .normalize()
      .toArray(normals, 3 * i)
    uv[2 * i] = (raw[k + 3] & 65535) / 65535
    uv[2 * i + 1] = (raw[k + 3] >>> 16) / 65535
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(xyz, 3))
  geometry.setAttribute('normal', new T.BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new T.BufferAttribute(uv, 2))
  geometry.setIndex(new T.BufferAttribute(indices, 1))
  return { geometry, bytes: xyz.byteLength + normals.byteLength + uv.byteLength + indices.byteLength }
}
