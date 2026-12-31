import { attempt, EngineFault, type EngineIssue } from '../../engine'
import { farDrawHost } from '../draw'
import { fail } from '../../ir/fault'
import { same, freeze } from '../../ir/data'
import { sceneVersion } from '../../scene/changes'
import type { GroupHooks, SubmissionReceipt } from '../../integration/group'
import type { RenderWorld } from '../../scene/types'
import type { Linked } from '../types'
import { acceptedByGroup, stagedBy } from './binding'
import { integer, pageStore } from './pages'
import type {
  Choice,
  Eye,
  FarLimits,
  FarRead,
  FarReport,
  Lease,
  Provider,
  Request,
  Session,
  SessionOptions,
} from './types'

export type * from './types'
export { farDepthProof } from './depth'
export { farHierarchy, type FarDirectory } from './hierarchy'
export { farLimits, farPageDigest } from './pages'

type Active = {
  lease: Lease
  world: RenderWorld
  colors: readonly Eye[]
  received: Map<string | null, SubmissionReceipt>
  last: number
  adopt(seq: number): void
  release(): void
}
const wrong = (field: string): never =>
  fail(
    'farReceipt',
    ['display', field],
    'The active selection and this display do not match.',
    {},
    'runtime',
  )
const badSource = (key: string): never =>
  fail('farOwnership', ['publication', key], 'Invalid or missing source version.', {}, 'runtime')
const live = (eye: Eye) => eye.kind === 'main' || eye.kind === 'aux'
const requireChoice = (choices: readonly Choice[], view: string) =>
  choices.find((c) => c.view === view) ?? wrong('view')
