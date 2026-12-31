// Run in the source root. The dependency census uses the declared entry, even
// if a workspace alias selects a different file. ESM sizes are separate builds.
import { build } from 'esbuild'
import { parseSync } from 'rolldown/utils'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
const aliases = json('tsconfig.json').compilerOptions.paths
const records = [],
  entries = {}
const files = [
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'tsconfig.core.json',
  'tsconfig.motion.json',
]
for (const d of readdirSync('packages')) {
  const base = join('packages', d)
  if (existsSync(join(base, 'package.json'))) files.push(join(base, 'package.json'))
  if (existsSync(join(base, 'src')))
    files.push(
      ...readdirSync(join(base, 'src'), { recursive: true, withFileTypes: true })
        .filter((x) => x.isFile())
        .map((x) => join(x.parentPath, x.name)),
    )
}
const digest = createHash('sha256')
for (const file of files.sort())
  digest.update(file + '\0').update(createHash('sha256').update(readFileSync(file)).digest())
for (const dir of [
  '.',
  ...readdirSync('packages')
    .sort()
    .map((d) => 'packages/' + d),
]) {
  if (!existsSync(dir + '/package.json')) continue
  const m = json(dir + '/package.json')
  const row = {
    dir,
    name: m.name,
    sideEffects: m.sideEffects,
    peer: m.peerDependencies,
    deps: m.dependencies,
    exports: m.exports,
    code: [],
    exact: [],
    wildcard: [],
    absent: [],
    mismatch: [],
  }
  records.push(row)
  for (const [key, spec] of Object.entries(m.exports ?? {})) {
    const target = typeof spec === 'string' ? spec : spec.import
    if (/\.(json|css)$/.test(target)) continue
    const id = m.name + key.slice(1)
    const path =
      dir === '.'
        ? target.replace('./dist/core/', 'packages/engine/src/')
        : join(dir, target.replace(/^\.\/(authoring\/)?dist\//, 'src/'))
    let file = path.replace(/\.m?js$/, '.ts')
    if (!existsSync(file)) file += 'x'
    if (!existsSync(file)) throw Error(file)
    row.code.push(id)
    entries[id] = file
    const keyPattern = Object.keys(aliases).find((k) => k.endsWith('*') && id.startsWith(k.slice(0, -1)))
    const candidate =
      aliases[id]?.[0] ??
      (keyPattern && aliases[keyPattern][0].replace('*', id.slice(keyPattern.length - 1)))
    const matches =
      candidate && ['', '.ts', '.tsx'].some((ext) => resolve(candidate + ext) === resolve(file))
    row[!candidate ? 'absent' : !matches ? 'mismatch' : aliases[id] ? 'exact' : 'wildcard'].push(id)
  }
}
const r = await build({
  entryPoints: Object.values(entries),
  tsconfig: 'tsconfig.json',
  loader: {
    '.glb': 'file',
    '.jpg': 'file',
    '.svg': 'file',
    '.png': 'file',
    '.webp': 'file',
    '.wgsl': 'text',
  },
  platform: 'node',
  target: 'es2023',
  format: 'esm',
  bundle: true,
  packages: 'external',
  splitting: true,
  outdir: 'unused',
  metafile: true,
  write: false,
  logLevel: 'silent',
  plugins: [
    {
      name: 'sources',
      setup(ctx) {
        ctx.onResolve({ filter: /\?(raw|url)/ }, ({ path }) => ({ path, external: true }))
        ctx.onResolve({ filter: /^(@everlight\/|everlight-engine)/ }, ({ path }) =>
          entries[path] ? { path: resolve(entries[path]) } : undefined,
        )
      },
    },
  ],
})
const { inputs } = r.metafile
function walk(file, seen = new Set()) {
  if (!seen.has(file)) {
    seen.add(file)
    for (const i of inputs[file].imports) if (!i.external) walk(i.path, seen)
  }
  return seen
}
const owner = (file) => file.match(/^packages\/([^/]+)/)?.[1] ?? '(other)'
const sorted = (s) => [...s].sort()
for (const row of records) {
  const self = row.dir === '.' ? 'engine' : row.dir.slice(9)
  const direct = new Set(),
    all = new Set(),
    externals = new Set(),
    back = new Set(),
    root = entries[row.name],
    cross = new Set(),
    aliasUnknown = new Set()
  for (const id of row.code) {
    const file = entries[id],
      visited = walk(file)
    if (root && file !== root && visited.has(root)) back.add(id)
    for (const f of visited) {
      if (owner(f) !== self) {
        all.add(owner(f))
        continue
      }
      for (const imp of inputs[f].imports) {
        if (imp.external) {
          externals.add(imp.path)
          if (/^(?:everlight-engine|@everlight\/)/.test(imp.path)) aliasUnknown.add(imp.path)
        } else if (owner(imp.path) !== self) {
          direct.add(owner(imp.path))
          cross.add(imp.original || imp.path)
        }
      }
    }
  }
  Object.assign(row, {
    direct: sorted(direct),
    all: sorted(all),
    externals: sorted(externals),
    cross: sorted(cross),
    back: sorted(back),
    aliasUnknown: sorted(aliasUnknown),
  })
}
// Conservatively flag syntax to review. A call site does not prove an effect.
const owners = {}
for (const f of Object.keys(inputs).filter((k) => /^packages\/[^/]+\/src\/.*\.tsx?$/.test(k))) {
  const src = readFileSync(f, 'utf8')
  const ast = parseSync(f, src)
  if (ast.errors.length) throw Error(f)
  const counts = (owners[owner(f)] ??= { call: [], read: [], bare: [], dynamic: [] })
  function scan(n) {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) {
      n.forEach(scan)
      return
    }
    if (
      !n.type ||
      /^(?:TS(?!AsExpression|SatisfiesExpression|NonNullExpression|TypeAssertion)|Function|ArrowFunction)/.test(
        n.type,
      )
    )
      return
    if (n.type === 'PropertyDefinition' && !n.static) return
    if (n.type === 'ImportDeclaration' && !n.specifiers.length)
      counts.bare.push(f + ' ' + n.source.value)
    const detail = () =>
      f +
      ':' +
      src.slice(0, n.start).split('\n').length +
      ' ' +
      src.slice(n.start, n.end).replace(/\s+/g, ' ').slice(0, 75)
    if (
      [
        'CallExpression',
        'NewExpression',
        'AwaitExpression',
        'AssignmentExpression',
        'UpdateExpression',
        'TaggedTemplateExpression',
      ].includes(n.type)
    )
      counts.call.push(detail())
    if (n.type === 'MemberExpression') counts.read.push(detail())
    if (n.type === 'ImportExpression') counts.dynamic.push(detail())
    Object.values(n).forEach(scan)
  }
  scan(ast.program)
}
for (const r of records) r.init = owners[r.dir === '.' ? 'engine' : r.dir.slice(9)]
for (const row of records) {
  const ids = row.dir === '.' ? [row.name, row.name + '/operation', row.name + '/composition'] : row.code
  row.sizes = {}
  for (const id of ids) {
    try {
      const data = await build({
        entryPoints: [entries[id]],
        tsconfig: 'tsconfig.json',
        platform: 'browser',
        target: 'es2021',
        format: 'esm',
        bundle: true,
        minify: true,
        treeShaking: true,
        metafile: true,
        write: false,
        logLevel: 'silent',
      })
      const files = data.outputFiles
      const info = Object.values(data.metafile.outputs)[0]
      row.sizes[id] = [
        files[0].contents.length,
        gzipSync(files[0].contents, { level: 9 }).length,
        Object.values(info.inputs).filter((i) => i.bytesInOutput > 0).length,
        info.imports.length,
      ]
    } catch (e) {
      row.sizes[id] = sorted(new Set(e.errors.map((err) => err.text)))
    }
  }
}
console.log(JSON.stringify({ files: files.length, sha256: digest.digest('hex'), records }, null, 2))
