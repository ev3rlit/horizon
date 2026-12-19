import { writeNotices } from './notices.mjs'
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
    exports: {
      '.': entry,
      './core': entry,
      './worlds/*.json': './worlds/*.json',
      './worlds/relief/*.r16.gz': './worlds/relief/*.r16.gz',
    },
    dependencies: {
      zod: manifest.dependencies.zod,
      'jsonc-parser': manifest.dependencies['jsonc-parser'],
    },
  }
  await writeFile(join(root, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
  for (const dir of ['dist/core', 'src/engine', 'worlds', 'examples'])
    await cp(dir, join(root, dir), { recursive: true })
  await cp('desktop/files.cjs', join(root, 'desktop/files.cjs'))
  await writeNotices(root, Object.keys(pkg.dependencies))
  await cp('docs/core.ko.md', join(root, 'README.md'))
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
