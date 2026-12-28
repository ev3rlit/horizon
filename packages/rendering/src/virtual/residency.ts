import { fault } from '../ir/fault'
import type { Mesh } from '../scene/types'
import type { GeometryPage, GeometrySource } from './types'

type Group = {
  parent: string
  children: GeometryPage[]
  bytes: number
  lastUsed: number
}
type Options = Readonly<{ bytes: number; concurrency: number }>

/** Stream replacement groups from a validated source. Budget counts encoded pages,
 * including roots, partially received groups and outstanding transfers. */
export function createPageCache(source: GeometrySource, { bytes, concurrency }: Options) {
  const pages = new Map<string, GeometryPage>()
  for (const mesh of source.meshes) for (const page of mesh.pages) pages.set(page.id, page)
  const groups = new Map<string, Group>()
  const owner = new Map<string, Group>()
  for (const page of pages.values()) {
    if (!page.children.length) continue
    const children = page.children.map((id) => pages.get(id)!)
    const bytes = children.reduce((sum, child) => sum + child.bytes, 0)
    const group = { parent: page.id, children, bytes, lastUsed: 0 }
    groups.set(page.id, group)
    for (const child of children) owner.set(child.id, group)
  }
  const rootBytes = source.roots.reduce((sum, mesh) => sum + pages.get(mesh.id)!.bytes, 0)
  if (!Number.isSafeInteger(bytes) || bytes < rootBytes)
    throw fault('geometryBudget', ['geometry', 'bytes'], 'Geometry page budget must hold all roots.')
  if (!Number.isSafeInteger(concurrency) || concurrency < 1)
    throw fault(
      'geometryBudget',
      ['geometry', 'concurrency'],
      'Geometry page concurrency must be a positive integer.',
    )

  const resident = new Map(source.roots.map((mesh) => [mesh.id, mesh]))
  const staged = new Map<string, Mesh>()
  const pending = new Map<string, AbortController>()
  const retry = new Map<string, { after: number; delay: number }>()
  const totals = { requests: 0, receivedBytes: 0, evictions: 0, failed: 0, cancelled: 0 }
  let selected = new Set<Group>()
  let budgetBytes = bytes
  let snapshot: readonly Mesh[] | undefined
  let residentBytes = rootBytes,
    stagedBytes = 0,
    pendingBytes = 0
  let frame = 0,
    blocked = 0,
    disposed = false

  function release(group: Group) {
    for (const page of group.children) {
      if (resident.delete(page.id)) {
        residentBytes -= page.bytes
        totals.evictions++
        snapshot = undefined
      }
      if (staged.delete(page.id)) stagedBytes -= page.bytes
      const request = pending.get(page.id)
      if (request && !request.signal.aborted) {
        request.abort()
        totals.cancelled++
      }
    }
  }

  function install(group: Group, page: GeometryPage, mesh: Mesh) {
    totals.receivedBytes += page.bytes
    retry.delete(page.id)
    staged.set(page.id, mesh)
    stagedBytes += page.bytes
    if (!group.children.every((child) => staged.has(child.id))) return
    for (const child of group.children) {
      resident.set(child.id, staged.get(child.id)!)
      staged.delete(child.id)
    }
    residentBytes += group.bytes
    stagedBytes -= group.bytes
    snapshot = undefined
  }

  async function load(group: Group, page: GeometryPage) {
    const request = new AbortController()
    pending.set(page.id, request)
    pendingBytes += page.bytes
    totals.requests++
    try {
      const mesh = await source.load(page, request.signal)
      if (request.signal.aborted) return
      if (mesh.id !== page.id || mesh.indices.length !== 3 * page.triangles)
        throw new Error('Geometry page does not match its manifest')
      install(group, page, mesh)
    } catch {
      if (request.signal.aborted) return
      totals.failed++
      // Use update ticks, so pausing a scene never starts background retry traffic.
      const delay = Math.min(120, 2 * (retry.get(page.id)?.delay ?? 1))
      retry.set(page.id, { after: frame + delay, delay })
    } finally {
      // Even an aborted transfer occupies a slot until its loader settles.
      pending.delete(page.id)
      pendingBytes -= page.bytes
    }
  }

  function pump() {
    for (const group of selected) {
      if (!resident.has(group.parent) || resident.has(group.children[0].id)) continue
      for (const page of group.children) {
        if (pending.size >= concurrency) return
        if (pending.has(page.id) || staged.has(page.id)) continue
        if ((retry.get(page.id)?.after ?? 0) > frame) continue
        if (residentBytes + stagedBytes + pendingBytes + page.bytes > budgetBytes) continue
        void load(group, page).then(pump)
      }
    }
  }

  function update(demand: ReadonlyMap<string, number>, limitBytes = bytes) {
    if (disposed) return
    if (!Number.isSafeInteger(limitBytes) || limitBytes < rootBytes || limitBytes > bytes)
      throw fault(
        'geometryBudget',
        ['geometry', 'limitBytes'],
        'Limit must cover the roots and fit the configured geometry budget.',
      )
    budgetBytes = limitBytes
    frame++
    blocked = 0
    const next = new Set<Group>()
    let available = budgetBytes - rootBytes
    // Admit entire sibling sets, with a child's priority inherited by its ancestors.
    function admit(group: Group, requested: boolean): boolean {
      if (next.has(group)) return true
      const ancestor = owner.get(group.parent)
      if (ancestor && !admit(ancestor, requested)) return false
      if (group.bytes > available) return false
      available -= group.bytes
      next.add(group)
      if (requested) group.lastUsed = frame
      return true
    }
    // A subpixel change in rank must not exchange two whole sibling groups every
    // frame. Give still-requested groups the same 15% coarsening margin as LOD.
    // Demand which has left the frustum receives no boost or reservation.
    const rank = (id: string, score: number) => {
      const group = groups.get(id)
      return group && selected.has(group) ? score : score * 0.85
    }
    const ordered = [...demand].sort(([a, x], [b, y]) => rank(b, y) - rank(a, x) || (a < b ? -1 : 1))
    for (const [id, priority] of ordered) {
      const group = groups.get(id)
      if (group && priority > 0 && !admit(group, true)) blocked++
    }
    // Keep complete groups warm in spare space, never at the expense of current demand.
    const warm = [...selected].filter((g) => !next.has(g) && resident.has(g.children[0].id))
    for (const group of warm.sort((a, b) => b.lastUsed - a.lastUsed)) admit(group, false)
    for (const group of selected) if (!next.has(group)) release(group)
    selected = next
    pump()
  }

  function clear() {
    for (const group of selected) release(group)
    selected.clear()
    retry.clear()
    blocked = 0
  }

  return {
    update,
    get: (id: string) => resident.get(id),
    resident: () => (snapshot ??= [...resident.values()]),
    stats: () => ({
      ...totals,
      budgetBytes,
      resident: resident.size,
      residentBytes,
      pending: pending.size,
      pendingBytes,
      stagedBytes,
      blocked,
    }),
    clear,
    dispose() {
      disposed = true
      clear()
      resident.clear()
      residentBytes = 0
      snapshot = undefined
    },
  }
}
