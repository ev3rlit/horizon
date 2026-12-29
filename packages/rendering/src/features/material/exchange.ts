import { issue, type EngineIssue, type Result } from '../../engine'
import { canonical, freeze } from '../../ir/data'
import { fault } from '../../ir/fault'
import type { Document, Plan } from '../../ir/types'
import { parseSource } from '../../ir/source'
import { hashText, linkProgram } from '../../shader'
import type { MaterialSampleSet } from './research-samples'

export * from './exchange-map'
export * from './exchange-static'
export * from './exchange-materialx'

export type MaterialToolRequest = Readonly<{
  definitions?: readonly import('./source').MaterialDefinition[]
  inputs?: Readonly<Record<string, number>>
  action:
    'inspect' | 'edit' | 'compile' | 'render' | 'bake' | 'benchmark' | 'profile' | 'optimize' | 'export'
  source: unknown
  finish: string
  call: readonly string[]
  field?: string
  value?: unknown
  resolution?: number
  extentM?: readonly [number, number]
  /** Exact acknowledged static-export plan for this revision and output. */
  acceptLoss?: string
  output?: string
  expectedDigest?: string
  reference?: MaterialSampleSet
  format?:
    'png' | 'exr' | 'ktx2' | 'json' | 'yaml' | 'typescript' | 'materialx' | 'wgsl' | 'glsl' | 'glb'
  signal?: AbortSignal
}>
export type MaterialCallInfo = Readonly<{
  as: string
  use: string
  options: Readonly<Record<string, unknown>>
  path: readonly (string | number)[]
  inputs: readonly string[]
  affects: readonly string[]
}>
export type MaterialSourceInfo = Readonly<{
  document: string
  finishes: readonly string[]
  digest: string
  calls: readonly MaterialCallInfo[]
  selected?: MaterialCallInfo
}>
export type MaterialToolReport = Readonly<{
  evaluation?: ReturnType<ReturnType<typeof import('./graph-evaluation').createGraphEvaluator>['status']>
  digest: string
  source?: unknown
  calls?: readonly MaterialCallInfo[]
  preview?: { width: number; height: number; rgba: readonly number[] }
  renderDocument?: Document
  bytes?: Uint8Array
  planes?: readonly ArrayLike<number>[]
  [key: string]: unknown
}>
/** The project supplies the registered functions. The host owns all file and device access. */
export type MaterialTool = (request: MaterialToolRequest) => Promise<Result<MaterialToolReport>>

function object(item: unknown): item is Record<string, unknown> {
  return item !== null && typeof item === 'object' && !Array.isArray(item)
}
function inputs(value: unknown): string[] {
  if (!object(value) && !Array.isArray(value)) return []
  if (object(value) && typeof value.ref === 'string') return [value.ref]
  return Object.values(value).flatMap(inputs)
}
function body(value: unknown, path: (string | number)[]): MaterialCallInfo[] {
  if (
    !object(value) ||
    value.version !== 1 ||
    !Array.isArray(value.compose) ||
    value.compose.length > 1024
  )
    throw fault('materialBody', path, 'Expected a versioned composition.')
  const ids = new Set<string>()
  const calls = value.compose.map((entry, index) => {
    const site = [...path, 'compose', index]
    if (
      !object(entry) ||
      typeof entry.use !== 'string' ||
      !object(entry.options) ||
      typeof entry.options.as !== 'string'
    )
      throw fault('materialCall', site, 'Expected a named material call.')
    const name = entry.options.as
    if (!name || ids.has(name))
      throw fault('materialCall', [...site, 'options', 'as'], 'Expected a unique name.', { name })
    ids.add(name)
    return {
      as: name,
      use: entry.use,
      options: entry.options,
      path: site,
      inputs: [...new Set(inputs(entry.options))],
    }
  })
  const downstream = new Map<string, Set<string>>()
  for (const call of calls.toReversed()) {
    const affected = downstream.get(call.as) ?? new Set<string>()
    for (const name of call.inputs) {
      const users = downstream.get(name) ?? new Set<string>()
      users.add(call.as)
      for (const user of affected) users.add(user)
      downstream.set(name, users)
    }
  }
  return calls.map((call) => ({ ...call, affects: [...(downstream.get(call.as) ?? [])] }))
}

