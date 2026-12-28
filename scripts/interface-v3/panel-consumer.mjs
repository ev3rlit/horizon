// After npm run test:ui:consumer and npm --prefix packages/editor run build:panels.
// Run in a new directory with no repository tsconfig, ambient modules or registry access.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  readFileSync,
  realpathSync,
  writeFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  copyFileSync,
  existsSync,
} from 'node:fs'
import { join, resolve, relative, basename } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { parseSync } from 'rolldown/utils'
import { buildSync } from 'esbuild'

const root = resolve('examples/interface-v3/panels')
const results = resolve('artifacts/semantic-spatial-interface/v3/panels/consumer')
const staging = realpathSync(mkdtempSync(join(tmpdir(), 'panel-consumer-')))
const frozen = '3bb6497d'
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const save = (name, data) =>
  writeFileSync(join(results, name + '.json'), JSON.stringify(data, null, 2) + '\n')
const npm = (cwd, ...args) =>
  execFileSync(
    'npm',
    [...args, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--silent'],
    {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        npm_config_cache: join(staging, 'cache'),
        npm_config_update_notifier: 'false',
      },
    },
  ).trim()
const pack = (path) => join(staging, npm(staging, 'pack', resolve(path)))
const paths = [
  'package.json',
  'packages/engine/src',
  'packages/editor/src',
  'packages/foundation/src',
  'desktop',
  'packages/editor/package.json',
  'packages/foundation/package.json',
]
const changes = execFileSync('git', ['diff', '--name-only', frozen, '--', ...paths], {
  encoding: 'utf8',
}).trim()
const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '--', ...paths], {
  encoding: 'utf8',
}).trim()
assert.equal(untracked, '', 'New product dependencies need a new baseline')
assert.equal(changes, '', 'Re-freeze the public base and rerun every consumer')
mkdirSync(results, { recursive: true })
mkdirSync(join(root, 'kits'), { recursive: true })
const engine = JSON.parse(readFileSync('package.json', 'utf8'))
const entries = []
const allowed = new Set([
  '@everlight/editor/panels',
  'everlight-engine/ui',
  'everlight-engine/ui/authoring',
  'everlight-engine/result',
  'everlight-engine/operation',
])
const runtimeDenied =
  /(?:\/editor\/(?:src|tests)|\/editor\/registry\.|\/editorPanels\.|\.tsx$|\/react\/|\/examples\/|\/editor\/(?:project|session)\.js$)/
function verifySource(text, team) {
  const parsed = parseSync('entry.ts', text)
  assert.equal(parsed.errors.length, 0)
  const modules = parsed.program.body.filter((node) => node.source).map((node) => node.source.value)
  // An operation tag such as 'document.revision' is literal data. Inspect executable
  // references instead of rejecting text containing the same words.
  const blocked = new Set([
    'window',
    'globalThis',
    'document',
    'require',
    'eval',
    'Function',
    'editorPanels',
    'derivePanel',
    'panelSlot',
    'panelView',
    'defineTool',
  ])
  function visit(node, parent) {
    if (!node || typeof node !== 'object') return
    assert.notEqual(node.type, 'ImportExpression')
    if (node.type === 'Identifier' && blocked.has(node.name)) {
      const property =
        parent?.type === 'Property' && parent.key === node && !parent.computed && !parent.shorthand
      assert(property, 'Blocked authoring reference: ' + node.name)
    }
    for (const child of Object.values(node)) visit(child, node)
  }
  visit(parsed.program)
  for (const path of modules) {
    if (/^\.\/[A-Za-z0-9_-]+\.js$/.test(path)) continue
    assert(allowed.has(path) || (team === 'everlight' && path === '@everlight/foundation/tools'), path)
  }
  return modules.filter((p) => p.startsWith('./')).map((p) => basename(p, '.js') + '.ts')
}
function copyTree(entry, where, team, seen = new Set()) {
  if (seen.has(entry)) return seen
  seen.add(entry)
  const path = join(root, entry)
  const text = readFileSync(path, 'utf8')
  const files = verifySource(text, team)
  copyFileSync(path, join(where, entry))
  for (const file of files) copyTree(file, where, team, seen)
  return seen
}
for (const bad of [
  "import {editorPanels} from '@everlight/editor/project'",
  "import '@everlight/foundation/tools'",
  "import '../../src/registry.js'",
  "import 'react'",
  "derivePanel({from:'console'})",
  "panelSlot('inspector')",
  'editorPanels.find(Boolean)',
  "panelView({adapter:'viewport'})",
  "defineTool({presentation:'inspector'})",
  "document.querySelector('x')",
  "import('react')",
  'globalThis.editorMetrics()',
  "import {x} from '@everlight/editor/src/model/editor'",
])
  assert.throws(() => verifySource(bad, 'user'))