function checkEyes(request: Request, previous: (view: string) => number | null) {
  const ids = new Set<string>()
  for (const eye of request.eyes) {
    if (!eye.id || ids.has(eye.id) || eye.size.length !== 2 || eye.size.some((n) => !integer(n) || !n))
      wrong('eyes')
    ids.add(eye.id)
    if (live(eye) && previous(eye.id) !== eye.previous) wrong('previous')
  }
  const colors = request.eyes.filter(live)
  if (!colors.length) wrong('eyes')
  return colors
}
function checkChoices(request: Request, choices: readonly Choice[]) {
  if (choices.length !== request.eyes.length) wrong('choices')
  for (const eye of request.eyes) {
    const choice = requireChoice(choices, eye.id)
    const seen = new Set<string>()
    for (const { ref, owner, node, error } of choice.draws) {
      const key = JSON.stringify([owner, node])
      if (
        !owner ||
        !node ||
        seen.has(key) ||
        !integer(ref.batch) ||
        !integer(ref.slot) ||
        ref.slot >= 65535 ||
        !integer(ref.generation) ||
        error.some((n) => !Number.isFinite(n) || n < 0)
      )
        fail('farOwnership', ['draws', eye.id, node], 'Invalid reference or duplicate owner.')
      seen.add(key)
    }
    for (const d of choice.needs)
      if (!Number.isFinite(d.rank) || d.rank < 0 || !d.users.includes(eye.id))
        fail('farPage', ['needs', eye.id], 'Invalid demand.')
  }
}
export function createFarSession(
  plan: Linked,
  providers: readonly Provider[],
  limits: FarLimits,
  options: SessionOptions = {},
) {
  return attempt<Session>(() => {
    if (plan.far?.version !== 1) fail('farLink', ['plan'], 'A linked v3 plan is required.')
    if (!options.select && plan.far.requiredSources.some((s) => s.kind !== 'samples'))
      fail('farOwnership', ['select'], 'A spatial source needs a selection policy.')
    const pages = pageStore(Object.freeze({ ...limits }), options)
    for (const p of providers) pages.add(p)
    for (const source of plan.far.requiredSources)
      if (!pages.sources.has(source.key)) badSource(source.key)
    const reports = new Map<string, FarReport>()
    const priority = new Set<string>()
    const pageKey = (p: import('./types').Page) =>
      JSON.stringify([p.source.key, p.source.revision, p.part, p.address, p.digest])
    const pending = new Set<Active>()
    const accepted = new WeakMap<SubmissionReceipt, number>()
    const previous = (view: string) => reports.get(view)?.submission ?? null
    let current: Active | undefined, generation: number | undefined, quarantined: Active | undefined
    let seq = -1,
      issue = 0,
      lastSubmission = -1,
      retired = -1,
      adoptions = 0,
      closed = false
    let lastFailure: EngineIssue | undefined
    const active = () => current ?? wrong('lease')
    const release = (a: Active) => {
      a.release()
      pending.delete(a)
    }
    const finish = (a: Active) => {
      if (a.last <= retired) release(a)
      else pending.add(a)
      current = undefined
    }
    const read: FarRead = (ctx) => {
      const { lease, world } = active()
      const id = ctx.display ?? wrong('display')
      const { request, choices } = lease
      const eye = request.eyes.find((e) => e.id === id.view && live(e)) ?? wrong('view')
      if (
        id.sequence !== request.seq ||
        id.lease !== lease.id ||
        ctx.plan.hash !== lease.planHash ||
        ctx.world !== world ||
        !same(ctx.camera, eye.camera) ||
        !same(ctx.renderSize, eye.size) ||
        !same(ctx.outputSize, eye.size) ||
        ctx.time !== request.time ||
        (ctx.delta !== request.delta && !(eye.cut && ctx.delta === 0))
      )
        wrong('inputs')
      return {
        lease,
        choice: requireChoice(choices, id.view),
        lookup: pages.lookup,
        requireOutput: pages.validate,
        feedback(list) {
          for (const p of list) if (priority.size < 65536) priority.add(pageKey(p))
        },
      }
    }
    const adopt: Session['adopt'] = (id, r) =>
      attempt(() => {
        if (accepted.get(r) === id) return
        const a = active()
        if (
          acceptedByGroup.get(r) !== hooks ||
          a.lease.id !== id ||
          a.lease.request.seq !== r.sequence ||
          r.deviceGeneration !== generation ||
          r.planHash !== plan.hash ||
          a.received.has(r.view) ||
          !integer(r.submission) ||
          r.submission <= Math.max(lastSubmission, retired) ||
          r.owner !== r.view
        )
          wrong('receipt')
        if (r.view !== null) {
          const eye = a.colors.find((e) => e.id === r.view) ?? wrong('view')
          if (!same(r.size, eye.size) || r.scale[0] !== r.scale[1] || r.cut !== eye.cut) wrong('view')
          const selection = requireChoice(a.lease.choices, r.view)
          reports.set(
            r.view,
            freeze({
              publication: a.lease.request.publication,
              sequence: r.sequence,
              view: r.view,
              deviceGeneration: r.deviceGeneration,
              submission: r.submission,
              selection,
              counts: {
                ...selection.hierarchy,
                draws: selection.draws.length,
                pages: new Set(
                  selection.draws.flatMap((d) =>
                    d.pages.map((p) =>
                      JSON.stringify([p.source.key, p.source.revision, p.part, p.address, p.bake]),
                    ),
                  ),
                ).size,
                requests: selection.needs.length,
                omitted: selection.omitted.length,
                directVisible: null,
              },
              bytes: pages.stats(),
              fallback: selection.draws.filter((d) => d.status !== 'exact').map((d) => d.node),
              violations: selection.draws.filter((d) => d.status === 'overLimit').map((d) => d.node),
            }),
          )
        }
        accepted.set(r, id)
        adoptions++
        a.received.set(r.view, r)
        lastSubmission = a.last = r.submission
        a.adopt(r.sequence)
        if (a.colors.every((e) => a.received.has(e.id))) finish(a)
        if (r.view !== null) options.accepted?.(a.lease.request, r.view)
      })
    const hooks: GroupHooks = Object.freeze({
      onAccepted(id: number, r: SubmissionReceipt) {
        const result = adopt(id, r)
        if (!result.ok) {
          lastFailure = result.error
          throw new EngineFault(result.error)
        }
      },
    })
    const module = (options.module ?? farDrawHost(() => []))(read)
    let device: import('../../device/types').Device | undefined
    const dispose = () => {
      if (current) finish(current)
      closed = true
      pages.close()
    }
    return {
      module: {
        ...module,
        far: {
          residency: options.residency?.owner,
          validate(ctx, g, cut) {
            pages.validate()
            const { lease } = read(ctx)
            if (device && device !== ctx.device) wrong('device')
            const id = ctx.display!
            const group = stagedBy.get(id)
            const a = active()
            if (
              g !== lease.deviceGeneration ||
              group?.hooks !== hooks ||
              group.views.length !== a.colors.length ||
              a.colors.some((e) => !group.views.includes(e.id)) ||
              a.received.has(id.view) ||
              a.colors.find((e) => e.id === id.view)?.cut !== cut
            )
              wrong('participants')
            device = ctx.device
          },
          lost() {
            options.residency?.owner.lose()
            dispose()
            for (const a of pending) release(a)
            quarantined = undefined
            reports.clear()
          },
          forget(view) {
            reports.delete(view)
          },
          limits(existing) {
            const result = pages.remaining()
            if (existing)
              for (const key of ['totalBytes', 'cacheBytes', 'workBytes'] as const)
                result[key] = Math.min(result[key], existing[key])
            return result
          },
          report(view, submission) {
            const found = reports.get(view)
            return found?.submission === submission ? found : undefined
          },
        },
      },
      read,
      hooks,
      previous,
      flush: pages.flush,
      adopt,
      dispose,
      stats: () => ({
        ...pages.stats(),
        accepted: adoptions,
        retired,
        held: pending.size + Number(!!current),
        ...(lastFailure && { lastFailure }),
      }),
      replace(provider) {
        return attempt(() => {
          if (current || closed || quarantined) wrong('replace')
          pages.add(provider, true)
        })
      },
      prepare(input, world) {
        return attempt(() => {
          if (
            closed ||
            current ||
            quarantined ||
            !integer(input.seq) ||
            input.seq <= seq ||
            !integer(input.deviceGeneration) ||
            !Number.isFinite(input.time) ||
            !Number.isFinite(input.delta) ||
            input.delta < 0 ||
            (generation !== undefined && generation !== input.deviceGeneration)
          )
            wrong('prepare')
          const request = freeze(structuredClone(input))
          const { publication: p } = request
          const stamp = sceneVersion(world)?.publication
          if (
            !p.lineage ||
            !p.snapshot ||
            p.world !== world.id ||
            !integer(p.stamp.revision) ||
            (stamp && !same(p.stamp, stamp)) ||
            p.sources.length !== pages.sources.size ||
            new Set(p.sources.map((s) => s.key)).size !== p.sources.length
          )
            badSource('world')
          for (const s of p.sources) if (!same(pages.sources.get(s.key)?.source, s)) badSource(s.key)
          const colors = checkEyes(request, previous)
          generation = request.deviceGeneration
          const physical = options.residency
          if (
            physical &&
            (physical.grant.scope !== p.stamp.scope.id ||
              physical.grant.generation !== p.stamp.scope.generation ||
              physical.at !== p.stamp.at)
          )
            wrong('authority')
          pages.begin(request.seq)
          if ([...pages.sources.values()].some((s) => s.roots.some((p) => !pages.lookup(p)))) {
            pages.schedule([])
            fail('farCoverage', ['roots'], 'Awaiting verified roots.', {}, 'runtime')
          }
          const choices: readonly Choice[] = freeze(
            structuredClone(
              options.select?.(request, world, pages.lookup) ??
                request.eyes.map((e) => ({ view: e.id, draws: [], omitted: [], needs: [] })),
            ),
          )
          checkChoices(request, choices)
          if (physical) {
            const outputs: Record<import('../types').Form, import('./types').Part> = {
              original: 'mesh',
              trianglePage: 'mesh',
              voxel: 'brick',
              proxy: 'proxy',
              impostor: 'views',
              ring: 'height',
            }
            for (const choice of choices) {
              const expanded = choice.frontier?.flatMap((b) => [b.parent, ...b.children]) ?? []
              for (const draw of [...choice.draws, ...expanded]) {
                if (!physical.grant.fields.includes(outputs[draw.form])) wrong('authority')
              }
            }
          }
          const reserve = options.reserve?.(request, choices) ?? { hostBytes: 0, workBytes: 0 }
          if (!integer(reserve.hostBytes) || !integer(reserve.workBytes)) wrong('reservation')
          const free = pages.reserve(reserve.hostBytes, reserve.workBytes)
          try {
            const token = pages.pin(
              choices.flatMap((c) => [
                ...c.draws.flatMap((d) => d.pages),
                ...(c.frontier ?? []).flatMap((b) => [
                  ...b.parent.pages,
                  ...b.children.flatMap((d) => d.pages),
                ]),
              ]),
            )
            try {
              pages.schedule(
                choices
                  .flatMap((c) => c.needs)
                  .map((d) => (priority.has(pageKey(d.page)) ? { ...d, rank: 0 } : d)),
              )
              priority.clear()
            } catch (e) {
              token.release()
              throw e
            }
            const lease: Lease = Object.freeze({
              id: ++issue,
              request,
              choices,
              deviceGeneration: generation,
              planHash: plan.hash,
            })
            current = {
              lease,
              world,
              colors,
              last: -1,
              received: new Map(),
              adopt: token.adopt,
              release() {
                token.release()
                free()
              },
            }
            seq = request.seq
            return lease
          } catch (e) {
            free()
            throw e
          }
        })
      },
      abort(id, reason) {
        if (reason === 'lost') {
          options.residency?.owner.lose()
          dispose()
          for (const a of pending) release(a)
          quarantined = undefined
          reports.clear()
        } else if (current?.lease.id === id) {
          if (reason === 'unknown') {
            quarantined = current
            pending.add(current)
            current = undefined
          } else finish(current)
        }
      },
      async complete() {
        const last = lastSubmission,
          held = quarantined
        // A failed first preflight cannot have reached the device.
        if (!device)
          return attempt(() => {
            if (held && quarantined === held) {
              quarantined = undefined
              release(held)
            }
          })
        try {
          const completion = device.idle()
          if (!completion || typeof completion.then !== 'function')
            fail(
              'farCoverage',
              ['completion'],
              'The device did not supply completion evidence.',
              {},
              'runtime',
            )
          await completion
        } catch (error) {
          return attempt(
            () => {
              throw error
            },
            'effect',
            'render.deviceLost',
          )
        }
        return attempt(() => {
          retired = Math.max(retired, last)
          if (held && quarantined === held) {
            for (const e of held.colors) if (!held.received.has(e.id)) reports.delete(e.id)
            quarantined = undefined
          }
          for (const a of pending) if (a !== quarantined && a.last <= retired) release(a)
        })
      },
      retire(g, submission) {
        return attempt(() => {
          if (
            g !== generation ||
            !integer(submission) ||
            submission < retired ||
            submission > lastSubmission
          )
            wrong('retire')
          retired = submission
          for (const a of pending) if (a !== quarantined && a.last <= retired) release(a)
        })
      },
    }
  })
}