/** Resolve stable authored names back to this revision's numeric paths. */
export function materialSourceInfo(
  source: unknown,
  finish: string,
  call: readonly string[] = [],
): MaterialSourceInfo {
  const doc = parseSource(source)
  const found = doc.program.compose.flatMap((step, i) =>
    step.use === 'finish@1' && step.options.id === finish ? [i] : [],
  )
  if (found.length !== 1)
    throw fault('materialFinish', ['program', 'compose'], 'Expected exactly one matching finish.', {
      finish,
    })
  const index = found[0]
  let calls = body(doc.program.compose[index].options.body, [
    'program',
    'compose',
    index,
    'options',
    'body',
  ])
  let selected: MaterialCallInfo | undefined
  for (const [i, name] of call.entries()) {
    if (selected) calls = body(selected.options.body, [...selected.path, 'options', 'body'])
    selected = calls.find((c) => c.as === name)
    if (!selected)
      throw fault('materialSelection', ['call', i], 'The selected call does not belong to this body.', {
        name,
      })
  }
  return freeze({
    document: doc.id,
    finishes: doc.program.compose.flatMap(({ use, options }) =>
      use === 'finish@1' && typeof options.id === 'string' ? [options.id] : [],
    ),
    digest: hashText(canonical(doc)),
    calls,
    ...(selected && { selected }),
  })
}

/** Propose one replacement without changing its input. Recompile the result with the project library before publishing. */
export function editMaterialSource(request: MaterialToolRequest) {
  const info = materialSourceInfo(request.source, request.finish, request.call)
  if (request.expectedDigest !== undefined && request.expectedDigest !== info.digest)
    throw fault('materialStale', ['expectedDigest'], 'Selection belongs to a different revision.', {
      current: info.digest,
    })
  const { field, value } = request
  const { selected } = info
  if (
    !selected ||
    !field ||
    ['as', 'body', 'id', '__proto__', 'constructor', 'prototype'].includes(field) ||
    !Object.hasOwn(selected.options, field) ||
    value === undefined
  )
    throw fault('materialArgument', ['field'], 'Choose an existing argument of the selected call.', {
      field,
    })
  const source = structuredClone(
    typeof request.source === 'string' ? JSON.parse(request.source) : request.source,
  )
  let options = source
  for (const key of [...selected.path, 'options']) options = options[key]
  const before = options[field]
  options[field] = structuredClone(value)
  const next = materialSourceInfo(source, request.finish, request.call)
  return {
    ...next,
    source,
    previousDigest: info.digest,
    before,
    after: options[field],
    path: [...selected.path, 'options', field],
    losses: [],
  }
}

/** Project a local expansion fault onto the source file without discarding the registered call's cause. */
export function locateMaterialError(error: EngineIssue): EngineIssue {
  if (error.code !== 'feature.expand' || error.context.use !== 'finish@1' || error.path[0] !== 'program')
    return error
  for (let cause = error.cause; cause; cause = cause.cause) {
    if (cause.path[0] === 'body' || cause.path[0] === 'out')
      return issue(error.code, {
        ...error,
        path: [...error.path, ...cause.path],
        message: cause.message ?? error.message,
      })
  }
  return error
}

/** Link the same material program as the display path. GLSL writes a fragment and supplies the
 * matching vertex stage in its receipt, together with the combined sampler mapping. */
export function exportMaterialShader(
  plan: Plan,
  finish: string,
  language: 'wgsl' | 'glsl',
  pass?: string,
) {
  for (const planned of plan.passes) {
    if (planned.pass.type !== 'raster' || (pass !== undefined && planned.pass.id !== pass)) continue
    const index = planned.programs.findIndex((p) => p.material === finish)
    if (index === -1) continue
    const program = linkProgram(planned, index, plan, language)
    const metadata = {
      plan: plan.hash,
      key: program.key,
      pass: planned.pass.id,
      stages: program.stages,
      modules: program.modules,
      bindings: program.bindings,
    }
    const encode = (text: string) => new TextEncoder().encode(text)
    if (program.glsl)
      return {
        ...metadata,
        bytes: encode(program.glsl.fragment.code),
        vertex: program.glsl.vertex.code,
        samplers: program.glsl.samplers,
      }
    if (program.wgsl)
      return { ...metadata, bytes: encode(program.wgsl.source.code), entries: program.wgsl.entries }
  }
  throw fault('materialExportUnsupported', ['passes'], 'No matching raster program was found.', {
    finish,
    pass,
  })
}
