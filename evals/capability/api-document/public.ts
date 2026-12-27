/** Assemble only the participant-facing inputs. The sibling manifest is for
 * the host: only one condition directory is ever mounted for a trial. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { environment } from '../workspace.js'
import { checkStatus, indexSchema, type ApiIndex } from '../../../packages/capability/src/index.js'

const conditions = ['A', 'B', 'C'] as const
type Condition = (typeof conditions)[number]
type Files = Record<string, string>
const indexFile = 'dist/core/api.json'
const commands = 'packages/cli/guides/commands.ko.md'
const executable = 'artifacts/cli/dist/everlight.mjs'
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const bytes = (base: string, file: string) => readFileSync(join(base, file))
const json = (base: string, file: string) => JSON.parse(bytes(base, file).toString('utf8'))
const examples = [
  'rendering/sky/alien',
  'rendering/sky/storm',
  'rendering/sky/sunset',
  'rendering/terrain/valley',
  'rendering/water/calm',
  'rendering/water/shore',
  'passage',
  'deskwar/gather',
].sort()
const allowed = [
  /^package\.json$/,
  /^tsconfig\.json$/,
  /^dist\/core\/(?:[\w.-]+\/)*[\w.-]+(?:\.d\.ts|\.js|\.json)$/,
  /^artifacts\/cli\/dist\/[\w-]+\.mjs$/,
  /^packages\/cli\/guides\/commands\.ko\.md$/,
  /^docs\/guides\/(?!studies\/)(?:[\w-]+\/)*(?:README|[\w-]+\.ko)\.md$/,
  /^packages\/(?:engine|rendering)\/src\/(?:[\w-]+\/)*[\w.-]+\.(?:ts|json|txt)$/,
  /^examples\/(?:catalog\.json|(?:deskwar|passage|rendering)\/tsconfig\.json)$/,
  /^examples\/deskwar\/(?:arsenal|board|battle)\.ts$/,
  /^examples\/passage\/(?:(?:bike|scene|sequence|terrain|vehicle|walk)\.ts|(?:gate|traveller|shutter|mount|bike|contact|relief|landscape|common|climate|sky|pattern)\.wgsl)$/,
  /^examples\/rendering\/terrain\/(?:range|ground|heights|cover|valley\.scene)\.ts$/,
  /^examples\/rendering\/sky\/(?:(?:alien|storm|sunset)\.scene|stage)\.ts$/,
  /^examples\/rendering\/water\/(?:calm\.scene|shore\.scene|shore|stage)\.ts$/,
  /^node_modules\/(?:jsonc-parser|yaml|zod|temporal-polyfill|temporal-spec|temporal-utils)\/(?!src\/)(?:[\w.-]+\/)*(?:LICENSE(?:\.md)?|package\.json|[\w.-]+\.(?:[cm]?js|d\.[cm]?ts))$/,
]
const roots = [
  'packages/engine/src',
  'packages/rendering/src',
  'artifacts/cli/dist',
  'dist/core',
  'docs/guides',
  commands,
  'examples/catalog.json',
  'examples/rendering/tsconfig.json',
  'examples/rendering/terrain',
  'examples/rendering/sky',
  'examples/rendering/water',
  'examples/passage',
  'examples/deskwar',
  ...['jsonc-parser', 'yaml', 'zod', 'temporal-polyfill', 'temporal-spec', 'temporal-utils'].map(
    (name) => 'node_modules/' + name,
  ),
]
const allowedFile = (file: string) =>
  !/(^|\/)(?:tests?|evals|\.[^/]+)(?:\/|$)|\.(?:test|spec)\./.test(file) &&
  allowed.some((pattern) => pattern.test(file))
const forbidden =
  /api-document-private-canary|(?:features\/|\b)(?:engine-skills|api-document\/v[12]|capability-discovery|capability-eval)|features\/benchmark\/|evals\/|(?:\.codex|\.agents|\.git)\/|(?:\/(?:Users|private|tmp|var\/folders|root|home|opt)\/|file:\/\/\/)|\b(?:solutionT[123]|judgeSubmission)\b/i

function files(root: string, relative: string, visit: (path: string) => void) {
  const path = join(root, relative)
  const item = lstatSync(path)
  if (item.isSymbolicLink() || (!item.isDirectory() && !item.isFile()))
    throw Error('Not a regular input: ' + relative)
  if (item.isFile()) return visit(relative)
  for (const child of readdirSync(path).sort())
    files(root, relative ? relative + '/' + child : child, visit)
}

/** Scan final bytes including generated indexes, help and dependencies.
 * An unreadable input is an error, never a clean scan. */
export function inventory(root: string, condition: Condition) {
  const table: Files = {}
  files(root, '', (file) => {
    if (!allowedFile(file)) throw Error('Unexpected public path: ' + file)
    const data = bytes(root, file)
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
    const leak = forbidden.exec(text)
    if (leak) throw Error('Private reference in ' + file + ': ' + leak[0])
    if (condition !== 'C' && /\b(?:find|get|describe) examples?\b|\bapiIndexSource\b/.test(text))
      throw Error('New query leaked to ' + condition + ': ' + file)
    table[file] = sha(data)
  })
  return table
}

