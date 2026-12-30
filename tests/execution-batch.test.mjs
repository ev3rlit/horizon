import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'

import { nodeCpuPool } from 'everlight-engine/cpu/node'

import { executionCases } from './execution-batch.cases.mjs'

const directory = mkdtempSync(join(tmpdir(), 'execution-03-'))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = join(directory, 'worker.mjs')
buildSync({
  entryPoints: ['tests/fixtures/execution/worker.mjs'],
  banner: {
    js: "import { createRequire } from 'node:module';const require=createRequire(import.meta.url)",
  },
  bundle: true,
  mainFields: ['module', 'main'],
  platform: 'node',
  format: 'esm',
  target: 'node24',
  outfile,
  logLevel: 'error',
})
executionCases(test, assert, (width) => nodeCpuPool(width, pathToFileURL(outfile)))
