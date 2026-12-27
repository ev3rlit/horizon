import { fault } from '../ir/fault'
import { decodeGeometryPage } from './codec'
import type { GeometryPage, GeometrySource, VirtualMesh } from './types'

function invalid(id: string, message: string): never {
  throw fault('geometryPage', ['geometry', id], message)
}

/** A forest of disjoint trees. Reject invalid edges before the first request. */
export function pageDirectory(meshes: readonly VirtualMesh[]) {
  const pages = new Map<string, GeometryPage>()
  for (const mesh of meshes) {
    if (!mesh.id || mesh.id !== mesh.root) invalid(mesh.id, 'The proxy must use the original mesh id.')
    const local = new Map<string, GeometryPage>()
    for (const p of mesh.pages) {
      if (!p.id || pages.has(p.id)) invalid(p.id, 'Page ids must be non-empty and unique.')
      if (
        p.center.length !== 3 ||
        !p.center.every(Number.isFinite) ||
        !Number.isFinite(p.radius) ||
        p.radius < 0 ||
        !Number.isFinite(p.error) ||
        p.error < 0 ||
        (!p.children.length && p.error !== 0) ||
        !Number.isSafeInteger(p.bytes) ||
        p.bytes <= 0 ||
        !Number.isSafeInteger(p.triangles) ||
        p.triangles <= 0 ||
        !Number.isInteger(p.hash) ||
        p.hash < 0 ||
        p.hash > 0xffffffff
      )
        invalid(p.id, 'Invalid geometry page descriptor.')
      local.set(p.id, p)
      pages.set(p.id, p)
    }
    const visit = [mesh.root]
    while (visit.length) {
      const id = visit.pop()!
      const p = local.get(id)
      if (!p) invalid(id, 'A page is missing, shared by parents or cyclic.')
      local.delete(id)
      for (const child of p.children) visit.push(child)
    }
    if (local.size) invalid(mesh.id, 'Every page must be reachable from its proxy.')
  }
  return pages
}

/** Fetch only the pinned roots. The same reader serves later, cancellable detail requests. */
export async function openGeometrySource(
  meshes: readonly VirtualMesh[],
  read: (page: GeometryPage, signal: AbortSignal) => Promise<Uint8Array>,
  signal?: AbortSignal,
): Promise<GeometrySource> {
  const pages = pageDirectory(meshes)
  const load = async (page: GeometryPage, request: AbortSignal) => {
    request.throwIfAborted()
    const data = await read(page, request)
    request.throwIfAborted()
    return decodeGeometryPage(page, data)
  }
  const group = new AbortController()
  const cancel = () => group.abort()
  signal?.throwIfAborted()
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    const roots = await Promise.all(meshes.map((m) => load(pages.get(m.root)!, group.signal)))
    return { meshes, roots, load }
  } catch (error) {
    group.abort()
    throw error
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}
