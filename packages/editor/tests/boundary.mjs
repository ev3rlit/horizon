// Use a private build tree with no editor files. Never rebuild dist/core,
// update a shared package tarball, or launch Electron on a user's profile.
import { cp, mkdir, mkdtemp, readdir, symlink, writeFile, readFile, rm } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync, spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const base = join(root, 'artifacts/editor')
await mkdir(base, { recursive: true })
const dir = await mkdtemp(join(base, 'boundary-'))
const cwd = join(dir, 'source'),
  tmp = join(dir, 'tmp'),
  profile = join(dir, 'profile')
console.log('Artifacts', dir)
const result = {
  head: execFileSync('git', ['log', '-1', '--oneline'], { cwd: root, encoding: 'utf8' }).trim(),
  node: process.version,
}
const env = {
  ...process.env,
  OUT: join(dir, 'player'),
  TMPDIR: tmp,
  EDITOR_BOUNDARY_PROFILE: profile,
  npm_config_prefer_offline: 'true',
  npm_config_fetch_retries: '1',
}
for (const key of [
  'npm_config_local_prefix',
  'npm_config_workspace',
  'npm_config_workspaces',
  'npm_config_prefix',
  'npm_config_user_agent',
])
  delete env[key]
async function run(label, args) {
  const vars = { ...env }
  if (label === 'consumer') vars.TMPDIR = process.env.TMPDIR || '/tmp'
  if (label === 'ui-player') {
    const { name, version } = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'))
    vars.ASAR = join(cwd, 'artifacts', name + '-' + version + '.asar')
    vars.OUT = join(dir, 'hud')
    vars.EDITOR_BOUNDARY_PROFILE = join(profile, 'hud')
  }
  const output = createWriteStream(join(dir, label + '.log'))
  const begin = Date.now()
  const status = await new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, args, { cwd, env: vars, stdio: ['ignore', 'pipe', 'pipe'] })
    proc.stdout.pipe(output, { end: false })
    proc.stderr.pipe(output, { end: false })
    proc.on('error', reject)
    proc.on('close', (code) => output.end(() => resolve(code)))
  })
  result[label] = { status, ms: Date.now() - begin }
  console.log(label, result[label])
  if (status) console.warn((await readFile(join(dir, label + '.log'), 'utf8')).slice(-1500))
  return status === 0
}
try {
  assert.ok(process.env.npm_execpath, 'Run via npm --prefix packages/editor run test:boundary')
  await mkdir(tmp)
  await mkdir(join(cwd, 'node_modules'), { recursive: true })
  for (const name of await readdir(join(root, 'node_modules'))) {
    if (name.startsWith('.') && name !== '.bin') continue
    await symlink(join(root, 'node_modules', name), join(cwd, 'node_modules', name), 'dir')
  }
  // Inputs are copies. A parallel editor integration would have to compile
  // without packages/editor and would also be visible in the source graph.
  for (const name of [
    'src',
    'packages/engine',
    'packages/game-ui',
    'packages/reference',
    'packages/scene',
    'packages/terrain-deformation',
    'works',
    'examples',
    'libraries',
    'packs',
    'rules',
    'docs',
    'tests',
    'scripts',
    'desktop',
    'tools/game-data',
    'package.json',
    'tsconfig.json',
    'tsconfig.core.json',
  ])
    await cp(join(root, name), join(cwd, name), { recursive: true })
  const modules = {}
  for (const [name, entry] of [
    ['core', 'packages/engine/src/index.ts'],
    ['game', 'works/weather-hud.tsx'],
    ['player', 'examples/studio/player/main.ts'],
    ['cli', 'packages/cli/src/main.ts'],
  ]) {
    const response = await build({
      absWorkingDir: root,
      entryPoints: [entry],
      bundle: true,
      write: false,
      metafile: true,
      packages: 'external',
      format: 'esm',
      platform: name === 'cli' ? 'node' : 'neutral',
      logLevel: 'silent',
      loader: {
        '.gz': 'empty',
        '.jpg': 'empty',
        '.webp': 'empty',
        '.png': 'empty',
        '.ktx2': 'empty',
        '.wav': 'empty',
        '.ogg': 'empty',
        '.svg': 'empty',
        '.css': 'empty',
        '.glb': 'empty',
        '.bin': 'empty',
        '.exr': 'empty',
        '.mp3': 'empty',
        '.wasm': 'empty',
      },
      plugins: [
        {
          name: 'asset-query',
          setup(b) {
            b.onResolve({ filter: /\?(url|raw|worker|inline)(&|$)/ }, (args) => ({
              path: args.path,
              external: true,
            }))
          },
        },
      ],
    })
    const files = Object.keys(response.metafile.inputs)
    assert.ok(files.length > 0)
    const names = [
      ...files,
      ...Object.values(response.metafile.inputs).flatMap((m) => m.imports.map((i) => i.path)),
    ]
    assert.ok(
      !names.some((path) => path.includes('packages/editor/') || path.startsWith('@everlight/editor')),
    )
    modules[name] = files
  }
  result.graph = Object.fromEntries(Object.entries(modules).map(([k, v]) => [k, v.length]))
  await writeFile(join(dir, 'graph.json'), JSON.stringify(modules, null, 2))
  // The only adjustment to the isolated copy of the harness is the profile
  // argument. All assertions, modules and engine sources remain unchanged.
  const launch = join(cwd, 'tests/launch.mjs')
  const harness = await readFile(launch, 'utf8')
  assert.ok(harness.includes('args: [...args,'))
  await writeFile(
    launch,
    harness.replace(
      'args: [...args,',
      "args: [...args, '--user-data-dir='+process.env.EDITOR_BOUNDARY_PROFILE,",
    ),
  )
  const core = async () =>
    (await run('core', ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.core.json'])) &&
    (await run('package-core', ['scripts/core-package.mjs'])) &&
    (await run('consumer', ['tests/consumer.mjs']))
  const player = async () =>
    (await run('build-player', [
      'node_modules/vite/bin/vite.js',
      'build',
      'examples/studio',
      '--config',
      'examples/studio/vite.config.ts',
    ])) &&
    (await run('package-player', ['scripts/package.mjs', '--studio-player-only'])) &&
    (await run('player', ['examples/studio/tests/player.mjs'])) &&
    (await run('ui-player', ['--import', 'tsx', 'examples/studio/tests/ui-player.mjs']))
  const passed = [
    await player(),
    await core(),
    await run('ui-core', [
      '--import',
      'tsx',
      '--test',
      'tests/ui-renderer.test.tsx',
      'tests/ui-impact.test.tsx',
    ]),
  ]
  assert.ok(passed.every(Boolean), 'See boundary logs')
  const list = JSON.parse(await readFile(join(dir, 'player/modules.json'), 'utf8'))
  assert.ok(!list.some((name) => /editor/i.test(name)))
  console.log(
    'PASS isolated core consumer, packaged default Player, weather HUD, UI core and source graphs',
  )
} finally {
  await writeFile(join(dir, 'report.json'), JSON.stringify(result, null, 2))
  for (const target of [cwd, tmp, profile])
    await rm(target, { recursive: true, force: true, maxRetries: 5 })
}
