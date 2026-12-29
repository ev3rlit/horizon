// Build the exact observer in memory both for a GPU run and for offline verification.
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { frozenObserver } from '../microstructure/versions.mjs'
import { hash } from './reference.mjs'

export async function observerProgram(bands = false) {
  const proc = fileURLToPath(new URL(bands ? 'bands-worker.mts' : 'grid-worker.mts', import.meta.url))
  return compileObserver(proc, true)
}
export async function compileObserver(proc, frozen = false) {
  const output = await build({
    entryPoints: [proc],
    plugins: frozen ? [frozenObserver] : [],
    tsconfig: 'tsconfig.json',
    write: false,
    format: 'cjs',
    platform: 'node',
    target: 'node24',
    bundle: true,
    mainFields: ['module', 'main'],
    banner: { js: 'const observerURL=require("node:url").pathToFileURL(process.argv[3]).href' },
    define: { 'import.meta.url': 'observerURL' },
  })

  const bytes = output.outputFiles[0].contents
  // All bundled reference loaders resolve pins relative to this directory.
  const resource = fileURLToPath(new URL('reference.mjs', import.meta.url))
  return { proc: resource, bytes, observer: hash(bytes) }
}
