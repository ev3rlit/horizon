import { z } from 'zod'
import {
  errorCode,
  errorKind,
  errorPhase,
  errorSchema,
  parallelReport,
  readIssue,
  type EngineIssue,
} from './core.js'
import { readFile, passThrough } from './contracts.js'
import { references } from './core-references.js'
import { readDocument, source } from './input.js'
import { displayLocations, locationSchema, locationSummary } from './locations.js'
import { identifier } from './protocol.js'
import { operation, type Resource } from './registry.js'

const failure = z.strictObject({ ok: z.literal(false), error: errorSchema })
const envelope = failure.extend({
  protocolVersion: z.literal('1'),
  requestId: identifier.nullable(),
  observed: z.json().optional(),
  locations: z.array(locationSchema).optional(),
})
function problem(input: unknown) {
  if (input && typeof input === 'object' && 'ok' in input) {
    if ('protocolVersion' in input) {
      const { requestId, error, locations } = envelope.parse(input)
      return { requestId, error: readIssue(error), ...(locations && { locations }) }
    }
    return { error: readIssue(failure.parse(input).error) }
  }
  return { error: readIssue(input) }
}
const entry = z.strictObject({
  index: z.int(),
  parent: z.int().optional(),
  origin: z.enum(['root', 'cause', 'branch']),
  branch: z.int().optional(),
  code: errorCode,
  kind: errorKind,
  phase: errorPhase,
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string().optional(),
  context: z.record(z.string(), z.json()),
  branches: z.array(z.string()).optional(),
  references: (references?.report ?? z.never()).optional(),
})
type Origin = Pick<z.output<typeof entry>, 'origin' | 'branch' | 'parent'>

/** Flat parent references keep deeply nested parallel groups printable.
 * Only the engine interprets its packed branch metadata. */
export function diagnostics(issue: EngineIssue, limit = 4096) {
  const items: z.output<typeof entry>[] = []
  let truncated = false
  function visit(error: EngineIssue, relation: Origin) {
    if (items.length >= limit) {
      truncated = true
      return
    }
    const index = items.length
    const { code, kind, phase, path, message } = error
    const parallel = parallelReport(error)
    const context = { ...error.context }
    if (parallel) delete context.parallel
    const sites = code === 'composition.invalid' ? references?.read(error) : undefined
    if (sites) {
      delete context.references
      if (!sites.complete || sites.omitted) truncated = true
    }
    items.push({
      index,
      ...relation,
      code,
      kind,
      phase,
      path,
      context,
      ...(message !== undefined && { message }),
      ...(parallel && { branches: parallel.branches.map((b) => b.status) }),
      ...(sites && { references: sites }),
    })
    if (error.cause) visit(error.cause, { origin: 'cause', parent: index })
    parallel?.branches.forEach((b, branch) => {
      if (b.status === 'failed') visit(b.error, { origin: 'branch', parent: index, branch })
    })
  }
  visit(issue, { origin: 'root' })
  return { diagnostics: items, truncated }
}

export const errors: Resource = {
  kind: 'error',
  aliases: ['errors'],
  summary: 'Engine issues and failed command responses',
  schemas: {
    'source-location': locationSchema,
    ...(references && { 'reference-site': references.site, 'reference-report': references.report }),
  },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check a portable engine issue or extract it from a failure',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([errorSchema, z.strictObject({ valid: z.literal(true), code: z.string() })]),
      async run({ env }, args) {
        const { error } = problem(await readDocument(env, args))
        return args.passThrough ? error : { valid: true, code: error.code }
      },
    }),
    operation({
      ...readFile,
      verb: 'explain',
      summary: 'Explain broken references, causal chains and independent branch errors',
      args: z.strictObject(source),
      result: z.strictObject({
        requestId: identifier.nullable().optional(),
        diagnostics: z.array(entry),
        locations: z.array(locationSchema).optional(),
        truncated: z.boolean(),
        locationSummary: locationSummary.optional(),
      }),
      async run({ env }, args) {
        const { error, ...meta } = problem(await readDocument(env, args))
        const report = diagnostics(error)
        if (!('locations' in meta) || !meta.locations) return { ...meta, ...report }
        const { entries, ...summary } = displayLocations(meta.locations)
        return {
          ...meta,
          ...report,
          locations: entries,
          ...summary,
          truncated: report.truncated || !!summary.locationSummary,
        }
      },
    }),
  ],
}
