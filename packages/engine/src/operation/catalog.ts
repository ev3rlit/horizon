// Only the build and authoring side imports complete registrations.
import { standardAlgebra } from '../composition/algebra.js'
import { standardIds } from '../composition/algebra-ids.js'
import type { Value } from '../composition/record-language.js'
import type { RecordOptions } from '../composition/record-plan.js'
import { isNode, mapChildren } from '../composition/record-tree.js'
import { type Result, type SourcePath, ok } from '../result.js'
import { kernelGroups, kernels } from './kernels.js'
import { reservedKernels } from './kernel-ids.js'
import type { Declaration, Normal } from './normal.js'
import { compileWith, type CompileOptions, type Plan } from './plan.js'

export type LinkedSite = {
  family: 'call' | 'port' | 'direct'
  id: string
  version: number
  path: SourcePath
  document: SourcePath
  calls: SourcePath[]
  host: boolean
}

function registrations() {
  const calls = Object.entries(standardIds).flatMap(([group, entries]) =>
    Object.entries(entries).map(([name, id]) => {
      const operation = standardAlgebra.resolve(id)
      if (!operation) throw Error('Missing standard operation ' + id)
      return { family: 'call' as const, id, version: operation.version, group, name }
    }),
  )
  const ports = Object.entries(kernelGroups).flatMap(([group, entries]) =>
    Object.keys(entries).map((id) => ({
      family: 'port' as const,
      id,
      version: 1,
      group,
      name: group + 'Ports',
    })),
  )
  if (
    calls.length !== standardAlgebra.operations.length ||
    ports.length !== reservedKernels.size ||
    ports.length !== Object.keys(kernels).length ||
    ports.some(({ id }) => kernels[id].kind !== 'query' || reservedKernels.get(id) !== kernels[id].arity)
  )
    throw Error('Built-in provider identities must match the registered implementations')
  return Object.freeze([...calls, ...ports].map((entry) => Object.freeze(entry)))
}

export const builtins = registrations()

/** Track only schema children. In particular an operation name in an options
 * object or a field label cannot become a dependency. */
function trace(normal: Normal, sites: LinkedSite[]): NonNullable<RecordOptions['linked']> {
  const documents = new Map<object, SourcePath>()
  function index(node: Value, path: SourcePath) {
    if (!isNode(node)) return
    documents.set(node, path)
    mapChildren(node, (child, at) => {
      index(child, [...path, ...at])
      return child
    })
  }
  index(normal.document.value, ['value'])
  for (const [name, value] of Object.entries(normal.document.views)) index(value, ['views', name])
  return (node, binding) => {
    const document = documents.get(node)
    if (!document) return
    const family = 'kind' in node ? 'call' : binding ? 'port' : 'direct'
    const id =
      'kind' in node
        ? node.id
        : 'op' in node
          ? node.op
          : 'select' in node
            ? node.select
            : Object.keys(node)[0]
    const version = 'kind' in node ? node.version : 1
    const host =
      family === 'call'
        ? binding !== standardAlgebra.resolve(id)
        : family === 'port' && (!Object.hasOwn(kernels, id) || binding !== kernels[id])
    const origin = normal.origins.get(node) ?? document
    const uses = document[0] === 'views' && normal.uses[String(document[1])]
    const paths = uses ? uses.map((use) => [...use, ...document.slice(2)]) : [origin]
    for (const source of paths) {
      const { path, calls } = normal.expanded?.get(JSON.stringify(source)) ?? { path: source, calls: [] }
      sites.push({ family, id, version, path, document, calls, host })
    }
  }
}

/** Link once. Inspecting a plan must not open a port, validate an input or
 * call explain(), which could materialize additional lazy indexes. */
export function inspectOperation(
  source: unknown,
  options: CompileOptions = {},
): Result<{ plan: Plan; sites: LinkedSite[] }> {
  const sites: LinkedSite[] = []
  const result = compileWith(
    source as Declaration,
    options,
    { algebra: standardAlgebra, ports: kernels },
    (normal) => trace(normal, sites),
  )
  return result.ok ? ok({ plan: result.value, sites }) : result
}
