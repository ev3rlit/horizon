import { build } from 'esbuild'
import { campaigns } from './campaign.mjs'
import { join, resolve } from 'node:path'
import { readFileSync, mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// Diagnostic-only entry points. Never used in the timed bundles. Make the
// existing workload builders visible here without importing a different plan.
export const root = resolve(import.meta.dirname, '../../../..')
export const dist = join(root, 'dist/multicore-04')
export async function meters(stage) {
  if (!campaigns[stage]) throw Error('unknown stage')
  const dir = join(dist, stage, 'diagnostic')
  mkdirSync(dir, { recursive: true })
  const out = join(dir, 'meter.mjs')
  const core = join(dist, stage, 'core')
  const file = (dir, entry) => join(dir, entry, 'index.js')
  await build({
    stdin: {
      contents:
        readFileSync(join(import.meta.dirname, 'meter.mjs'), 'utf8') +
        '\nexport { declaration, legacy, compileWorlds, ref }',
      resolveDir: import.meta.dirname,
      sourcefile: '04-meter.mjs',
    },
    outfile: out,
    platform: 'node',
    mainFields: ['module', 'main'],
    external: ['node:*'],
    format: 'esm',
    target: 'es2023',
    bundle: true,
    banner: {
      js: "import {createRequire} from 'node:module'; const require=createRequire(import.meta.url)",
    },
    alias: {
      'baseline/worlds': file(join(root, 'dist/multicore-03/baseline/core'), 'worlds'),
      'everlight-engine/worlds': file(core, 'worlds'),
      'everlight-engine/composition': file(core, 'composition'),
    },
    define: { WEB: 'false' },
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: true } },
  })
  return import(pathToFileURL(out))
}
export function meterProject(m, cfg) {
  return {
    version: 1,
    definitions: [{ id: 'line', game: m.declaration(cfg), clock: { source: 'manual', hz: 60 } }],
  }
}
