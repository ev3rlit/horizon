import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { Worker } from 'node:worker_threads'
import { buildSync } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scheduledCases } from './schedules.mjs'

const directory = mkdtempSync(join(tmpdir(), 'multicore-03-'))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = join(directory, 'worker.mjs')
// All entries, including the example which has its own tsconfig, must
// register drivers in the same copy of the engine as the worker.
const { metafile } = buildSync({
  tsconfig: 'tsconfig.json',
  metafile: true,
  entryPoints: ['tests/multicore/schedule-worker.mjs'],
  banner: {
    js: "import { createRequire } from 'node:module';const require=createRequire(import.meta.url)",
  },
  outfile,
  bundle: true,
  mainFields: ['module', 'main'],
  platform: 'node',
  format: 'esm',
  target: 'node24',
  logLevel: 'error',
})
assert.deepEqual(
  Object.keys(metafile.inputs).filter((p) => p.match(/\/worlds\/resident\.[jt]s$/)),
  ['packages/engine/src/worlds/resident.ts'],
)
scheduledCases(
  test,
  assert,
  (receive, fail) => {
    const worker = new Worker(outfile, { execArgv: [] })
    worker.on('message', receive)
    worker.once('error', fail)
    worker.once('exit', fail)
    return {
      send: (data, transfer) => worker.postMessage(data, transfer),
      async terminate() {
        await worker.terminate()
      },
    }
  },
  256,
)
