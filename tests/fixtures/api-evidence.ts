import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readReport } from '../../packages/capability/src/evidence.js'
import { runCli } from '../../packages/cli/src/cli.js'
import { createRegistry } from '../../packages/cli/src/index.js'

const root = resolve(import.meta.dirname, '../..')
/** Accept an explicit verified pair for the release run. Otherwise exercise both real build steps. */
export function evidence(t: TestContext) {
  let report = process.env.EVERLIGHT_CHECKS
  let file = process.env.EVERLIGHT_CHECKED_INDEX
  if (!report || !file) {
    const dir = mkdtempSync(join(tmpdir(), 'example-report-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    report = join(dir, 'report.json')
    file = join(dir, 'checked.json')
    const run = (...args: string[]) =>
      execFileSync(process.execPath, ['--import', 'tsx', ...args], { cwd: root })
    run('scripts/check-api-examples.mjs', '--output', report)
    run('packages/capability/src/main.ts', '--checks', report, '--output', file)
  }
  const checks = [...readReport(report).values()]
  const bytes = readFileSync(file, 'utf8')
  const registry = createRegistry()
  async function query(...args: string[]) {
    const res = await runCli([...args, '--json'], registry, 'evidence', () => ({
      project: '.',
      permissions: ['read'],
      apiIndex: async () => bytes,
      read: () => assert.fail('the query tried to read an example or checker'),
    }))
    assert.equal(res.code, 0, res.stderr || res.stdout)
    return JSON.parse(res.stdout).value
  }
  return { checks, query }
}
