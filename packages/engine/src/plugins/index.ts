/**
 * Package features with declared dependencies and permissions so that a project can select them.
 * @module
 */
import { checkTree, freeze } from '../declarations.js'
import { EngineFault, attempt, issue, type EngineIssue } from '../result.js'
import { enforce } from './access.js'
import { library } from '../composition/library.js'
import type { Part } from '../composition/dsl.js'
import {
  pluginSchema,
  pluginLockSchema,
  fragmentSchema,
  type Requirement,
  type Plugin,
} from './schema.js'
export * from './schema.js'

type Request = { root: number; chain: string[]; indices: number[] }
type Linked = { plugin: Plugin; request: Request }
const key = (r: Requirement) => r.id + '@' + r.version
const reasons = {
  'plugin.missing': '이 플러그인이 등록되어 있지 않습니다.',
  'plugin.version': '요청한 버전이 등록되어 있지 않습니다.',
  'plugin.conflict': '같은 플러그인의 두 버전을 함께 선택할 수 없습니다.',
  'plugin.requested': '이 요청에서 사용 버전을 처음 지정했습니다.',
  'plugin.cycle': '의존 경로가 다시 같은 플러그인으로 이어집니다.',
  'plugin.ambiguous': '한 기능을 둘 이상의 플러그인이 제공합니다.',
  'plugin.provider': '이 요청에서 같은 기능을 먼저 제공했습니다.',
  'plugin.limit': '한 구성에 플러그인을 256개까지 선택할 수 있습니다.',
}
function diagnostic(
  code: keyof typeof reasons,
  request: Request,
  context: Record<string, string | number>,
  cause?: EngineIssue,
) {
  const { root, chain, indices } = request
  return issue(code, {
    phase: 'compile',
    path: ['requires', root],
    context: { ...context, chain, indices },
    message: [reasons[code], context.use, chain.join(' → ')].filter(Boolean).join(' '),
    ...(cause && { cause }),
  })
}

/** Resolve dependencies before exposing a feature library. Declaration order
 * determines sibling order, while the order of installed releases is immaterial. */
export function registry(...members: Part<Plugin>[]) {
  const installed = new Map<string, Plugin>()
  const known = new Set<string>()
  for (const [i, plugin] of members.flat().entries()) {
    const id = key(plugin.manifest)
    if (installed.has(id))
      throw new EngineFault(
        issue('plugin.duplicate', { phase: 'compile', path: ['plugins', i], context: { id } }),
      )
    installed.set(id, plugin)
    known.add(plugin.manifest.id)
  }
  const packages = Object.freeze(
    [...installed.values()]
      .map((p) => p.manifest)
      .sort((a, b) => (a.id === b.id ? a.version - b.version : a.id < b.id ? -1 : 1)),
  )
  function search(text = '') {
    const terms = text.trim().toLowerCase().split(/\s+/)
    return packages.filter((item) => {
      const haystack = [
        item.id,
        ...item.provides.flatMap((f) => [
          f.use,
          f.input.description,
          ...f.reads,
          ...f.writes,
          ...f.emits,
          ...f.raises,
        ]),
      ]
        .join(' ')
        .toLowerCase()
      return terms.every((term) => haystack.includes(term))
    })
  }

  function link(document: unknown) {
    checkTree(document)
    const ir = freeze(pluginSchema.parse(document))
    const selected = new Map<string, Linked>()
    const pending = new Set<string>()
    const order: Linked[] = []
    function visit(requirement: Requirement, request: Request) {
      const { id, version } = requirement
      const previous = selected.get(id)
      if (previous) {
        const pin = previous.plugin.manifest.version
        if (pin === version && !pending.has(id)) return
        const first = diagnostic('plugin.requested', previous.request, { id, version: pin })
        throw new EngineFault(
          diagnostic(
            pin !== version ? 'plugin.conflict' : 'plugin.cycle',
            request,
            { id, version },
            first,
          ),
        )
      }
      const plugin = installed.get(key(requirement))
      if (!plugin)
        throw new EngineFault(
          diagnostic(known.has(id) ? 'plugin.version' : 'plugin.missing', request, { id, version }),
        )
      if (selected.size >= 256)
        throw new EngineFault(diagnostic('plugin.limit', request, { id, version }))
      const linked = { plugin, request }
      selected.set(id, linked)
      pending.add(id)
      for (const [i, dependency] of plugin.manifest.requires.entries())
        visit(dependency, {
          root: request.root,
          chain: [...request.chain, key(dependency)],
          indices: [...request.indices, i],
        })
      pending.delete(id)
      order.push(linked)
    }
    for (const [root, item] of ir.requires.entries())
      visit(item, { root, chain: [key(item)], indices: [] })

    const exports = new Map<string, Request>()
    const features: Record<string, Plugin['registrations'][number]['feature']> = Object.create(null)
    for (const { plugin, request } of order) {
      for (const { contract, feature } of plugin.registrations) {
        const { use } = contract
        const previous = exports.get(use)
        if (previous)
          throw new EngineFault(
            diagnostic(
              'plugin.ambiguous',
              request,
              { use },
              diagnostic('plugin.provider', previous, { use }),
            ),
          )
        exports.set(use, request)
        features[use] = enforce(plugin, contract, feature)
      }
    }
    if (!exports.size)
      throw new EngineFault(issue('plugin.empty', { phase: 'compile', path: ['requires'] }))
    const lock = freeze(
      pluginLockSchema.parse({
        kind: 'plugin.lock',
        version: 1,
        packages: order.map(
          ({
            plugin: {
              manifest: { id, version },
            },
          }) => ({ id, version }),
        ),
      }),
    )
    return Object.freeze({ ir, lock, features: library(features) })
  }
  let output: ReturnType<typeof fragmentSchema.toJSONSchema> | undefined
  return Object.freeze({
    search,
    catalog: () =>
      Object.freeze({
        packages,
        output: (output ??= freeze(fragmentSchema.toJSONSchema({ io: 'input' }))),
      }),
    link,
    resolve: (doc: unknown) => attempt(() => link(doc), 'compile', 'plugin.invalid'),
  })
}
export const registryResult = (...plugins: Part<Plugin>[]) =>
  attempt(() => registry(...plugins), 'compile', 'plugin.invalid')
