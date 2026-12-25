import { stride, readCut } from './archive'
import type { Payload, Group } from './scene'

// The source dictionary is stable across all levels. Assign a GPU address
// only when a vertex is actually referenced. Finer cuts share resident data.
export function geometryCache(
  gl: WebGL2RenderingContext,
  pack: Payload,
  base: Uint8Array<ArrayBuffer>,
  raw: Uint8Array<ArrayBuffer>,
) {
  const vertex = gl.createBuffer(),
    index = gl.createBuffer()
  const baseBytes = pack.vertices * stride
  const elements = base.subarray(baseBytes)
  const groups = new Map<string, Group>(Object.entries(pack.groups))
  const { archive } = pack
  const cuts = Object.values(archive.parts).flatMap((p) => p.cuts)
  const vertexLimit = archive.vertexBytes + baseBytes
  const indexLimit = cuts.reduce((sum, cut) => sum + 12 * cut.triangles, elements.byteLength)
  const dictionary = new Uint32Array(archive.vertexBytes / stride)
  const stats = {
    vertices: pack.vertices,
    indices: elements.byteLength / 4,
    pages: 0,
    uploads: 2,
    allocated: vertexLimit + indexLimit,
    written: base.byteLength,
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, vertex)
  gl.bufferData(gl.ARRAY_BUFFER, vertexLimit, gl.STATIC_DRAW)
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, base.subarray(0, baseBytes))
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indexLimit, gl.STATIC_DRAW)
  gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, elements)
  for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i)
  gl.vertexAttribPointer(0, 3, gl.UNSIGNED_SHORT, true, stride, 0)
  gl.vertexAttribPointer(1, 2, gl.SHORT, false, stride, 6)
  gl.vertexAttribPointer(2, 3, gl.BYTE, true, stride, 10)
  gl.vertexAttribIPointer(3, 1, gl.UNSIGNED_BYTE, stride, 13)
  const pages = raw.subarray(archive.vertexBytes)
  function get(name: string, level: number) {
    const key = pack.groups[name] ? name : name + '/' + level
    const found = groups.get(key)
    if (found) return found
    const part = archive.parts[name]
    const cut = part.cuts[level]
    const ids = readCut(pages, part, level)
    const upload = new Uint8Array(Math.min(part.count, ids.length) * stride)
    const first = stats.vertices
    const order = Uint32Array.from(ids, (i) => {
      const n = part.start + i
      if (!dictionary[n]) {
        upload.set(raw.subarray(n * stride, n * stride + stride), (stats.vertices - first) * stride)
        dictionary[n] = stats.vertices++
      }
      return dictionary[n]
    })
    const offset = 4 * stats.indices
    const delta = (stats.vertices - first) * stride
    if (delta > 0) {
      gl.bufferSubData(gl.ARRAY_BUFFER, first * stride, upload, 0, delta)
      stats.uploads++
    }
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, offset, order)
    stats.uploads++
    stats.written += delta + order.byteLength
    stats.indices += order.length
    stats.pages += cut.pages.length
    const group = { offset, count: order.length }
    groups.set(key, group)
    return group
  }
  return { get, stats }
}
