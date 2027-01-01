import { execFileSync } from 'node:child_process'
import { chmod, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { build } from 'esbuild'
import { tsImport } from 'tsx/esm/api'

const here = import.meta.dirname
const root = resolve(here, '../..')
const output = join(root, 'artifacts/cli')
await mkdir(output, { recursive: true })
const temp = await mkdtemp(join(output, 'build-'))
const pkg = join(temp, 'package')
const manifest = JSON.parse(await readFile(join(here, 'package.json'), 'utf8'))
const engine = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const api = new Map([
  ['authoring', 'authoring'],
  ['review', 'review'],
  ['language', 'language'],
  ['schemas', 'schemas'],
  ['plugins', 'plugins'],
  ['gameplay', 'gameplay'],
  ['persistence', 'persistence'],
  ['result', 'result'],
  ['composition', 'composition'],
  ['collections', 'collections'],
  ['clock', 'time'],
  ['chrono', 'time'],
  ['scenario', 'scenario'],
  ['game-data', 'game-data'],
  ['world', 'core'],
  ['live', 'live'],
  ['worlds', 'worlds'],
  ['compile', 'core'],
  ['runtime', 'core'],
  ['declaration', 'runtime'],
  ['elevation', 'core'],
  ['time', 'core'],
  ['shot', 'core'],
  ['policy', 'core'],
  ['tasks', 'tasks'],
  ['ui', 'ui'],
  ['context', 'context'],
  ['input', 'input'],
  ['device', 'device'],
  ['context-tools', 'context-tools'],
  ['localization', 'localization'],
  ['domains', 'domains'],
  ['intent', 'intent'],
  ['ai', 'ai'],
  ['network', 'network'],
  ['streaming', 'streaming'],
  ['units', 'units'],
  ['field', 'field'],
  ['observation/analysis/index', 'observation/analysis'],
  ['physics', 'physics'],
  ['inspection', 'inspection'],
  ['modeling', 'modeling'],
  ['audio', 'audio'],
  ['vfx', 'vfx'],
  ['animation', 'animation'],
  ['signals', 'signals'],
  ['trials', 'trials'],
  ['testing', 'testing'],
  ['trials/node', 'trials/node'],
])
function exportPath(path) {
  const part = path.split('/engine/src/')[1].replace(/\.js$/, '')
  const entry = api.get(part) ?? api.get(part.split('/')[0])
  if (!entry || !engine.exports['./' + entry]) throw Error('Missing public engine export for ' + path)
  return engine.name + '/' + entry
}
// Follow esbuild's real output graph. Shared chunks, including circular
// imports, must obey the same boundaries as the public entry using them.
function checkEntrypoints({ outputs }) {
  const entries = {}
  for (const [path, file] of Object.entries(outputs)) {
    if (!file.entryPoint) continue
    const name = file.entryPoint.split('/').at(-1).replace(/\.ts$/, '')
    const visited = new Set(),
      hostModules = new Set()
    function inspect(key) {
      if (visited.has(key)) return
      visited.add(key)
      const chunk = outputs[key]
      if (!chunk) throw Error('Missing output ' + key)
      if (
        name !== 'workspace' &&
        Object.keys(chunk.inputs).some((src) => /packages\/cli\/src\/(workspace|layout)\.ts$/.test(src))
      )
        throw Error('Workspace reached from ' + name)
      if (
        name !== 'audio' &&
        Object.keys(chunk.inputs).some((src) => /packages\/cli\/src\/audio\.ts$/.test(src))
      )
        throw Error('Offline audio reached from ' + name)
      if (
        name !== 'cinematic' &&
        Object.keys(chunk.inputs).some((src) => /packages\/cli\/src\/cinematic\.ts$/.test(src))
      )
        throw Error('Local cinematic command reached from ' + name)
      if (
        name !== 'capture' &&
        Object.keys(chunk.inputs).some((src) =>
          /packages\/cli\/src\/(capture|viewport-output|png-readback|recording)\.ts$/.test(src),
        )
      )
        throw Error('Capture reached from ' + name)
      for (const dep of chunk.imports) {
        if (dep.external) {
          if (
            dep.path.startsWith('node:') ||
            dep.path === engine.name + '/trials/node' ||
            dep.path === '@everlight/cinematic-production/node'
          )
            hostModules.add(dep.path)
        } else if (dep.kind !== 'dynamic-import') inspect(dep.path)
      }
    }
    inspect(path)
    if (!['main', 'node', 'cinematic'].includes(name) && hostModules.size)
      throw Error(name + ' imports Node modules ' + [...hostModules].join(', '))
    entries[name] = { chunks: visited.size, node: [...hostModules].sort() }
  }
  return entries
}
try {
  if (manifest.dependencies[engine.name] !== engine.version)
    throw Error('Check the CLI engine dependency against ' + engine.version)
  const response = await build({
    absWorkingDir: root,
    entryPoints: Object.fromEntries(
      ['main', 'index', 'node', 'cli', 'workspace', 'audio', 'capture'].map((id) => [
        id === 'main' ? 'everlight' : id,
        join(here, 'src', id + '.ts'),
      ]),
    ),
    outdir: join(pkg, 'dist'),
    outExtension: { '.js': '.mjs' },
    platform: 'node',
    format: 'esm',
    target: 'node24',
    bundle: true,
    splitting: true,
    packages: 'external',
    // The root TypeScript config maps this package name to the source barrel.
    // Keep the shared CLI/MCP adapter on the installed engine at runtime.
    external: [
      'everlight-engine/interface',
      'everlight-engine/result',
      '@everlight/cinematic-production',
    ],
    metafile: true,
    plugins: [
      {
        name: 'public-engine',
        setup(ctx) {
          ctx.onResolve({ filter: /\/engine\/src\// }, ({ path }) => ({
            path: exportPath(path),
            external: true,
          }))
        },
      },
    ],
  })
  for (const file of Object.keys(response.metafile.inputs)) {
    if (/^(src|packages\/(engine|game-ui|reference|scene)|examples\/studio|node_modules)\//.test(file))
      throw Error('Unexpected bundled dependency: ' + file)
  }
  for (const file of Object.values(response.metafile.outputs))
    for (const dep of file.imports)
      if (
        dep.external &&
        !dep.path.startsWith('node:') &&
        !manifest.dependencies[dep.path.split('/')[0]] &&
        !(
          (dep.path === '@everlight/cinematic-production' ||
            dep.path.startsWith('@everlight/cinematic-production/')) &&
          manifest.peerDependencies['@everlight/cinematic-production']
        )
      )
        throw Error('Undeclared dependency: ' + dep.path)
  const entries = checkEntrypoints(response.metafile)
  const bin = join(pkg, manifest.bin.everlight)
  await writeFile(bin, '#!/usr/bin/env node\n' + (await readFile(bin, 'utf8')))
  await chmod(bin, 0o755)

  // Emit into a disposable tree so compiler inputs never write beside engine sources.
  execFileSync(
    process.execPath,
    [
      join(root, 'node_modules/typescript/bin/tsc'),
      '-p',
      join(here, 'tsconfig.json'),
      '--declaration',
      '--emitDeclarationOnly',
      '--noEmit',
      'false',
      '--rootDir',
      root,
      '--outDir',
      join(temp, 'types'),
    ],
    { cwd: root, stdio: 'inherit' },
  )
  const types = join(pkg, 'types')
  const generated = join(temp, 'types', relative(root, here), 'src')
  await mkdir(types)
  // The adapter is the only declaration permitted to cross into engine
  // types. Resolve its package spelling before walking the public graph.
  await writeFile(
    join(generated, 'core.d.ts'),
    "export * from 'everlight-engine/composition'\nexport type { Diagnostic } from 'everlight-engine/authoring'\nexport type { Migrations } from 'everlight-engine/persistence'\nexport type { TrialPool } from 'everlight-engine/trials'\nexport type { Session as InputSession, Permission as InputPermission } from 'everlight-engine/input'\nexport type { AudioPort } from 'everlight-engine/audio'\nexport type { Renderer, World } from 'everlight-engine/core'\nexport type PluginRegistry = ReturnType<typeof import('everlight-engine/plugins').registry>\n",
  )
  // Both runtime adapters expose the same SDK types. Keep the smaller command
  // adapter on the public type boundary when publishing the protocol declarations.
  await writeFile(join(generated, 'core-command.d.ts'), "export * from './core.js'\n")
  const roots = Object.values(manifest.exports).map(({ types: entry }) =>
    join(generated, relative(types, join(pkg, entry))),
  )
  const files = execFileSync(
    process.execPath,
    [
      join(root, 'node_modules/typescript/bin/tsc'),
      '--ignoreConfig',
      '--listFilesOnly',
      '--target',
      'es2023',
      '--module',
      'NodeNext',
      '--types',
      'node',
      ...roots,
    ],
    { cwd: root, encoding: 'utf8' },
  )
    .trim()
    .split(/\r?\n/)
  const declarations = []
  for (const file of files) {
    if (relative(temp, file).startsWith('..')) continue
    const name = relative(generated, file)
    if (name.startsWith('..') || !name.endsWith('.d.ts'))
      throw Error('Private declaration dependency: ' + name)
    await cp(file, join(types, name))
    declarations.push(name)
  }
  for (const file of roots) {
    if (!declarations.includes(relative(generated, file))) throw Error('Missing SDK declaration ' + file)
  }
  const { scripts: _, ...distribution } = manifest
  await writeFile(join(pkg, 'package.json'), JSON.stringify(distribution, null, 2) + '\n')
  await copyFile(join(here, 'README.md'), join(pkg, 'README.md'))
  await cp(join(here, 'examples'), join(pkg, 'examples'), { recursive: true })
  const { inventoryDocument } = await tsImport(
    '../../examples/reactive-context/workbench.ts',
    import.meta.url,
  )
  await writeFile(
    join(pkg, 'examples/forge.context.json'),
    JSON.stringify(inventoryDocument, null, 2) + '\n',
  )
  const authored = join(pkg, 'examples/authoring')
  await mkdir(authored)
  for (const file of ['flight.world.json', 'recording.json'])
    await copyFile(join(root, 'docs/measurements/semantic-kernel/authoring', file), join(authored, file))
  for (const file of ['health.mts', 'health.tests.yaml', 'wrong-hit.tests.yaml'])
    await copyFile(
      join(root, 'docs/features/testing-framework/examples', file),
      join(pkg, 'examples', file),
    )
  await cp(join(here, 'guides'), join(pkg, 'guides'), { recursive: true })
  await cp(join(here, 'completions'), join(pkg, 'completions'), { recursive: true })
  await copyFile(
    join(root, 'docs/features/spatial-editor/boreal.workspace.json'),
    join(pkg, 'examples/boreal.workspace.json'),
  )
  const [packed] = JSON.parse(
    execFileSync(
      'npm',
      [
        'pack',
        pkg,
        '--pack-destination',
        output,
        '--cache',
        join(temp, 'npm-cache'),
        '--ignore-scripts',
        '--offline',
        '--json',
      ],
      { cwd: temp, encoding: 'utf8' },
    ),
  )
  const generatedFiles = await readdir(join(pkg, 'dist'))
  const target = join(output, 'dist')
  await cp(join(pkg, 'dist'), target, { recursive: true })
  // Discard obsolete esbuild chunks from previous builds in our private output only.
  for (const file of await readdir(target)) {
    if (/^chunk-[A-Z0-9]{8}\.mjs$/.test(file) && !generatedFiles.includes(file))
      await rm(join(target, file))
  }
  await writeFile(
    join(output, 'build.json'),
    JSON.stringify(
      {
        tarball: packed.filename,
        bytes: packed.size,
        entries,
        declarations: declarations.sort(),
        inputs: Object.keys(response.metafile.inputs),
        files: generatedFiles,
      },
      null,
      2,
    ) + '\n',
  )
  console.log(join(output, packed.filename))
} finally {
  await rm(temp, { recursive: true, force: true })
}
