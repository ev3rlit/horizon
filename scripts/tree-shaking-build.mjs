// Host adapter. Build from the installed ESM graph and inspect the actual emitted imports independently.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { parseSync } from 'vite'
import { createHash } from 'node:crypto'
import { relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'

const hash = (bytes) => 'sha256:' + createHash('sha256').update(bytes).digest('hex')

// A single-file consumer can reuse the adapter's compression result, but
// only for the very same bytes. Multi-chunk builds need the full graph.
export function entryMetrics(contents, evidence) {
  const checksum = hash(contents)
  const js = contents.length
  let gzip9
  if (evidence === undefined) {
    gzip9 = gzipSync(contents, { level: 9 }).length
  } else {
    assert.equal(evidence.artifacts.length, 1)
    const [entry] = evidence.artifacts
    assert(entry.initial && entry.imports.length === 0)
    assert.equal(evidence.external.length + evidence.assets.length, 0)
    assert.equal(entry.bytes, js)
    assert.equal(entry.hash, checksum)
    assert(Number.isSafeInteger(entry.gzip9) && entry.gzip9 > 0)
    gzip9 = entry.gzip9
  }
  return { js, gzip9, hash: checksum.slice('sha256:'.length) }
}

export function importsOf(contents) {
  const { program, errors } = parseSync('deployment.mjs', contents)
  if (errors.length) throw errors[0]
  const imports = new Map(),
    properties = new Set()
  for (const s of program.body)
    if (s.type === 'ImportDeclaration') {
      for (const spec of s.specifiers) {
        if (spec.type !== 'ImportSpecifier') continue
        imports.set(spec.local.name, s.source.value + '#' + spec.imported.name)
      }
    }
  function inspect(node) {
    if (!node || typeof node !== 'object') return
    if (node.type === 'MemberExpression' && node.computed && imports.has(node.object.name))
      properties.add(imports.get(node.object.name) + '#' + node.property.value)
    for (const item of Object.values(node)) inspect(item)
  }
  inspect(program)
  return { names: new Set(imports.values()), properties }
}
export async function buildDeployment({
  dir,
  bundle,
  plan,
  contents,
  platform = 'browser',
  splitting = false,
}) {
  const actual = importsOf(contents)
  const result = await build({
    absWorkingDir: dir,
    stdin: { resolveDir: dir, contents, sourcefile: 'deployment.mjs' },
    platform,
    ...(platform === 'node' ? { mainFields: ['module', 'main'] } : {}),
    conditions: [...plan.target.conditions],
    format: 'esm',
    target: 'es2021',
    bundle: true,
    minify: true,
    treeShaking: true,
    metafile: true,
    splitting,
    write: false,
    outdir: 'build',
    logLevel: 'silent',
  })
  const bundledAt = performance.now()
  const external = [],
    assets = [],
    artifacts = [],
    all = new Set()
  for (const file of result.outputFiles) {
    const path = relative(dir, file.path)
    const meta = result.metafile.outputs[path]
    const imports = []
    for (const dep of meta.imports) (dep.external ? external : imports).push(dep.path)
    const inputs = Object.fromEntries(
      Object.entries(meta.inputs)
        .filter(([, v]) => v.bytesInOutput > 0)
        .map(([k, v]) => [k, v.bytesInOutput]),
    )
    // A shared helper-only chunk may have no contributing module. Still charge all of its bytes.
    if (!Object.keys(inputs).length) inputs['<esbuild>'] = file.contents.length
    for (const key of Object.keys(inputs)) all.add(key)
    if (!path.endsWith('.js')) {
      assets.push(path)
      continue
    }
    artifacts.push({
      path,
      bytes: file.contents.length,
      gzip9: gzipSync(file.contents, { level: 9 }).length,
      hash: hash(file.contents),
      initial: meta.entryPoint === 'deployment.mjs',
      imports,
      inputs,
    })
  }
  const entryImports = result.metafile.inputs['deployment.mjs'].imports
  const planned = bundle.emit(plan)
  assert(planned.ok)
  const entry = planned.value.entries[0].contents
  const expected = importsOf(entry)
  const resolved = Object.create(null),
    bindings = []
  // Audit extra named, namespace and side-effect imports even when they supply no planned binding.
  for (const name of actual.names) if (!expected.names.has(name)) bindings.push('unexpected:' + name)
  const expectedModules = new Set([...expected.names].map((k) => k.split('#')[0]))
  for (const dep of entryImports)
    if (!expectedModules.has(dep.original)) bindings.push('unexpected:' + dep.path)
  // Ignore outer whitespace (e.g. an editor's final newline). A new namespace, re-export
  // or changed initializer can reuse the exact same resolved package and names.
  // Check the entry in addition to the independent file and binding evidence.
  if (contents.trim() !== entry.trim()) bindings.push('unexpected:deployment.mjs')
  const manifest = JSON.parse(readFileSync(resolve(dir, 'node_modules/everlight-engine/package.json')))
  const providers = [
    ...bundle.catalog().providers,
    ...plan.providers.filter((p) => p.package !== 'everlight-engine'),
  ]
  for (const p of providers) {
    const spec = p.entry.module,
      identifier = spec + '#' + p.entry.name
    if (p.package === 'everlight-engine') {
      assert.equal(manifest.version, p.release)
      const entry = manifest.exports['.' + spec.slice(p.package.length)]
      const file = 'node_modules/everlight-engine/' + entry.import.slice(2)
      const dep = entryImports.find((d) => d.original === spec)
      if (dep) assert.equal(dep.path, file)
      resolved[spec] = p.family === 'port' ? file.replace('/bundle/', '/operation/') : file
    } else {
      const dep = entryImports.find((d) => d.original === spec)
      if (!dep) continue
      const path = dep.path
      // An implicit host binding carries the unit revision, not an npm version.
      // A registered package can expose the same provider at its root or a subpath.
      const host = p.group === 'host' && p.package === spec && p.release === p.integrity
      if (!host && !spec.startsWith('./')) {
        assert(spec === p.package || spec.startsWith(p.package + '/'))
        assert(path.startsWith('node_modules/' + p.package + '/'))
        const installed = JSON.parse(
          readFileSync(resolve(dir, 'node_modules', p.package, 'package.json')),
        )
        assert.equal(installed.name, p.package)
        assert.equal(installed.version, p.release)
      }
      if (!host && p.integrity.startsWith('sha256:'))
        assert.equal(hash(readFileSync(resolve(dir, path))), p.integrity)
      // A re-export can forward to a different contributing file.
      const queue = new Set([path])
      for (const id of queue) {
        if (all.has(id)) {
          resolved[spec] = id
          break
        }
        for (const edge of result.metafile.inputs[id]?.imports ?? [])
          if (!edge.external) queue.add(edge.path)
      }
    }
    if (
      actual.names.has(identifier) &&
      (p.family !== 'port' ||
        p.package !== 'everlight-engine' ||
        actual.properties.has(identifier + '#' + p.id))
    )
      bindings.push(bundle.identity(p))
  }
  const trace = Object.create(null)
  for (const [file, input] of Object.entries(result.metafile.inputs)) {
    for (const dep of input.imports) {
      if (!dep.original || dep.original.startsWith('.') || !all.has(dep.path)) continue
      ;(trace[dep.original] ??= []).push({ from: file, to: dep.path, kind: dep.kind })
    }
  }
  const evidence = {
    fingerprint: plan.fingerprint,
    bindings,
    external,
    artifacts,
    assets,
    resolved,
    trace,
    executed: false,
  }
  return { files: result.outputFiles, metafile: result.metafile, evidence, bundledAt }
}