function write(base: string, file: string, data: Buffer | string) {
  const path = join(base, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data, { flag: 'wx' })
}
function copy(input: string, output: string) {
  for (const path of roots) {
    if (realpathSync(join(input, path)) !== join(input, path)) throw Error('Linked source: ' + path)
    files(input, path, (file) => {
      if (allowedFile(file)) write(output, file, bytes(input, file))
    })
  }
  // Keep only runtime self-resolution and example type resolution, not host
  // npm scripts, build commands, git metadata or developer tooling.
  for (const name of ['package.json', 'tsconfig.json', 'build-inputs.json']) {
    const path = join(input, name)
    if (!lstatSync(path).isFile() || realpathSync(path) !== path) throw Error('Linked source: ' + name)
  }
  const { name, version, type, exports } = json(input, 'package.json')
  if (name !== 'everlight-engine' || exports['./api.json'] !== './dist/core/api.json')
    throw Error('Unexpected engine manifest')
  const exposed = Object.fromEntries(
    Object.entries(exports).filter(([, v]) => JSON.stringify(v).includes('./dist/core/')),
  )
  write(output, 'package.json', JSON.stringify({ name, version, type, exports: exposed }, null, 2))
  const { compilerOptions } = json(input, 'tsconfig.json')
  write(
    output,
    'tsconfig.json',
    JSON.stringify({ compilerOptions, include: ['solution/**/*.ts'] }, null, 2),
  )
}

export function requireEntries(base: string) {
  const manifest = json(base, 'examples/catalog.json')
  const entries = new Map<string, string>()
  for (const project of manifest.projects)
    for (const entry of project.entries) {
      const file = dirname(project.project) + '/' + entry.file
      const id = entry.id ?? file.slice('examples/'.length, -'.scene.ts'.length)
      if (
        !file.startsWith('examples/') ||
        !allowedFile(file) ||
        entries.has(id) ||
        !lstatSync(join(base, file)).isFile() ||
        !bytes(base, file).length
      )
        throw Error('Missing or duplicate example ' + id)
      entries.set(id, file)
    }
  if (!isDeepStrictEqual([...entries.keys()].sort(), examples)) throw Error('Wrong example set')
  return entries
}

function probe(base: string, condition: Condition, home: string, files: Files) {
  const build = indexSchema.parse(json(base, indexFile))
  if (build.schemaVersion !== (condition === 'C' ? 3 : 2)) throw Error('Wrong format for ' + condition)
  const entries = requireEntries(base)
  const require = createRequire(join(base, 'package.json'))
  const path = require.resolve('everlight-engine/api.json')
  for (const name of [
    'yaml',
    'zod',
    'jsonc-parser',
    'temporal-polyfill',
    'temporal-spec',
    'temporal-utils',
  ]) {
    const dir = join(base, 'node_modules', name)
    if (!lstatSync(join(dir, 'package.json')).isFile()) throw Error('Missing dependency ' + name)
    if (
      ['yaml', 'zod', 'jsonc-parser', 'temporal-polyfill'].includes(name) &&
      !require.resolve(name).startsWith(dir + '/')
    )
      throw Error('External dependency ' + name)
  }
  if (path !== join(base, indexFile)) throw Error('Index resolved outside the trial')
  const env = environment({ home, tmp: home })
  const results: Record<string, string> = {}
  function query(...args: string[]) {
    const out = execFileSync(
      process.execPath,
      [executable, ...args, '--read-only', '--request-id', 'public', '--json'],
      {
        cwd: base,
        env,
        timeout: 60000,
        maxBuffer: 24 * 1024 * 1024,
      },
    )
    const response = JSON.parse(out.toString())
    if (!response.ok) throw Error('CLI rejected ' + args.join(' '))
    results[args.join(' ')] = sha(out.toString().replaceAll(base, '<root>'))
    return response.value
  }
  const modules = query('get', 'api') as { module: string }[]
  if (
    !modules.some((m) => m.module === '@everlight/rendering/features') ||
    !modules.some((m) => m.module === 'everlight-engine/gameplay')
  )
    throw Error('Missing public engine modules')
  const available = query('get', 'guide') as { guides: Record<string, string> }[]
  if (available.some((t) => 'rendering/shore' in t.guides) !== (condition !== 'A'))
    throw Error('Unexpected shore guide')
  const api = query('describe', 'api', 'temporalResolve', '--module', '@everlight/rendering/features')
  if (api.items[0]?.id !== '@everlight/rendering/features#temporalResolve')
    throw Error('API lookup mismatch')
  if (build.schemaVersion === 3) {
    const details = query('describe', 'example', examples.join(','))
    if (
      details.index.origin !== 'project' ||
      details.index.path !== path ||
      details.index.fileHash !== 'sha256:' + files[indexFile] ||
      details.index.hash !== build.hash ||
      !isDeepStrictEqual(
        details.items.map((e: { id: string }) => e.id),
        examples,
      )
    )
      throw Error('CLI did not open the supplied catalog')
    for (const entry of details.items) {
      if (entry.entry !== entries.get(entry.id) || entry.sourceAccess !== 'workspace')
        throw Error('Unavailable example ' + entry.id)
    }
    if (
      build.catalog.checks.length !== 20 ||
      build.catalog.checks.some((check) => checkStatus(check).status !== 'matched')
    )
      throw Error('Missing published checks')
  } else if (
    build.functions.every((f) => f.id !== api.items[0].id) ||
    api.index ||
    api.items[0].exampleRefs
  )
    throw Error('Unexpected legacy projection')
  return {
    build,
    proof: {
      format: build.schemaVersion,
      hash: build.hash,
      fileHash: files[indexFile],
      origin: 'project',
      path: indexFile,
      entries: Object.fromEntries(entries),
      results,
    },
  }
}

