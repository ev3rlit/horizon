// Run from the repository root with the path to a fresh consumer.json and optionally the source snapshot.
// Reinstall the lock in a second temporary directory. The original consumer is read-only.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const pairs = [
  ['@everlight/trajectory', 'predict', 'trajectory', 'predict'],
  ['everlight-engine/time', 'interval', 'time', 'loop'],
  ['@everlight/locomotion', 'gait', 'gait', 'stance'],
  ['@everlight/motion', 'markers', 'clip', 'event'],
  ['@everlight/motion-inspect', 'trace', 'inspect', 'dependencies'],
  ['@everlight/motion-policy', 'numeric', 'policy', 'project'],
]
const bundle = 'everlight-engine/bundle'
const focus = [...pairs.map(([root, path]) => root + '/' + path), bundle]
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
assert(process.argv[2], 'Usage: node audit-exports.mjs <consumer.json> [source snapshot]')
const record = json(process.argv[2])
const snapshot = resolve(process.argv[3] ?? '.')
const source = realpathSync(record.dir)
assert(!source.startsWith(realpathSync('.') + '/'))
assert.equal(sha(readFileSync(join(source, 'package-lock.json'))), record.lock)
const lock = json(join(source, 'package-lock.json')).packages
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'everlight-exports-')))
const cwd = join(scratch, 'consumer')
const env = { ...process.env, NODE_PATH: '', NODE_OPTIONS: '', LC_ALL: 'C' }
function run(cmd, args, input) {
  try {
    return execFileSync(cmd, args, { cwd, env, input, encoding: 'utf8', maxBuffer: 128 << 20 })
  } catch (error) {
    if (!args.includes('--traceResolution')) throw error
    // Trace output can exceed 50 MB. Keep the actual diagnostics in the failed audit.
    const diagnostics = error.stdout?.match(/^.*error TS\d+:.*$/gm)
    throw Error(diagnostics?.join('\n') || error.message)
  }
}
const original = (spec) => join(source, 'node_modules', spec)
const installed = (spec) => join(cwd, 'node_modules', spec)
const identity = (path) => {
  assert.equal(realpathSync(original(path)), original(path), path)
  assert.equal(realpathSync(installed(path)), installed(path), path)
  assert(readFileSync(original(path)).equals(readFileSync(installed(path))), path)
}

