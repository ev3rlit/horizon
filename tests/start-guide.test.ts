import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

const run = promisify(execFile)
const guide = readFileSync('docs/guides/start.ko.md', 'utf8')
const files = [...guide.matchAll(/^`([\w.]+)`\n\n```\w+\n([\s\S]*?)\n```$/gm)].map(
  ([, name, text]) => [name, text] as const,
)

/** A reader copies these files as they are, so they must type check and pass. */
test('The first game in the start guide works as written', async () => {
  assert.deepEqual(
    files.map(([name]) => name),
    [
      'package.json',
      'tsconfig.json',
      'index.html',
      'style.css',
      'rules.ts',
      'rules.test.ts',
      'view.ts',
      'main.ts',
    ],
  )
  mkdirSync('artifacts', { recursive: true })
  // Two folders deep, like a game in `examples`, so relative paths agree.
  const folder = mkdtempSync(resolve('artifacts/start-guide-'))
  try {
    for (const [name, text] of files)
      // Without its own manifest the folder resolves the engine being tested.
      if (name !== 'package.json') writeFileSync(join(folder, name), text + '\n')
    const node = (...args: string[]) => run(process.execPath, args, { cwd: folder })
    await Promise.all([
      node(resolve('node_modules/typescript/bin/tsc'), '--noEmit', '-p', 'tsconfig.json'),
      node('--import', import.meta.resolve('tsx'), '--test', 'rules.test.ts'),
    ]).catch((error) => assert.fail(String(error.stdout) + error.stderr))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('The guide only names modules and guides that exist', () => {
  const { exports } = JSON.parse(readFileSync('package.json', 'utf8'))
  const rows = [...guide.matchAll(/^\| [^|]+ \| (`[^|]+) \| (`[^|]+) \|$/gm)]
  assert.ok(rows.length > 8)
  for (const [, modules, guides] of rows) {
    for (const [, name] of modules.matchAll(/`([^`]+)`/g))
      assert.ok(exports['./' + name.replace('everlight-engine/', '')], name)
    for (const [, name] of guides.matchAll(/`([^`]+)`/g)) readFileSync(`docs/guides/${name}.ko.md`)
  }
})
