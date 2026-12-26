// Run after npm run package:core. Only the serialized declaration enters the
// temporary consumer. It has neither a source loader nor a workspace link.
import { execFileSync } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { counter } from '../network-counter.ts'

const { name, version } = JSON.parse(await readFile('package.json', 'utf8'))
const archive = resolve('artifacts', name + '-' + version + '.tgz')
const cwd = await mkdtemp(join(tmpdir(), 'everlight-hosting-consumer-'))
try {
  await writeFile(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  await writeFile(join(cwd, 'counter.json'), JSON.stringify(counter()))
  await cp(new URL('./consumer.mjs', import.meta.url), join(cwd, 'consumer.mjs'))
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
    { cwd, stdio: 'inherit' },
  )
  execFileSync(process.execPath, ['--test', 'consumer.mjs'], { cwd, stdio: 'inherit' })
} finally {
  await rm(cwd, { recursive: true, force: true })
}
