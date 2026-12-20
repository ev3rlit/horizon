import { z } from 'zod'
import { gameFeatures, gamePlugins, needs, pluginLockSchema, pluginSchema, plugins } from './core.js'
import { passThrough, readFile } from './contracts.js'
import { located, readOperand, readSource, source, type Source } from './input.js'
import { remapSource } from './locations.js'
import { inputFile, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const pin = pluginSchema.shape.requires.element
const object = z.record(z.string(), z.json())
const manifest = pin.extend({ requires: z.array(pin), provides: z.array(object) })
const read = { effect: 'read', permissions: ['read'] } as const
export const optionalCompositionInput = {
  ...read,
  argumentPermissions: { file: ['filesystem'], stdin: ['filesystem'], plugins: ['filesystem'] },
} as const

// A host chooses installed code. Files supply only IDs and exact versions.
export function installed(env: Environment) {
  return env.plugins ?? gamePlugins
}
function resolve(env: Environment, value: unknown) {
  return unwrap(installed(env).resolve(value))
}
export const pluginFile = inputFile(
  'Selection of trusted packages for this composition (- for stdin)',
).optional()
export async function linkedPlugins(env: Environment, file: string) {
  return (await readOperand(env, file, 'plugins')).interpret((raw) => resolve(env, raw))
}

export async function selectedFeatures(env: Environment, file?: string) {
  return file ? (await linkedPlugins(env, file)).features : gameFeatures
}

async function selection(env: Environment, args: Source) {
  return (await readSource(env, args)).interpret((raw) => resolve(env, raw))
}

// Compare pins after both documents have passed their own engine schemas.
// This checks a resolution, never a fingerprint of the host implementations.
type Lock = z.output<typeof pluginLockSchema>
function compareLock(actual: Lock, expected: Lock) {
  for (let index = 0; index < Math.max(actual.packages.length, expected.packages.length); index++) {
    const current = actual.packages[index],
      saved = expected.packages[index]
    if (current && saved && current.id === saved.id && current.version === saved.version) continue
    const field = current && saved ? [current.id === saved.id ? 'version' : 'id'] : []
    reject(
      'plugin.lockMismatch',
      ['packages', index, ...field],
      '선택한 패키지와 저장한 의존성 목록이 다릅니다.',
      { expected: saved ?? null, actual: current ?? null },
    )
  }
}

export const packages: Resource = {
  kind: 'package',
  aliases: ['packages', 'plugin', 'plugins'],
  summary: 'Trusted engine plugins and pinned selection documents',
  identifier: pin.shape.id,
  schemas: { plugins: pluginSchema, 'plugin-lock': pluginLockSchema },
  identifiers: ({ env }) =>
    installed(env)
      .search()
      .map((p) => p.id),
  operations: [
    operation({
      ...read,
      verb: 'get',
      summary: 'List installed releases, their contracts and the common output schema',
      args: z.strictObject({}),
      result: z.strictObject({ packages: z.array(manifest), output: object }),
      run: ({ env }) => installed(env).catalog(),
    }),
    operation({
      ...read,
      verb: 'find',
      summary: 'Search manifests by name, capability, field, emitted event or error',
      args: z.strictObject({ query: text }),
      result: z.array(manifest),
      run: ({ env }, args) => installed(env).search(args.query),
    }),
    operation({
      ...read,
      verb: 'describe',
      id: 'required',
      summary: 'Describe all installed releases of one package',
      args: z.strictObject({}),
      result: z.array(manifest).min(1),
      run({ command, env }) {
        const id = command.resource.id!
        const versions = installed(env)
          .search()
          .filter((p) => p.id === id)
        if (!versions.length)
          reject('package.missing', ['resource', 'id'], '등록한 패키지를 찾을 수 없습니다.', { id })
        return versions
      },
    }),
    operation({
      ...read,
      verb: 'select',
      id: 'required',
      summary: 'Pin an installed package to an exact release and check its dependencies',
      args: z.strictObject({
        release: pin.shape.version.describe('Exact integer release'),
        passThrough,
      }),
      result: pluginSchema,
      run: ({ env, command }, args) =>
        resolve(env, plugins(needs(command.resource.id!, args.release))).ir,
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Combine two selections and check dependencies, versions and capability collisions',
      args: z.strictObject({
        ...source,
        with: inputFile('Second selection file, or - for stdin'),
        passThrough,
      }),
      result: pluginSchema,
      async run({ env }, args) {
        const left = await readSource(env, args)
        const a = left.interpret(pluginSchema.parse)
        const right = await readOperand(env, args.with, 'with')
        const b = right.interpret(pluginSchema.parse)
        const diagnose = remapSource(left.diagnose, right.diagnose, ([key, index, ...rest]) =>
          key === 'requires' && typeof index === 'number' && index >= a.requires.length
            ? [key, index - a.requires.length, ...rest]
            : undefined,
        )
        return located(diagnose, () => resolve(env, plugins(a.requires, b.requires)).ir)
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check a pinned selection against this host and list its capabilities',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        pluginSchema,
        z.strictObject({
          valid: z.literal(true),
          lock: pluginLockSchema,
          capabilities: z.array(z.string()),
        }),
      ]),
      async run({ env }, args) {
        const { ir, lock, features } = await selection(env, args)
        return args.passThrough
          ? ir
          : { valid: true, lock, capabilities: features.search().map((x) => x.use) }
      },
    }),
    operation({
      ...readFile,
      verb: 'resolve',
      summary: 'Return the engine lock in dependency order',
      args: z.strictObject({ ...source, passThrough }),
      result: pluginLockSchema,
      run: async ({ env }, args) => (await selection(env, args)).lock,
    }),
    operation({
      ...readFile,
      verb: 'verify',
      summary: 'Check a saved lock against the exact dependency order and releases',
      args: z.strictObject({
        ...source,
        against: inputFile('Previously resolved plugin lock, or - for stdin'),
      }),
      result: z.strictObject({ valid: z.literal(true), lock: pluginLockSchema }),
      async run({ env }, args) {
        const { lock } = await selection(env, args)
        const file = await readOperand(env, args.against, 'against')
        file.interpret((raw) => compareLock(lock, pluginLockSchema.parse(raw)))
        return { valid: true, lock }
      },
    }),
    operation({
      ...readFile,
      verb: 'explain',
      summary: 'Show the selected manifests and the composition schema they provide',
      args: z.strictObject(source),
      result: z.strictObject({ lock: pluginLockSchema, packages: z.array(manifest), catalog: object }),
      async run({ env }, args) {
        const { lock, features } = await selection(env, args)
        const all = installed(env).search()
        const packages = lock.packages.map(({ id, version }) =>
          all.find((p) => p.id === id && p.version === version),
        )
        return { lock, packages, catalog: features.catalog() }
      },
    }),
  ],
}
