/** Build-time only. Neither the catalog nor a previous run names code to execute. */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { buildSync } from 'esbuild'
import { z } from 'zod'
import { canonical, compareKeys } from './canonical.js'
import { checkSchema, fingerprints, identity, observation, type Check, type Identity } from './check.js'
import { invalid } from './diagnostics.js'
import { hashContent } from './hash.js'

const manifest = 'scripts/api-example-cases.json'
const text = z.string().min(1)
const definition = z.strictObject({
  example: text,
  entry: text,
  adapter: text,
  project: text,
  config: z.array(text),
  profiles: z.array(text),
  aliases: z.record(text, text).optional(),
  checks: z.array(
    z.tuple([text, identity.shape.scope, text, z.record(text, z.json()), z.array(z.json()).min(1)]),
  ),
})
const declarations = z.strictObject({ profiles: z.record(text, z.json()), cases: z.array(definition) })
const axes = z.strictObject({
  input: z.json(),
  sources: z.json(),
  engine: z.json(),
  config: z.json(),
  checker: z.json(),
  environment: z.json(),
})
const record = identity.extend({
  inputs: axes,
  expected: z.array(z.json()),
  observed: observation,
  difference: text.nullable(),
})
export const reportSchema = z.strictObject({
  version: z.literal(1),
  checks: z.array(checkSchema.omit({ current: true })),
  digest: text,
})
export type RecordInput = z.input<typeof record>
export const key = (item: Identity) =>
  [item.example, item.variant, item.scope, item.profile, item.checkId].join('@')
export const bytesHash = (bytes: string | Buffer) =>
  'sha256:' + createHash('sha256').update(bytes).digest('hex')

function fingerprint(inputs: z.infer<typeof axes>) {
  return fingerprints.parse(
    Object.fromEntries(fingerprints.keyof().options.map((axis) => [axis, hashContent(inputs[axis])])),
  )
}

/** The sidecar bytes include the full inputs and the first discrepancy. */
export function summarize(raw: RecordInput) {
  const data = record.parse(raw)
  const bytes = JSON.stringify(data) + '\n'
  const digest = bytesHash(bytes)
  const ref = 'records/' + digest.slice(7) + '.json'
  const { example, variant, scope, profile, checkId, expected, observed, difference } = data
  const verdict =
    difference === null && observed.outcome === expected[0] && observed.outcome !== 'error'
      ? ('pass' as const)
      : ('fail' as const)
  return {
    bytes,
    check: {
      example,
      variant,
      scope,
      profile,
      checkId,
      expected: hashContent(expected),
      result: { used: fingerprint(data.inputs), observed, verdict, artifact: { ref, digest } },
    },
  }
}

function inside(root: string, file: string) {
  const path = realpathSync(resolve(root, file))
  if (!path.startsWith(realpathSync(root) + sep)) invalid(file, 'Outside evidence root')
  return path
}

export function readReport(file: string) {
  const { digest, ...body } = reportSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
  if (digest !== hashContent(body)) invalid(file, 'Report digest mismatch')
  const seen = new Map<string, (typeof body.checks)[number]>()
  for (const check of body.checks) {
    const id = key(check)
    if (seen.has(id) || !check.result) invalid(id, 'Duplicate or empty observation')
    const { artifact } = check.result
    const bytes = readFileSync(inside(resolve(file, '..'), artifact.ref))
    if (
      bytesHash(bytes) !== artifact.digest ||
      canonical(summarize(JSON.parse(bytes.toString('utf8'))).check) !== canonical(check)
    )
      invalid(id, 'Observation does not match its artifact')
    seen.set(id, check)
  }
  return seen
}

type Entry = { id: string; variants: readonly string[]; entry?: string; project?: string }
export function specifications(root: string) {
  if (!existsSync(resolve(root, manifest))) return []
  const spec = declarations.parse(JSON.parse(readFileSync(inside(root, manifest), 'utf8')))
  const seen = new Set<string>()
  return spec.cases
    .flatMap((def) =>
      def.checks.flatMap(([variant, scope, checkId, input, expected]) =>
        def.profiles.map((profile) => {
          const cell = { example: def.example, variant, scope, checkId, profile }
          const base = input.compare && def.checks.find(([name]) => name === input.compare)
          if (!Object.hasOwn(spec.profiles, profile) || seen.has(key(cell)) || (input.compare && !base))
            invalid(key(cell), 'Invalid profile, comparison or duplicate check')
          seen.add(key(cell))
          return {
            cell,
            def,
            expected,
            profile: spec.profiles[profile],
            input: { ...input, ...(base && { baseline: hashContent(base[3]) }) },
          }
        }),
      ),
    )
    .sort((a, b) => compareKeys(key(a.cell), key(b.cell)))
}
type Spec = ReturnType<typeof specifications>[number]

