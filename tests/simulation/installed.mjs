// Run after npm run package:core. Only the tarball and a plain JS test enter
// the temporary consumer, with no workspace module path or loader hooks.
import { execFileSync } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const { name, version } = JSON.parse(await readFile('package.json', 'utf8'))
const archive = resolve('artifacts', name + '-' + version + '.tgz')
const cwd = await mkdtemp(join(tmpdir(), 'everlight-simulation-'))
try {
  await writeFile(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  await cp(new URL('./consumer.mjs', import.meta.url), join(cwd, 'consumer.mjs'))
  const env = { ...process.env, NODE_PATH: '', NODE_OPTIONS: '--no-strip-types' }
  execFileSync(
    'npm',
    [
      'install',
      '--ignore-scripts',
      '--prefer-offline',
      '--no-fund',
      '--no-audit',
      '--no-package-lock',
      archive,
    ],
    { cwd, env, stdio: 'inherit' },
  )
  execFileSync(process.execPath, ['--test', 'consumer.mjs'], { cwd, env, stdio: 'inherit' })
} finally {
  await rm(cwd, { recursive: true, force: true })
}