export function difference(before: Files, after: Files, step: 'AB' | 'BC') {
  const changes = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .sort()
    .filter((file) => before[file] !== after[file])
  for (const file of changes) {
    if (file === indexFile) continue
    if (
      step === 'AB' &&
      [
        'docs/guides/README.md',
        'docs/guides/rendering/shore.ko.md',
        'docs/guides/gameplay/gameplay.ko.md',
      ].includes(file)
    )
      continue
    if (step === 'BC' && (file === commands || file.startsWith('artifacts/cli/dist/'))) continue
    throw Error('Unexpected ' + step + ' difference: ' + file)
  }
  return changes
}

/** The new CLI host port and shifted source coordinates in those two CLI
 * files are the only release-surface changes. Keep all signatures and uses. */
function surface(build: ApiIndex) {
  const extension = 'packages/cli/src/protocol.ts#ApiIndexSource'
  const types = build.types
    .filter((t) => t.id !== extension)
    .map((type) => {
      if (type.id !== 'packages/cli/src/protocol.ts#Environment') return type
      return {
        ...type,
        types: type.types.filter((id) => id !== extension),
        members: type.members.filter((member) => member.name !== 'apiIndexSource'),
        text: type.text.replace(' readonly apiIndexSource?: () => Promise<ApiIndexSource>', ''),
      }
    })
  const modules = build.modules.map((m) =>
    m.path !== '@everlight/cli'
      ? m
      : {
          ...m,
          types: m.types.filter((t) => t !== 'ApiIndexSource'),
          values: m.values.filter((v) => v !== 'Environment.apiIndexSource'),
        },
  )
  const body = {
    modules,
    types,
    functions: build.functions,
    constants: build.constants,
    packages: build.packages,
    typescript: build.typescript,
  }
  return JSON.stringify(body, (key, value) =>
    key === 'source' &&
    ['packages/cli/src/protocol.ts', 'packages/cli/src/node.ts'].includes(value?.file)
      ? { file: value.file }
      : value,
  )
}

export function publish(input: string, output: string) {
  if (existsSync(output)) throw Error('Supply a fresh public directory')
  const parent = realpathSync(dirname(resolve(output)))
  const work = mkdtempSync(join(parent, 'public-'))
  try {
    const results = conditions.map((condition) => {
      const source = realpathSync(join(input, condition))
      const base = join(work, condition)
      copy(source, base)
      const files = inventory(base, condition)
      const receipt = json(source, 'build-inputs.json')
      if (receipt.sha256 !== files[indexFile]) throw Error('Unverified build ' + condition)
      const home = join(work, 'home-' + condition)
      mkdirSync(home)
      const { build, proof } = probe(base, condition, home, files)
      rmSync(home, { recursive: true })
      if (!isDeepStrictEqual(inventory(base, condition), files)) throw Error('CLI changed ' + condition)
      return { condition, files, proof, surface: sha(surface(build)) }
    })
    const [a, b, c] = results
    if (a.surface !== b.surface || b.surface !== c.surface) throw Error('Public declarations differ')
    const changes = { AB: difference(a.files, b.files, 'AB'), BC: difference(b.files, c.files, 'BC') }
    const report = {
      changes,
      conditions: results.map((result) => ({ ...result, digest: sha(JSON.stringify(result.files)) })),
    }
    write(work, 'manifest.json', JSON.stringify(report, null, 2) + '\n')
    renameSync(work, output)
    return report
  } catch (error) {
    rmSync(work, { recursive: true, force: true })
    throw error
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { values } = parseArgs({ options: { input: { type: 'string' }, output: { type: 'string' } } })
  if (!values.input || !values.output) throw Error('--input <build parent> --output <fresh directory>')
  const report = publish(values.input, values.output)
  console.log(
    JSON.stringify(
      {
        changes: report.changes,
        conditions: report.conditions.map(({ condition, files, digest, surface, proof }) => ({
          condition,
          files: Object.keys(files).length,
          digest,
          surface,
          ...proof,
        })),
      },
      null,
      2,
    ),
  )
}
