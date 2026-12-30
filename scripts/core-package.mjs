import { standardSchemas } from 'everlight-engine/schemas'
import { writeNotices } from './notices.mjs'
import { coreEntries } from './core-entries.mjs'
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, posix, resolve } from 'node:path'

// Pack a library with no dependency on a desktop shell or graphics API.
const manifest = JSON.parse(await readFile('package.json', 'utf8'))
const { name, version, license } = manifest
const root = await mkdtemp(join(tmpdir(), 'everlight-core-'))
try {
  await mkdir('artifacts', { recursive: true })
  const pkg = {
    name,
    version,
    license,
    private: true,
    type: 'module',
    ...coreEntries(manifest),
    dependencies: {
      '@noble/hashes': manifest.dependencies['@noble/hashes'],
      zod: manifest.dependencies.zod,
      'temporal-polyfill': manifest.dependencies['temporal-polyfill'],
      'jsonc-parser': manifest.dependencies['jsonc-parser'],
      yaml: manifest.dependencies.yaml,
    },
  }
  await writeFile(join(root, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
  for (const dir of ['dist/core', 'packages/engine/src'])
    await cp(dir, join(root, dir), { recursive: true })
  // Ship only the shared CPU math primitives. Loading an operation in Node
  // should not require installing a renderer or its type declarations.
  await build({
    entryPoints: ['dist/core/spatial/math.js'],
    outfile: join(root, 'dist/core/spatial/math.js'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node24',
  })
  await cp('examples/studio/worlds', join(root, 'worlds'), { recursive: true })
  // Standalone renderer projects can have their own dependencies and caches.
  // Ship just the headless entry points supported by this package.
  for (const file of [
    'check-world.mjs',
    'cloud-light.mjs',
    'compile.mjs',
    'headless.mjs',
    'metrics/headless.mjs',
    'multi-world-runtime/headless.mjs',
    'multi-world-runtime/project.yaml',
    'multi-world-runtime/room.runtime.json',
    'multi-world-runtime/room.requests.json',
    'multi-world-runtime/damage.tests.yaml',
  ]) {
    // The package publishes sample worlds at its root, not in the Studio demo.
    const text = await readFile(join('examples', file), 'utf8')
    await mkdir(dirname(join(root, 'examples', file)), { recursive: true })
    await writeFile(join(root, 'examples', file), text.replaceAll('./studio/worlds/', '../worlds/'))
  }
  // Both programs use the installed engine and trusted registrations.
  // Only the language server imports the bundled protocol implementation.
  await build({
    entryPoints: ['scripts/inspect-game.ts', 'scripts/language-server.ts'],
    outdir: join(root, 'scripts'),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    external: Object.keys(pkg.dependencies),
    banner: {
      js: '#!/usr/bin/env node\nimport { createRequire as nodeRequire } from "node:module"; const require = nodeRequire(import.meta.url);',
    },
    plugins: [
      {
        name: 'everlight-exports',
        setup(ctx) {
          const api = new Map([
            ['authoring', 'authoring'],
            ['schemas', 'schemas'],
            ['metrics', 'metrics'],
            ['language', 'language'],
            ['review', 'review'],
            ['composition', 'composition'],
            ['chrono', 'time'],
            ['game-data', 'game-data'],
            ['scenario', 'scenario'],
            ['tasks', 'tasks'],
            ['domains', 'domains'],
            ['intent', 'intent'],
            ['network', 'network'],
            ['ai', 'ai'],
            ['persistence', 'persistence'],
            ['plugins', 'plugins'],
            ['gameplay', 'gameplay'],
            ['streaming', 'streaming'],
            ['trials', 'trials'],
            ['trials/node', 'trials/node'],
            ['units', 'units'],
            ['signals', 'signals'],
            ['physics', 'physics'],
            ['modeling', 'modeling'],
            ['scene', 'scene'],
            ['audio', 'audio'],
            ['vfx', 'vfx'],
            ['inspection', 'inspection'],
            ['field', 'field'],
            ['animation', 'animation'],
            ['ui', 'ui'],
            ['world', 'core'],
            ['compile', 'core'],
            ['time', 'core'],
          ])
          ctx.onResolve({ filter: /^(\.\.\/)+(packages\/)?engine\/src\// }, ({ path }) => {
            const module = path.split('/engine/src/')[1]
            const entry = api.get(module) ?? api.get(module.split('/')[0])
            if (!entry) throw Error('Inspector requires a public subpath for ' + path)
            return { path: name + '/' + entry, external: true }
          })
        },
      },
    ],
  })
  for (const doc of [
    ...standardSchemas.entries.map((entry) => 'schemas/' + entry.id + '.schema.json'),
    'guides/architecture/multicore.ko.md',
    'guides/language/schemas.ko.md',
    'guides/language/domains.ko.md',
    'guides/language/intent.ko.md',
    'guides/gameplay/network.ko.md',
    'guides/gameplay/ai.ko.md',
    'guides/gameplay/persistence.ko.md',
    'guides/tools/language-server.ko.md',
    'guides/language/plugins.ko.md',
    'guides/gameplay/gameplay.ko.md',
    'schemas/gameplay/definition.schema.json',
    'guides/gameplay/streaming.ko.md',
    'guides/tools/trials.ko.md',
    'guides/language/units.ko.md',
    'guides/language/signals.ko.md',
    'guides/gameplay/physics.ko.md',
    'guides/presentation/modeling.ko.md',
    'guides/presentation/scene.ko.md',
    'guides/presentation/audio.ko.md',
    'guides/presentation/vfx.ko.md',
    'guides/tools/inspection.ko.md',
    'guides/world/field.ko.md',
    'guides/presentation/animation.ko.md',
    'guides/presentation/game-ui.ko.md',
    'guides/language/composition.ko.md',
    'guides/language/algebra.ko.md',
    'guides/language/time-and-data.ko.md',
    'features/reactive-context/api.ko.md',
    'features/metrics/api.ko.md',
    'features/declaration-api/README.md',
    'features/declaration-api/proposal.ko.md',
    'features/declaration-api/public-api.json',
    'features/declaration-api/measurements.ko.md',
  ])
    await cp('docs/' + doc, join(root, 'docs', doc))
  // Ship the Go source with the CLI. No install hook, binary download or host
  // dependency is needed to consume a compiled catalog.
  for (const file of [
    'scripts/game-data.mjs',
    'scripts/runtime-mcp.mjs',
    'scripts/runtime-interface.mjs',
    'tools/game-data/README.md',
    'tools/game-data/go.mod',
    'tools/game-data/go.sum',
    'tools/game-data/cmd',
    'tools/game-data/internal',
    'tools/game-data/schemas',
    'tools/game-data/src/gamedata-go',
    'tools/game-data/examples',
    'works/data',
    'works/grove.plugins.yaml',
    'works/grove.compose.yaml',
    'works/orchard.plugins.yaml',
    'works/orchard.scenario.yaml',
    'works/scout.intent.yaml',
    'works/expedition.yaml',
    'works/expedition.compose.yaml',
    'works/expedition.scenario.yaml',
    'works/expedition.clock.yaml',
    'works/expedition.replay.json',
    'works/sunbreak.replay.json',
    'works/deformation.compose.yaml',
    'works/deformation.replay.json',
  ]) {
    await cp(file, join(root, file), { recursive: true })
  }
  await cp('desktop/files.cjs', join(root, 'desktop/files.cjs'))
  await writeNotices(root, [
    ...Object.keys(pkg.dependencies),
    'three',
    'vscode-languageserver',
    'vscode-languageserver-textdocument',
    'vscode-languageserver-protocol',
    'vscode-languageserver-types',
    'vscode-jsonrpc',
  ])
  // The guide becomes the package README, so its links start at the root.
  const guides = 'docs/guides/architecture'
  const readme = await readFile(guides + '/core.ko.md', 'utf8')
  await writeFile(
    join(root, 'README.md'),
    readme.replace(/\]\((\.\.?\/[^)]+)\)/g, (_, link) => '](' + posix.join(guides, link) + ')'),
  )
  execFileSync(
    process.execPath,
    [
      process.env.npm_execpath,
      'pack',
      root,
      '--pack-destination',
      resolve('artifacts'),
      '--ignore-scripts',
    ],
    { stdio: 'inherit' },
  )
} finally {
  await rm(root, { recursive: true, force: true })
}
