import { build } from 'vite'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { digest } from './metrics.mjs'

// Optional, verified inputs for a paired comparison across unrelated commits.
// Never used in the product, a normal run or a fresh host validation.
export function comparisonInputs(manifest) {
  const { commit, files } = JSON.parse(readFileSync(manifest, 'utf8'))
  assert(/^[0-9a-f]{40}$/.test(commit))
  const inputs = new Map()
  for (const [file, { append = '', sha256 }] of Object.entries(files)) {
    assert(/^packages\/(engine|rendering)\/src\/[a-zA-Z0-9_/-]+\.ts$/.test(file))
    const text = execFileSync('git', ['show', commit + ':' + file], { encoding: 'utf8' }) + append
    assert.equal(digest(text), sha256, file)
    inputs.set(resolve(file), text)
  }
  return inputs
}

// Reconstruct earlier traversal variants in the bundler without modifying any
// source files in a shared checkout. Both live and independent reads use this.
export async function liveProgram(audit, overrides = new Map()) {
  const entry = join(
    dirname(fileURLToPath(import.meta.url)),
    audit ? 'native-live-audit.mjs' : 'native-live-entry.mjs',
  )
  const paths = JSON.parse(readFileSync('tsconfig.json', 'utf8')).compilerOptions.paths
  const program = await build({
    configFile: false,
    logLevel: 'error',
    plugins: [
      {
        name: 'source',
        resolveId(id) {
          if (paths[id]) return resolve(paths[id][0])
        },
        load(id) {
          return overrides.get(id)
        },
      },
    ],
    build: { target: 'esnext', write: false, lib: { entry, formats: ['iife'], name: 'Survey' } },
  })
  return program[0].output[0].code
}
