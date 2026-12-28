import { fault } from '../ir/fault'
import type { Instance } from '../scene/types'
import { pageDirectory } from './source'
import type { GeometryPage, VirtualMesh } from './types'

const missing = 0xffffffff
const stride = 12
const header = 4

/** Preorder is local to a placement. Page indices for feedback are global to the source.
 * The host only describes topology and current slots. No camera or cut is needed to pack. */
export function packGeometryHierarchy(
  meshes: readonly VirtualMesh[],
  placements: readonly Instance[],
  slotOf: (instance: Instance, page: GeometryPage) => number | undefined,
) {
  const directory = pageDirectory(meshes)
  const pages = [...directory.values()]
  const index = new Map(pages.map((page, i) => [page.id, i]))
  const counts = new Map(meshes.map((mesh) => [mesh.id, mesh.pages.length]))
  const nodeCount = placements.reduce((sum, instance) => {
    const count = counts.get(instance.mesh)
    if (!count)
      throw fault('geometryPage', ['geometry', instance.id], 'Missing virtual mesh for placement.')
    return sum + count
  }, 0)
  // Even an empty world needs one bindable element. Its range is [0, 0).
  const nodes = new Uint32Array(Math.max(1, nodeCount) * stride)
  const floats = new Float32Array(nodes.buffer)
  const ranges = new Uint32Array(Math.max(1, placements.length) * 2)
  const occupied = new Set<number>()
  let cursor = 0
  for (const [i, instance] of placements.entries()) {
    const first = cursor
    let previous = missing
    // Closing a node records the first index after its subtree. Avoid a maximum tree depth
    // both here and in the shader, which uses the same link to step between direct siblings.
    const stack: (GeometryPage | number)[] = [directory.get(instance.mesh)!]
    while (stack.length) {
      const entry = stack.pop()!
      if (typeof entry === 'number') {
        nodes[entry * stride + 7] = cursor
        continue
      }
      const page = entry
      const slot = slotOf(instance, page)
      if (slot === undefined && cursor === first)
        throw fault('geometryRoot', ['geometry', instance.id], 'A placement needs a pinned proxy slot.')
      if (slot !== undefined) {
        if (!Number.isInteger(slot) || slot < 0 || slot >= missing || occupied.has(slot))
          throw fault(
            'geometrySlot',
            ['geometry', instance.id, page.id],
            'Invalid or shared scene slot.',
          )
        occupied.add(slot)
        if (previous !== missing) nodes[previous * stride + 8] = cursor
        previous = cursor
      }
      const base = cursor * stride
      floats.set(page.center, base)
      floats[base + 3] = page.radius
      floats[base + 4] = page.error
      nodes[base + 5] = index.get(page.id)!
      nodes[base + 6] = slot ?? missing
      nodes[base + 8] = missing
      nodes[base + 9] = page.triangles
      nodes[base + 10] = page.hash
      // Word 11 pads the row to a multiple of vec3f alignment.
      stack.push(cursor++)
      for (let child = page.children.length - 1; child >= 0; child--)
        stack.push(directory.get(page.children[child])!)
    }
    ranges[i * 2] = first
    ranges[i * 2 + 1] = cursor
  }
  return {
    nodes,
    ranges,
    pages,
    nodeCount,
    instanceCount: placements.length,
    feedbackWords: header + pages.length,
  }
}

/** A completion describes demand, never a draw list. An old directory must not be used
 * to look up page ids after a source or policy change, even when the lengths match. */
export function readGeometryFeedback(words: Uint32Array, pages: readonly GeometryPage[], epoch: number) {
  if (words.length !== header + pages.length || words[0] !== epoch) return undefined
  const scores = new Float32Array(words.buffer, words.byteOffset, words.length)
  const demand = new Map<string, number>()
  for (let i = 0; i < pages.length; i++) {
    const score = scores[header + i]
    if (score > 0 && Number.isFinite(score) && pages[i].children.length) demand.set(pages[i].id, score)
  }
  return { demand, fallbacks: words[1], selectedTriangles: words[2], visited: words[3] }
}