// Execute as a module from the clean consumer, without the repository's loader or aliases.
async function runtime(entries, focus, pairs, hidden) {
  const { default: assert } = await import('node:assert/strict')
  const { fileURLToPath } = await import('node:url')
  const resolved = {}
  for (const spec of entries) resolved[spec] = fileURLToPath(import.meta.resolve(spec))
  for (const spec of hidden)
    await assert.rejects(import(spec), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
  const values = {}
  for (const spec of focus) values[spec] = Object.keys(await import(spec))
  for (const [root, path, group, member] of pairs) {
    const leaf = await import(root + '/' + path)
    const original = (await import(root))[group]
    assert.equal(typeof leaf[member], 'function')
    for (const key of Object.keys(leaf)) {
      assert.equal(typeof leaf[key], 'function', key)
      assert.equal(leaf[key], original[key], root + '#' + group + '.' + key)
    }
  }
  console.log(JSON.stringify({ resolved, values }))
}

function types(entries, values, hidden, observer) {
  const names = new Map(Object.keys(entries).map((spec, i) => [spec, 'mod' + i]))
  const code = [
    ...Array.from(names, ([spec, name]) => 'import * as ' + name + ' from "' + spec + '"'),
    ...hidden.map(
      (spec) => '// @ts-expect-error Private paths must not resolve.\nimport "' + spec + '"',
    ),
    'type Check<T extends true> = T',
    'type Same<A, B> = [A] extends [B] ? [B] extends [A] ? true : false : false',
    'import { seal } from "everlight-engine/bundle/game"',
    'declare const sealed: ReturnType<typeof seal>',
    'declare const onEmit: NonNullable<Parameters<typeof sealed.create>[0]>["onEmit"]',
    'sealed.restore({}).dispose()',
    ...(observer ? [] : ['// @ts-expect-error The prior CLI exposes only the snapshot argument.']),
    'sealed.restore({}, {onEmit}).dispose()',
    '// @ts-expect-error The snapshot already owns its seed.',
    'sealed.restore({}, {seed: 4})',
    '// @ts-expect-error A non-callable observer is invalid.',
    'sealed.restore({}, {onEmit: 5})',
    ...Object.entries(values).map(([spec, keys]) => {
      const name = names.get(spec)
      const symbols = keys.map((k) => JSON.stringify(k)).join(' | ')
      return `type Match${name} = Check<Same<${symbols}, keyof typeof ${name}>>`
    }),
    ...pairs.flatMap(([root, path, group]) =>
      values[root + '/' + path].flatMap((key) => {
        const a = names.get(root) + '.' + group + '.' + key
        const b = names.get(root + '/' + path) + '.' + key
        return [
          'void (' + a + ' satisfies typeof ' + b + ')',
          'void (' + b + ' satisfies typeof ' + a + ')',
        ]
      }),
    ),
  ]
  writeFileSync(join(cwd, 'audit.mts'), code.join('\n') + '\n')
  for (const resolution of ['NodeNext', 'Bundler']) {
    const trace = run(resolve('node_modules/.bin/tsc'), [
      '--ignoreConfig',
      '--noEmit',
      '--strict',
      '--skipLibCheck',
      'false',
      '--noUncheckedSideEffectImports',
      '--types',
      'node',
      '--target',
      'es2023',
      '--module',
      resolution === 'Bundler' ? 'ESNext' : resolution,
      '--moduleResolution',
      resolution,
      '--traceResolution',
      'audit.mts',
    ])
    const targets = new Map(
      Array.from(
        trace.matchAll(/^======== Module name '([^']+)' was successfully resolved to '([^']+)'/gm),
        (m) => [m[1], m[2]],
      ),
    )
    for (const [spec, entry] of Object.entries(entries))
      assert.equal(targets.get(spec), installed(entry.types), resolution + ' ' + spec)
    for (const spec of hidden)
      assert(trace.includes("Module name '" + spec + "' was not resolved"), spec)
    console.error(
      resolution,
      names.size,
      'public declarations matched and',
      hidden.length,
      'private imports rejected',
    )
  }
}

function cli(index, api) {
  const describe = (verb, spec, fn) => {
    const doc = JSON.parse(
      run(process.execPath, [
        'node_modules/.bin/everlight',
        verb,
        'api',
        ...(fn ? [fn] : []),
        ...(spec ? ['--module', spec] : []),
        '--json',
      ]),
    )
    assert.equal(doc.ok, true, spec)
    return doc.value
  }
  const checks = []
  for (const [root, path, group, fn] of [...pairs, [bundle, '', '', 'plan']]) {
    const spec = path ? root + '/' + path : root
    const id = spec + '#' + fn
    const symbol = api.functions.find((x) => x.id === id)
    const overview = describe('get', spec)
    assert.equal(overview.module, spec)
    assert(
      overview.functions.some((section) => section.functions[fn] === symbol.summary),
      id,
    )
    const detail = describe('describe', spec, fn)
    assert.equal(detail.index.origin, 'project')
    assert.equal(detail.index.path, index)
    assert.equal(detail.index.fileHash, 'sha256:' + sha(readFileSync(index)))
    assert.equal(detail.index.hash, api.hash)
    const [item] = detail.items
    assert.equal(detail.items.length, 1)
    assert.equal(item.id, id)
    assert.equal(item.source, symbol.source.file + ':' + symbol.source.line)
    assert.deepEqual(
      item.signatures,
      symbol.signatures.map((x) => x.text),
    )
    if (group) {
      const alias = root + '#' + group + '.' + fn
      assert(item.aliases.includes(alias), id)
      const viaRoot = describe('describe', undefined, alias)
      assert.deepEqual(viaRoot.items, detail.items, alias)
      assert.equal(viaRoot.index.path, index)
    }
    checks.push({ id, source: item.source, signatures: item.signatures, aliases: item.aliases })
    console.error('CLI', id)
  }
  const id = bundle + '/game#seal().restore'
  const detail = describe('describe', undefined, id)
  const [item] = detail.items
  const owner = api.types.find((type) => type.id === 'packages/engine/src/bundle/game.ts#seal()')
  const member = owner.members.find((m) => m.name === 'restore')
  assert.equal(detail.index.path, index)
  assert.equal(detail.index.hash, api.hash)
  assert.equal(item.id, id)
  assert.equal(item.kind, 'method')
  assert.deepEqual(
    item.signatures,
    member.signatures.map((s) => s.text),
  )
  const observer = item.signatures.some((s) => s.includes('onEmit'))
  console.error('CLI', id, { observer })
  return { checks, observer }
}

try {
  mkdirSync(cwd)
  for (const file of ['package.json', 'package-lock.json'])
    copyFileSync(join(source, file), join(cwd, file))
  const packages = []
  for (const [path, { resolved, integrity }] of Object.entries(lock)) {
    if (!/^node_modules\/(everlight-engine|@everlight\/[^/]+)$/.test(path)) continue
    assert(resolved.startsWith('file:') && resolved.endsWith('.tgz'))
    const relative = resolved.slice(5)
    const copy = resolve(cwd, relative)
    assert(copy.startsWith(scratch + '/'))
    const tar = readFileSync(resolve(source, relative))
    assert.equal('sha512-' + createHash('sha512').update(tar).digest('base64'), integrity)
    mkdirSync(dirname(copy), { recursive: true })
    writeFileSync(copy, tar)
    packages.push({ name: path.slice('node_modules/'.length), integrity, copy })
  }
  assert.equal(packages.length, 11)
  run('npm', ['ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'])
  const entries = {}
  for (const pkg of packages) {
    const { name, copy } = pkg
    const files = run('tar', ['-tf', copy]).trim().split('\n')
    for (const file of files) {
      assert(file.startsWith('package/') && !file.includes('..'))
      identity(name + '/' + file.slice('package/'.length))
    }
    pkg.files = files.length
    delete pkg.copy
    const manifest = json(installed(name + '/package.json'))
    const folder =
      name === 'everlight-engine' ? snapshot : join(snapshot, 'packages', name.split('/')[1])
    const expected = json(join(folder, 'package.json'))
    if (name === 'everlight-engine') {
      // Headless packaging also publishes the two world data patterns.
      expected.exports['./worlds/*.json'] = './worlds/*.json'
      expected.exports['./worlds/relief/*.r16.gz'] = './worlds/relief/*.r16.gz'
    }
    for (const field of [
      'name',
      'version',
      'exports',
      'sideEffects',
      'peerDependencies',
      'peerDependenciesMeta',
    ])
      assert.deepEqual(manifest[field], expected[field], name + ' ' + field)
    assert.equal(manifest.name, name)
    assert.equal(manifest.version, lock['node_modules/' + name].version)
    pkg.version = manifest.version
    for (const [path, map] of Object.entries(manifest.exports)) {
      if (typeof map === 'string') continue // data assets, not ESM and declaration pairs
      assert.deepEqual(Object.keys(map), ['types', 'import'])
      const spec = name + path.slice(1)
      entries[spec] = {}
      for (const field of ['types', 'import']) {
        assert(files.includes('package/' + map[field].slice(2)), spec)
        entries[spec][field] = join(name, map[field])
      }
    }
  }
  const modules = Object.keys(entries)
  const selected = [...focus, ...modules.filter((m) => m.startsWith(bundle + '/'))]
  assert.equal(selected.length, 21)
  const hidden = [...selected.map((m) => entries[m].import), bundle + '/data']
  const program =
    'await (' + runtime.toString() + ')(...' + JSON.stringify([modules, selected, pairs, hidden]) + ')'
  const { resolved, values } = JSON.parse(run(process.execPath, ['--input-type=module'], program))
  for (const [spec, target] of Object.entries(entries))
    assert.equal(resolved[spec], installed(target.import))
  const index = installed('everlight-engine/dist/core/api.json')
  const api = json(index)
  const paths = json(join(snapshot, 'tsconfig.json')).compilerOptions.paths
  for (const [spec, keys] of Object.entries(values)) {
    const mod = api.modules.find((m) => m.path === spec)
    assert.deepEqual(paths[spec], ['./' + mod.source], spec)
    assert.equal(realpathSync(join(snapshot, mod.source)), join(snapshot, mod.source))
    entries[spec].source = mod.source
    assert.deepEqual(keys.sort(), mod.values.filter((k) => !k.includes('.')).sort(), spec)
  }
  console.error(
    packages.length,
    'tarballs',
    modules.length,
    'ESM resolutions',
    selected.length,
    'module imports',
  )
  const { checks: commands, observer } = cli(index, api)
  types(entries, values, hidden, observer)
  console.log(
    JSON.stringify(
      {
        revision: record.revision,
        lock: record.lock,
        node: process.version,
        packages,
        entries,
        hidden,
        values,
        index: api.hash,
        commands,
        observer,
      },
      null,
      2,
    ),
  )
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
