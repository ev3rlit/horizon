import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
const { version } = JSON.parse(readFileSync('package.json'))
const cwd = mkdtempSync(join(tmpdir(), 'policy03-consumer-'))
mkdirSync('dist/policy-03', { recursive: true })
writeFileSync(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
execFileSync(
  'npm',
  [
    'install',
    '--prefer-offline',
    '--ignore-scripts',
    '--no-fund',
    '--no-audit',
    '--no-package-lock',
    resolve(process.argv[2] ?? 'artifacts/everlight-engine-' + version + '.tgz'),
  ],
  { cwd, stdio: 'inherit', timeout: 90000 },
)
writeFileSync('dist/policy-03/directory', cwd)
console.log(cwd)
