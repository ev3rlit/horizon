/** Host-only build inputs. Never expose these trees to the participant. */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'
const { values } = parseArgs({
  options: { output: { type: 'string' }, condition: { type: 'string' }, checks: { type: 'string' } },
})
if (!values.output || !['A', 'B', 'C'].includes(values.condition))
  throw Error('--output <parent> --condition A|B|C [--checks report]')
const revision = '7a650d618a7c61f4c368bba6d62d66829743a2e5'
const root = resolve(import.meta.dirname, '../../..')
const target = resolve(values.output, values.condition)
if (existsSync(target)) throw Error('Supply a fresh output: ' + target)
mkdirSync(target, { recursive: true })
const run = (cwd, cmd, ...args) => execFileSync(cmd, args, { cwd, stdio: 'inherit' })
const archive = join(target, 'inputs.tar')
run(
  root,
  'git',
  'archive',
  '-o',
  archive,
  revision,
  'packages',
  'examples/deskwar',
  'examples/rendering',
  'examples/reactive-context',
  'examples/metrics',
  'examples/studio/worlds',
  'docs/guides',
  'docs/measurements/semantic-kernel/authoring',
  'docs/features/testing-framework/examples',
  'docs/features/spatial-editor/boreal.workspace.json',
  'scripts',
  'tests',
  'tsconfig.json',
  'tsconfig.core.json',
  'package.json',
  'package-lock.json',
  'src',
  'works',
)
run(target, 'tar', '-xf', archive)
rmSync(archive)
// Apply only the named working inputs, including untracked examples and deletions.
const common = [
  'examples/deskwar',
  'examples/passage',
  'examples/rendering',
  'examples/catalog.json',
  'packages/engine',
  'packages/rendering',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'tsconfig.core.json',
]
const overlays = [
  ...common,
  ...(values.condition === 'A' ? [] : ['docs/guides']),
  ...(values.condition === 'C'
    ? [
        'packages/capability',
        'packages/cli',
        'scripts/check-api-examples.mjs',
        'scripts/api-example-cases.json',
      ]
    : []),
]
for (const file of overlays) rmSync(join(target, file), { recursive: true, force: true })
run(
  root,
  'rsync',
  '-aR',
  '--exclude=node_modules',
  '--exclude=dist',
  '--exclude=artifacts',
  ...overlays,
  target + '/',
)
for (const path of ['node_modules', 'packages/compose/node_modules']) {
  run(root, 'cp', '-cR', path, join(target, path))
}
if (values.condition !== 'C') {
  // v2 embeds the absolute checkout in inferred import() type strings.
  // Apply the same relocation as v3 before hashing. No CLI or API edits.
  const file = join(target, 'packages/capability/src/compile.ts')
  const source = readFileSync(file, 'utf8')
  const site = '    return indexSchema.parse({'
  if (!source.includes(site)) throw Error('Wrong v2 builder')
  writeFileSync(
    file,
    source.replace(
      site,
      `    for (const t of content.types) for (const m of t.members)
      if (m.type) m.type = m.type.replaceAll('import("' + portable(root) + '/', 'import("')
` + site,
    ),
  )
}
const start = performance.now()
run(target, 'npm', 'run', 'build:core')
const p1 = join(target, 'dist/core/api.json')
if (values.condition === 'C' && values.checks) {
  run(
    target,
    process.execPath,
    '--import',
    'tsx',
    'packages/capability/src/main.ts',
    '--checks',
    resolve(values.checks),
    '--output',
    'checked.json',
  )
  run(target, 'mv', p1, join(target, 'unchecked.json'))
  run(target, 'mv', join(target, 'checked.json'), p1)
}
run(target, 'npm', '--prefix', 'packages/cli', 'run', 'build')
const api = readFileSync(p1)
const { hash, schemaVersion } = JSON.parse(api)
writeFileSync(
  join(target, 'build-inputs.json'),
  JSON.stringify(
    {
      revision,
      overlays,
      hash,
      schemaVersion,
      bytes: api.length,
      sha256: createHash('sha256').update(api).digest('hex'),
      buildMs: performance.now() - start,
    },
    null,
    2,
  ),
)
