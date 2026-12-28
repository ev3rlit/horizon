import { frontier, type Frontier } from './selection'
import { fail } from '../../ir/fault'
import {
  choose,
  type SpaceNode,
  type SpaceHistory,
  type SpaceOptions,
  type SpacePolicy,
} from '../space/hierarchy'
import type { Choice, Demand, Draw, Eye, Page, Request, SessionOptions, SourceVersion } from './types'

export type FarDirectory = Readonly<{
  owner: string
  source: SourceVersion
  policy: SpacePolicy
  /** On compute devices, submit one resident parent/children level to far.select. */
  gpuFrontier?: boolean
  roots: readonly SpaceNode[]
  pages: ReadonlyMap<string, Page>
  /** Optional visibility proof and implementation restrictions for one consumer. */
  visibility?(request: Request, eye: Eye): Pick<SpaceOptions, 'allowed' | 'occluded' | 'refine'>
}>

/** Bind an immutable ownership directory once, without visiting hidden children during display.
 * A new directory revision gets a new selector. Changes to other sources do not reset this history. */
export function farHierarchy(
  directories: readonly FarDirectory[],
): Pick<SessionOptions, 'select' | 'accepted'> {
  const owners = new Set<string>()
  for (const d of directories) {
    if (!d.owner || owners.has(d.owner)) fail('farOwnership', [d.owner], 'Repeated directory owner.')
    owners.add(d.owner)
    const ids = new Set<string>()
    const pending = [...d.roots]
    while (pending.length) {
      const n = pending.pop()!
      if (
        !n.id ||
        ids.has(n.id) ||
        !Number.isSafeInteger(n.count) ||
        n.count <= 0 ||
        !n.center.every(Number.isFinite) ||
        !Number.isFinite(n.radius) ||
        n.radius < 0
      )
        fail('farOwnership', [d.owner, n.id], 'Invalid, cyclic or multiply-owned node.')
      ids.add(n.id)
      const children = n.children ?? []
      if (children.length && children.reduce((count, c) => count + c.count, 0) !== n.count)
        fail('farOwnership', [d.owner, n.id], 'Children do not cover the parent range.')
      for (const child of children) {
        const distance = Math.hypot(...n.center.map((v, i) => v - child.center[i]))
        if (distance + child.radius > n.radius + 1e-9 * Math.max(1, n.radius))
          fail('farOwnership', [d.owner, child.id], 'Parent bounds must contain their children.')
        pending.push(child)
      }
      for (const candidate of n.candidates)
        for (const page of candidate.pages)
          if (!d.pages.has(page)) fail('farPage', [d.owner, n.id, page], 'Unbound candidate page.')
    }
  }
  type State = { lineage: string; history: readonly SpaceHistory[] }
  const previous = new Map<string, State>()
  const prepared = new WeakMap<Request, Map<string, State>>()
  return {
    select(request, _, lookup) {
      const staged = new Map<string, State>()
      prepared.set(request, staged)
      return request.eyes.map((eye) => {
        const branches: Frontier[] = []
        const draws: Draw[] = [],
          needs: Demand[] = [],
          omitted: Choice['omitted'][number][] = [],
          history: SpaceHistory[] = []
        const hierarchy = { original: 0, visited: 0, represented: 0, aggregate: 0, occluded: 0 }
        const lineage = JSON.stringify([
          request.publication.world,
          request.publication.lineage,
          request.deviceGeneration,
        ])
        const last = previous.get(eye.id)
        for (const [i, d] of directories.entries()) {
          const source = request.publication.sources.find((s) => s.key === d.source.key)
          if (source?.revision !== d.source.revision || source.manifest !== d.source.manifest)
            fail('farOwnership', [d.owner], 'The directory belongs to another publication.')
          const page = (id: string) =>
            d.pages.get(id) ?? fail('farPage', [d.owner, id], 'No binding for this page.')
          const options: SpaceOptions = {
            ...d.visibility?.(request, eye),
            resident: (id) => !!lookup(page(id)),
            previous:
              eye.previous !== null && !eye.cut && last?.lineage === lineage
                ? last.history[i]
                : undefined,
          }
          const cut = choose(d.roots, eye, d.policy, options)
          if (d.gpuFrontier) branches.push(...frontier(d, eye, options, cut, page, draws.length))
          hierarchy.original += d.roots.reduce((sum, node) => sum + node.count, 0)
          hierarchy.visited += cut.visited
          hierarchy.occluded += cut.omitted.filter((o) => o.reason === 'occluded').length
          history.push(cut.history)
          for (const item of cut.draws) {
            const { candidate, node, error, status } = item
            hierarchy.represented += node.count
            if (!['original', 'trianglePage'].includes(candidate.form)) hierarchy.aggregate++
            draws.push({
              owner: d.owner,
              node: node.id,
              form: candidate.form,
              pages: candidate.pages.map(page),
              status,
              error,
              ref: {
                batch: Math.floor(draws.length / 65535),
                slot: draws.length % 65535,
                generation: source.revision,
              },
            })
          }
          for (const id of cut.needs) needs.push({ page: page(id), users: [eye.id], rank: 1 })
          for (const item of cut.omitted) omitted.push(item)
        }
        staged.set(eye.id, { lineage, history })
        return {
          view: eye.id,
          draws,
          needs,
          omitted,
          hierarchy,
          ...(branches.length && { frontier: branches }),
        }
      })
    },
    accepted(request, view) {
      const state = prepared.get(request)?.get(view)
      if (state) previous.set(view, state)
    },
  }
}
