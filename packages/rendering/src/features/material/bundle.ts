import { canonical, freeze, same } from '../../ir/data'
import { fault } from '../../ir/fault'
import { hashText } from '../../shader/hash'
import { createMaterialGraph, type MaterialGraphFile, type MaterialGraphConfig } from './graph'
import type { MaterialDefinition } from './source'
import { materialSignature } from './variants'

type Host = Pick<MaterialGraphConfig, 'functions' | 'palette'> & {
  environment: Readonly<Record<string, string>>
  validate?: (file: MaterialGraphFile) => void
}
const digest = (value: unknown) => hashText(canonical(value))
const reject = (message: string, ...path: string[]): never => {
  throw fault('material.bundle', path, message)
}
export type MaterialBundle = Readonly<{
  kind: 'material.bundle'
  version: 1
  graph: MaterialGraphFile
  digest: string
  definitions: readonly { use: string; digest: string; requires: readonly string[] }[]
  host: readonly { use: string; revision: string }[]
}>

/** Follow authored dependencies, including intermediate calls retained for editing.
 * Only selected functions enter the portable package. No host code is serialized. */
export function packMaterialGraph(input: MaterialGraphFile, host: Host): MaterialBundle {
  const byName = new Map<string, MaterialDefinition>()
  for (const def of input.definitions) {
    if (Object.hasOwn(host.functions, def.use) || Object.hasOwn(host.environment, def.use))
      reject('Host name conflict', def.use)
    const prior = byName.get(def.use)
    if (prior && !same(prior, def)) reject('Conflicting definition', def.use)
    byName.set(def.use, def)
  }
  const required = new Map<string, string>()
  const ordered: MaterialDefinition[] = []
  const pins: MaterialBundle['definitions'][number][] = []
  const visited = new Set<string>()
  const uses = (body: unknown) =>
    [...new Set((body as { compose: { use: string }[] }).compose.map((call) => call.use))].sort()
  function visit(use: string, parents: string[]) {
    if (visited.has(use)) return
    const def = byName.get(use)
    if (!def) {
      if (!Object.hasOwn(host.functions, use)) reject('Missing function', ...parents, use)
      required.set(use, host.functions[use].revision)
      return
    }
    if (parents.includes(use) || parents.length >= 16)
      reject('Dependency cycle or maximum depth', ...parents, use)
    const requires = uses(def.body)
    for (const child of requires) visit(child, [...parents, use])
    visited.add(use)
    ordered.push(def)
    pins.push({ use, digest: digest(def), requires })
  }
  for (const call of input.source.program.compose) {
    if (!Object.hasOwn(host.environment, call.use)) reject('Unknown environment', call.use)
    required.set(call.use, host.environment[call.use])
    if (call.use === 'finish@1') {
      if (call.options.id !== input.finish) reject('Expected a single selected finish', input.finish)
      for (const use of uses(call.options.body)) visit(use, [])
    }
  }
  for (const def of ordered)
    materialSignature({ functions: host.functions, definitions: ordered }, def.use)
  const graph = createMaterialGraph({ ...host, source: { ...input, definitions: ordered } })
  const state = graph.read()
  if (!state.valid || state.lastGoodDigest !== state.digest)
    reject('Cannot publish an invalid draft', state.finish)
  if (state.catalog?.extentM === null) reject('Unverified physical extent', state.finish, 'extentM')
  host.validate?.(graph.save())
  const bundle = {
    kind: 'material.bundle' as const,
    version: 1 as const,
    graph: graph.save(),
    definitions: pins,
    host: [...required.keys()].sort().map((use) => ({ use, revision: required.get(use)! })),
  }
  return freeze({ ...bundle, digest: digest(bundle) })
}

/** Rebuild the dependency closure from the actual calls and reject stale or substituted packages. */
export function restoreMaterialGraph(bundle: MaterialBundle, host: Host, expectedDigest: string) {
  if (bundle.digest !== expectedDigest) reject('Bundle revision changed', bundle.digest)
  const verified = packMaterialGraph(bundle.graph, host)
  if (!same(verified, bundle)) reject('Dependency or graph revision changed', bundle.graph.finish)
  return createMaterialGraph({ ...host, source: verified.graph })
}

/** Consent is scoped to a particular snapshot, output and fixed set of inputs. */
export function materialExportLoss(
  graphDigest: string,
  target: string,
  resolution: number,
  inputs: Readonly<Record<string, number>>,
  response: readonly string[],
  output = '',
  height = resolution,
) {
  const losses = [
    'editable-graph',
    'seed',
    ...Object.keys(inputs)
      .sort()
      .map((k) => 'input:' + k),
    ...response.filter((r) => r !== 'surface').map((r) => 'response:' + r),
  ]
  if (['png', 'exr', 'ktx2'].includes(target)) losses.push('non-color-channels')
  if (target === 'glb')
    losses.push(
      'chart:calls→triangles',
      'chart:history→none',
      'chart:selection→none',
      'chart:polygons→triangles',
      'chart:corners→vertex attributes',
      'pattern→texture',
      'height→normal',
      'wetness→fixed-pbr',
      'precision→RGBA8',
    )
  const plan = {
    graphDigest,
    target,
    resolution,
    height,
    inputs,
    output,
    losses,
    replacement: 'fixed-sample',
  }
  return { ...plan, approval: digest(plan) }
}
