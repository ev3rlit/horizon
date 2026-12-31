// Capture working files, including untracked sources. A commit alone cannot identify these builds.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const other = process.argv[2] ?? '.worktrees/virtualized-representation-03'
const hash = (b) => createHash('sha256').update(b).digest('hex')
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trimEnd()
const common = git('.', 'merge-base', 'HEAD', git(other, 'rev-parse', 'HEAD'))
const source = 'packages/rendering/src/'
const observation = 'packages/engine/src/observation'
const groups = {
  entry: [
    'package.json',
    'tsconfig.json',
    'packages/rendering/package.json',
    source + 'engine.ts',
    source + 'index.ts',
    'examples/rendering/viewer/vite.config.ts',
  ],
  observation: [observation],
  projection: ['examples/rendering/spatial-scan/*.ts', 'examples/rendering/spatial-scan/*.tsx'],
  lighting: [source + 'lighting'],
  lightingFeatures: [source + 'features/lighting'],
  representation: [source + 'representation'],
  far: [source + 'far'],
  execution: [source + 'host', source + 'compile', source + 'integration'],
  lightingTests: [
    'packages/rendering/tests/hybrid-lighting',
    'examples/rendering/spatial-scan/trace-policy.test.ts',
  ],
  representationTests: ['packages/rendering/tests/representation-*.test.ts'],
}
function inspect(root) {
  const bytes = (path) => readFileSync(join(root, path))
  const json = (path) => JSON.parse(bytes(path))
  const api = json('dist/core/api.json')
  const paths = json('tsconfig.json').compilerOptions.paths
  const modules = {}
  for (const [path, keys] of Object.entries({
    'everlight-engine/observation': ['pin', 'match'],
    '@everlight/rendering/lighting': ['progressive', 'projector', 'readConfidence'],
    '@everlight/rendering/representation': ['compile', 'plan', 'stream', 'open', 'augment', 'replace'],
  })) {
    const entry = path.split('/').at(-1)
    const pkg = json(entry === 'observation' ? 'package.json' : 'packages/rendering/package.json')
    const index = api.modules.find((m) => m.path === path)
    modules[path] = {
      src: existsSync(join(root, entry === 'observation' ? observation : source + entry, 'index.ts')),
      mapping: paths[path] ?? null,
      export: pkg.exports['./' + entry] ?? null,
      indexed: index ? keys.filter((k) => index.values.includes(k)) : null,
    }
  }
  const files = (spec) =>
    git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...spec)
      .split('\0')
      .filter((f) => f && existsSync(join(root, f)))
      .sort()
  const digests = {}
  for (const [name, spec] of Object.entries(groups)) {
    const rows = files(spec).map((f) => [f, hash(bytes(f))])
    digests[name] = { count: rows.length, sha256: hash(JSON.stringify(rows)) }
  }
  const selection = Object.values(groups).flat()
  const edits = git(root, 'diff', '--name-only', common, '--', ...selection)
    .split('\n')
    .filter(Boolean)
  const dirty = git(root, 'status', '--porcelain', '--', ...selection)
    .split('\n')
    .filter(Boolean)
  return {
    head: git(root, 'rev-parse', 'HEAD'),
    api: { schema: api.schemaVersion, hash: api.hash, sha256: hash(bytes('dist/core/api.json')) },
    modules,
    digests,
    dirty,
    edits,
  }
}
const { edits: a, ...main } = inspect('.')
const { edits: b, ...representation } = inspect(other)
const overlap = a.filter((k) => b.includes(k))
console.log(JSON.stringify({ node: process.version, common, overlap, main, representation }, null, 2))
