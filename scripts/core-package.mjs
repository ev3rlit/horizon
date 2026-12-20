import { writeNotices } from './notices.mjs'
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Pack a library with no dependency on a desktop shell or graphics API.
const manifest = JSON.parse(await readFile('package.json', 'utf8'))
const { name, version, license } = manifest
const entry = manifest.exports['./core']
const root = await mkdtemp(join(tmpdir(), 'everlight-core-'))
try {
  await mkdir('artifacts', { recursive: true })
  const pkg = {
    name,
    version,
    license,
    private: true,
    type: 'module',
    bin: {
      ...manifest.bin,
      'everlight-inspect': './scripts/inspect-game.mjs',
      'everlight-lsp': './scripts/language-server.mjs',
    },
    exports: {
      '.': entry,
      ...manifest.exports,
      './worlds/*.json': './worlds/*.json',
      './worlds/relief/*.r16.gz': './worlds/relief/*.r16.gz',
    },
    dependencies: {
      zod: manifest.dependencies.zod,
      'temporal-polyfill': manifest.dependencies['temporal-polyfill'],
      'jsonc-parser': manifest.dependencies['jsonc-parser'],
      yaml: manifest.dependencies.yaml,
    },
  }
  await writeFile(join(root, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
  for (const dir of ['dist/core', 'src/engine', 'worlds', 'examples'])
    await cp(dir, join(root, dir), { recursive: true })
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
            ['streaming', 'streaming'],
            ['trials', 'trials'],
            ['trials/node', 'trials/node'],
            ['units', 'units'],
            ['signals', 'signals'],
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
          ctx.onResolve({ filter: /^\.\.\/(src\/)?engine\// }, ({ path }) => {
            const module = path.split('/engine/')[1]
            const entry = api.get(module) ?? api.get(module.split('/')[0])
            if (!entry) throw Error('Inspector requires a public subpath for ' + path)
            return { path: name + '/' + entry, external: true }
          })
        },
      },
    ],
  })
  for (const doc of [
    'world.schema.json',
    'game.schema.json',
    'replay.schema.json',
    'recording.schema.json',
    'batch.schema.json',
    'delivery.schema.json',
    'clock.schema.json',
    'bundle.schema.json',
    'query.schema.json',
    'scenario.schema.json',
    'error.schema.json',
    'failures.schema.json',
    'changes.schema.json',
    'snapshot.schema.json',
    'task.schema.json',
    'domain.schema.json',
    'meter.schema.json',
    'motion.schema.json',
    'domains.ko.md',
    'intent.schema.json',
    'edit.schema.json',
    'intent.ko.md',
    'network.schema.json',
    'protocol.schema.json',
    'room.schema.json',
    'network.ko.md',
    'behavior.schema.json',
    'ai.ko.md',
    'persistence.schema.json',
    'save.schema.json',
    'persistence.ko.md',
    'language-server.ko.md',
    'plugins.schema.json',
    'pluginLock.schema.json',
    'plugins.ko.md',
    'streaming.schema.json',
    'streaming.ko.md',
    'trials.schema.json',
    'trialReport.schema.json',
    'trials.ko.md',
    'measure.schema.json',
    'units.ko.md',
    'signals.schema.json',
    'signals.ko.md',
    'audio.ko.md',
    'music.schema.json',
    'soundtrack.schema.json',
    'vfx.ko.md',
    'vfx.schema.json',
    'vfxSequence.schema.json',
    'emission.schema.json',
    'inspection.ko.md',
    'inspector.schema.json',
    'field.schema.json',
    'surface.schema.json',
    'field.ko.md',
    'track.schema.json',
    'clip.schema.json',
    'blendTree.schema.json',
    'playhead.schema.json',
    'skeleton.schema.json',
    'rig.schema.json',
    'animation.ko.md',
    'ui.schema.json',
    'game-ui.ko.md',
    'composition.ko.md',
    'algebra.ko.md',
    'time-and-data.ko.md',
  ])
    await cp('docs/' + doc, join(root, 'docs', doc))
  // Ship the Go source with the CLI. No install hook, binary download or host
  // dependency is needed to consume a compiled catalog.
  for (const file of [
    'scripts/game-data.mjs',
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
    'vscode-languageserver',
    'vscode-languageserver-textdocument',
    'vscode-languageserver-protocol',
    'vscode-languageserver-types',
    'vscode-jsonrpc',
  ])
  const readme = await readFile('docs/core.ko.md', 'utf8')
  await writeFile(
    join(root, 'README.md'),
    readme.replace(/\]\((composition|time-and-data)\.ko\.md\)/g, '](docs/$1.ko.md)'),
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
