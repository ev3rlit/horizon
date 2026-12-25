// Compare every published name with the inventory that classifies it. The names
// come from the same extraction as the function index, freshly compiled, so a
// stale build cannot pass. A new export requires a deliberate decision.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { compileIndex } from '../packages/capability/src/compile.ts'
import { audit, surface } from '../packages/capability/src/surface.ts'
import { coreEntries } from './core-entries.mjs'

const root = resolve(import.meta.dirname, '..')
const read = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'))
const core = read('package.json')
const packages = readdirSync(join(root, 'packages'))
  .sort()
  .map((name) => join('packages', name, 'package.json'))
  .filter((path) => existsSync(join(root, path)))
  .map(read)
const actual = surface(compileIndex(root), [{ ...core, ...coreEntries(core) }, ...packages])
if (process.argv.includes('--list')) console.log(JSON.stringify(actual, null, 2))
else {
  const problems = audit(read('docs/features/declaration-api/public-api.json'), actual)
  for (const problem of problems) console.error(problem)
  if (problems.length) process.exitCode = 1
  else console.log('Checked', Object.keys(actual).length, 'public entry points')
}