/** A fixed adapter must attest to the exact case it exercised, including its comparison input.
 * Fingerprinting a new manifest alone cannot make an old adapter exercise a new case. */
export function executionDifference(
  spec: Spec,
  run?: { checkId: string; input: object; baseline?: object; profile: unknown; expected: unknown[] },
) {
  if (!run || run.checkId !== spec.cell.checkId) return 'Adapter check ID differs from declaration'
  const input = { ...run.input, ...(run.baseline && { baseline: hashContent(run.baseline) }) }
  for (const [axis, actual] of [
    ['input', input],
    ['profile', run.profile],
    ['expected', run.expected],
  ] as const)
    if (canonical(actual) !== canonical(spec[axis])) return 'Adapter differs from declaration: ' + axis
  return null
}

/** A metadata-only bundle follows value imports, raw shaders and resolved dependencies.
 * Keep per-entry graphs separate even when two examples share a checker. */
export function prepare(root: string, specs: Spec[]) {
  const hashes = new Map<string, string>()
  function files(paths: string[]) {
    return [...new Set(paths)].sort(compareKeys).map((path) => {
      if (!hashes.has(path)) hashes.set(path, bytesHash(readFileSync(inside(root, path))))
      return [path, hashes.get(path)!]
    })
  }
  const graphs = new Map<string, string[]>()
  function imports(entry: string, def: Spec['def']) {
    const cache = canonical([entry, def.project, def.aliases ?? {}])
    if (!graphs.has(cache)) {
      const { metafile, warnings } = buildSync({
        absWorkingDir: root,
        entryPoints: [entry],
        bundle: true,
        write: false,
        metafile: true,
        format: 'esm',
        platform: 'node',
        tsconfig: def.project,
        alias: def.aliases,
        external: ['vite', 'tsx'],
        loader: { '.wgsl': 'text' },
        logLevel: 'silent',
        logOverride: { 'unsupported-dynamic-import': 'warning', 'unsupported-require-call': 'warning' },
      })
      // An unresolved value import cannot count as a closed graph.
      const unresolved = warnings.find(
        (w) =>
          w.location?.file.startsWith('examples/') &&
          ['unsupported-dynamic-import', 'unsupported-require-call'].includes(w.id),
      )
      if (unresolved) throw Error(unresolved.text)
      graphs.set(
        cache,
        Object.keys(metafile.inputs).map((name) => name.replace(/\?raw$/, '')),
      )
    }
    return graphs.get(cache)!
  }
  return specs.map((spec) => {
    const { def, cell, input, profile, expected } = spec
    try {
      const source = imports(def.entry, def)
      const adapter = imports(def.adapter, def)
      const local = (name: string) => name.startsWith('examples/')
      const sources = files(source.filter(local))
      const engine = files([...source, ...adapter].filter((name) => !local(name)))
      const config = {
        files: files(['tsconfig.json', 'package-lock.json', def.project, ...def.config]),
        aliases: def.aliases ?? {},
      }
      const checker = {
        files: files([
          'scripts/check-api-examples.mjs',
          'packages/capability/src/evidence.ts',
          'packages/capability/src/check.ts',
          def.adapter,
          ...adapter.filter((name) => name.endsWith('/checks.ts')),
        ]),
        expected,
      }
      const tools = Object.fromEntries(
        ['typescript', 'tsx', 'esbuild', 'vite'].map((name) => [
          name,
          JSON.parse(readFileSync(inside(root, 'node_modules/' + name + '/package.json'), 'utf8'))
            .version,
        ]),
      )
      const inputs = axes.parse({
        input: { ...cell, entry: def.entry, args: input },
        sources,
        engine,
        config,
        checker,
        environment: {
          profile,
          tools,
          node: process.version,
          platform: process.platform,
          arch: process.arch,
        },
      })
      return { ...spec, inputs, current: fingerprint(inputs) }
    } catch (error) {
      return { ...spec, inputs: null, current: null, error: String(error) }
    }
  })
}

export function loadChecks(root: string, entries: readonly Entry[], checks?: string): Check[] {
  try {
    const specs = specifications(root).filter(({ def, cell }) => {
      const entry = entries.find((e) => e.id === cell.example)
      if (!entry?.variants.includes(cell.variant)) return false
      if ((entry.entry && entry.entry !== def.entry) || (entry.project && entry.project !== def.project))
        invalid(cell.example, 'Wrong source for evidence')
      return true
    })
    const results = checks ? readReport(checks) : new Map<string, never>()
    const out = prepare(root, specs).map(({ cell, current, expected }) => {
      const id = key(cell)
      const previous = results.get(id)
      results.delete(id)
      return { ...cell, expected: hashContent(expected), current, result: previous?.result ?? null }
    })
    if (results.size) invalid([...results.keys()][0], 'No matching check declaration')
    return out
  } catch (error) {
    return invalid(checks ?? manifest, String(error))
  }
}