try {
  const base = [
    resolve('artifacts', engine.name + '-' + engine.version + '.tgz'),
    pack('packages/editor'),
    ...[
      '@noble/hashes',
      'zod',
      'yaml',
      'jsonc-parser',
      'temporal-polyfill',
      'temporal-spec',
      'temporal-utils',
    ].map((name) => pack('node_modules/' + name)),
  ]
  const foundation = pack('packages/foundation')
  save('releases', {
    frozen,
    hashes: Object.fromEntries([...base, foundation].map((p) => [basename(p), hash(p)])),
  })
  for (const task of ['a', 'b', 'c'])
    for (const team of ['everlight', 'user']) {
      const name = task + '-' + team
      const path = join(staging, name)
      mkdirSync(path)
      writeFileSync(join(path, 'package.json'), '{"type":"module","private":true}')
      npm(path, 'install', '--legacy-peer-deps', ...base, ...(team === 'user' ? [] : [foundation]))
      if (team === 'user') assert(!existsSync(join(path, 'node_modules/@everlight/foundation')))
      const sources = [...copyTree(name + '.ts', path, team)]
      execFileSync(
        process.execPath,
        [
          resolve('node_modules/typescript/bin/tsc'),
          '--target',
          'es2023',
          '--module',
          'nodenext',
          '--strict',
          '--outDir',
          'out',
          name + '.ts',
        ],
        { cwd: path, stdio: 'inherit' },
      )
      const entry = 'out/' + name + '.js'
      const { metafile } = buildSync({
        absWorkingDir: path,
        entryPoints: [entry],
        metafile: true,
        write: false,
        format: 'esm',
        platform: 'browser',
        bundle: true,
      })
      const contributed = Object.entries(Object.values(metafile.outputs)[0].inputs).filter(
        ([, v]) => v.bytesInOutput > 0,
      )
      const readModule =
        `import {registerHooks} from 'node:module'
      import {writeFileSync} from 'node:fs'
      import {fileURLToPath} from 'node:url'
      const modules=new Set()
      registerHooks({resolve(spec,ctx,next){const r=next(spec,ctx);if(r.url.startsWith('file:'))modules.add(fileURLToPath(r.url));return r}})
      const {kit}=await import('./` +
        entry +
        `')
      writeFileSync('runtime.json',JSON.stringify([...modules]))
      writeFileSync('kit.json',kit)
    `
      execFileSync(process.execPath, ['--input-type=module', '-e', readModule], {
        cwd: path,
        env: { PATH: process.env.PATH },
      })
      const loaded = JSON.parse(readFileSync(join(path, 'runtime.json'))).map((p) => relative(path, p))
      const modules = new Set([...Object.keys(metafile.inputs), ...loaded])
      for (const id of modules) {
        assert.ok(!id.startsWith('../') && !runtimeDenied.test('/' + id), id)
        if (id.includes('@everlight/editor/'))
          assert.match(
            id,
            /^node_modules\/@everlight\/editor\/authoring\/dist\/(?:panels\.js|bound-source\/[^/]+\.js)$/,
          )
        if (team === 'user') assert(!id.includes('@everlight/foundation/'))
      }
      copyFileSync(resolve('scripts/interface-v3/panel-ports.mjs'), join(path, 'out', 'probe.mjs'))
      execFileSync(process.execPath, ['out/probe.mjs', name], { cwd: path, stdio: 'inherit' })
      const file = join(path, 'kit.json')
      const library = JSON.parse(readFileSync(file, 'utf8'))
      assert.equal(library.boundPanels.length, 1)
      const [panel] = library.boundPanels
      assert.equal(panel.version, 1)
      assert(!entries.some((row) => row.id === panel.id))
      if (team === 'user') assert.deepEqual(panel.plan, entries.at(-1).plan)
      const destination = join(root, 'kits', name + '.json')
      if (process.argv.includes('--write')) copyFileSync(file, destination)
      else assert.equal(hash(file), hash(destination))
      save(name, { sources, loaded, contributed, metafile })
      entries.push({
        name,
        id: panel.id,
        plan: panel.plan,
        packageHash: hash(file),
        modules: modules.size,
        esm: loaded.length,
        contributed: contributed.length,
        sourceHashes: Object.fromEntries(sources.map((s) => [s, hash(join(path, s))])),
      })
      console.log('PASS', name, panel.id, modules.size, 'modules', loaded.length, 'loaded')
    }
  save('summary', { base: frozen, changes, untracked, entries })
} finally {
  rmSync(staging, { recursive: true, force: true })
}
