// Create a clean, isolated build root when Studio and CLI are running in
// the same checkout. No copy of any existing output, cache or user profile.
import { cp, mkdir, mkdtemp, readdir, symlink, writeFile, readFile } from 'node:fs/promises'
import { join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
const root = fileURLToPath(new URL('../../../../', import.meta.url))
const parent = join(
  root,
  'artifacts/editor',
  process.env.PANELS_EVIDENCE === '1' ? 'game-authoring-panels' : 'project-explorer',
)
await mkdir(parent, { recursive: true })
const dir = await mkdtemp(join(parent, 'build-'))
const cwd = join(dir, 'source')
await mkdir(join(cwd, 'node_modules'), { recursive: true })
for (const item of await readdir(join(root, 'node_modules'))) {
  if (item.startsWith('.') && item !== '.bin') continue
  await symlink(join(root, 'node_modules', item), join(cwd, 'node_modules', item), 'dir')
}
for (const name of [
  'assets',
  'desktop',
  'docs',
  'examples',
  'packages',
  'scripts',
  'src',
  'tests',
  'tools',
  'works',
  'worlds',
  'index.html',
  'player.html',
  'meridian.html',
  'tsconfig.json',
  'tsconfig.core.json',
  'package.json',
  'package-lock.json',
  'vite.config.ts',
]) {
  await cp(join(root, name), join(cwd, name), {
    recursive: true,
    filter: (file) => !['node_modules', 'dist', '.git', 'artifacts'].includes(basename(file)),
  })
}
// Legacy Electron tests do not supply a profile. Isolate each launch even
// inside one test, preserving the explicit profiles of the restart suite.
const path = join(cwd, 'tests/launch.mjs')
const original = await readFile(path, 'utf8')
assert.ok(original.includes('args: [...args,'))
await writeFile(
  path,
  "import { randomUUID } from 'node:crypto'\n" +
    original.replace(
      'args: [...args,',
      `args: [...args, ...(args.some(a=>a.startsWith('--user-data-dir=')) ? [] : ['--user-data-dir='+resolve('artifacts/profiles',randomUUID())]),`,
    ),
)
console.log(cwd)
