/**
 * Browser module-boundary check. The file host has a separate Node entry point.
 * node docs/features/rendering/offline-path-tracing/evidence/03/bundle.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, version } from 'vite'

const root = fileURLToPath(new URL('../../../../../../', import.meta.url))
const path = (id) => (id.startsWith(root) ? relative(root, id) : id)
const json = (file) => JSON.parse(readFileSync(resolve(root, file), 'utf8'))
const manifest = json('packages/rendering/package.json')
const paths = json('tsconfig.json').compilerOptions.paths
const entry = (key) => {
  const name = manifest.name + key.slice(1)
  const target = resolve(root, 'packages/rendering', manifest.exports[key])
  assert.equal(resolve(root, paths[name][0]), target, name + ' path differs from public export')
  return target
}
const host = path(entry('./offline/node'))
const cpu = 'packages/rendering/src/offline/'
const builtin = new Set(builtinModules.flatMap((id) => [id, 'node:' + id]))
const aliases = Object.entries(paths)
  .filter(([id]) => !id.includes('*'))
  .map(([id, list]) => ({
    find: new RegExp('^' + id.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&') + '$'),
    replacement: resolve(root, list[0]),
  }))

function forbidden(id, offline) {
  const value = path(id).replaceAll('\\', '/')
  return (
    builtin.has(value) ||
    value.startsWith('node:') ||
    value.includes('__vite-browser-external') ||
    /(^|\/)(?:examples|packages\/reference|@everlight\/reference)(\/|$)/.test(value) ||
    value === host ||
    (!offline && value.startsWith(cpu))
  )
}
assert.ok(
  forbidden('node:fs/promises', true) && forbidden(host, true) && forbidden(cpu + 'transport.ts', false),
)
assert.ok(
  forbidden('examples/rendering/demos/room.ts', true) &&
    forbidden('packages/reference/src/render.ts', true),
)

async function graph(entries, offline) {
  const files = new Set(),
    rendered = new Set(),
    edges = new Set()
  const inspected = await build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    resolve: { alias: aliases },
    plugins: [
      {
        name: 'inspect-rendering-boundaries',
        enforce: 'pre',
        resolveId(source) {
          // Catch builtins before the browser resolver can turn them into an empty shim.
          if (builtin.has(source) || source.startsWith('node:')) edges.add(source)
        },
        transform(_, id) {
          files.add(path(id))
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      copyPublicDir: false,
      target: 'es2023',
      lib: {
        entry: Object.fromEntries(entries.map((k) => [k === '.' ? 'main' : k.slice(2), entry(k)])),
        formats: ['es'],
        fileName: (_, name) => name + '.mjs',
      },
    },
  })
  const chunks = [inspected]
    .flat()
    .flatMap((v) => v.output)
    .filter((v) => v.type === 'chunk')
  const artifacts = new Set(chunks.map((c) => c.fileName))
  for (const chunk of chunks) {
    for (const id of Object.keys(chunk.modules)) rendered.add(path(id))
    for (const ref of [...chunk.imports, ...chunk.dynamicImports])
      if (!artifacts.has(ref)) edges.add(ref)
  }
  const graph = new Set([...files, ...rendered])
  const violations = [...graph].filter((id) => forbidden(id, offline)).sort()
  const produced = [...rendered].filter((id) => id.startsWith(cpu)).sort()
  const complete = entries.every((k) => rendered.has(path(entry(k))))
  const ok =
    complete &&
    !violations.length &&
    !edges.size &&
    (offline ? produced.includes(cpu + 'transport.ts') : !produced.length)
  return {
    entries,
    complete,
    success: ok,
    transformed: files.size,
    rendered: rendered.size,
    chunks: chunks.length,
    cpuModules: produced,
    violations,
    externalEdges: [...edges].sort(),
  }
}

// Also inspect unbundled source. This is a static marker check, not proof of arbitrary behavior.
const dir = resolve(root, cpu)
const sourceFiles = readdirSync(dir, { recursive: true })
  .filter((f) => f.endsWith('.ts'))
  .sort()
const markers =
  /(?:["'\x60](?:spatial-scan|desert|structure|obsidian|survey|dunes|porcelain|room|D06|ash159[0-2])(?:[."'\x60/]|$))|(?:@everlight\/reference|(?:^|\/)reference\/|(?:^|\/)examples\/)/i
const findings = []
for (const file of sourceFiles) {
  const lines = readFileSync(resolve(dir, file), 'utf8').split('\n')
  for (const [i, line] of lines.entries()) if (markers.test(line)) findings.push({ file, line: i + 1 })
}
const graphs = [
  await graph(['.'], false),
  await graph(
    Object.keys(manifest.exports).filter((k) => !k.startsWith('./offline')),
    false,
  ),
  await graph(['./offline'], true),
]
const report = {
  node: process.version,
  vite: version,
  write: false,
  graphs,
  review: { scope: cpu, files: sourceFiles.length, findings },
  success: graphs.every((g) => g.success) && !findings.length,
}
console.log(JSON.stringify(report, null, 2))
if (!report.success) process.exitCode = 1
