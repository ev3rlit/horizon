import { build } from 'esbuild'
import { cp, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = dirname(fileURLToPath(import.meta.url))
const outdir = resolve(process.env.WORLD_OUTDIR ?? 'artifacts/multi-world-runtime/site')
await mkdir(outdir, { recursive: true })
for (const file of ['index.html', 'style.css', 'project.yaml'])
  await cp(resolve(source, file), resolve(outdir, file))
await build({
  absWorkingDir: source,
  entryPoints: {
    game: 'main.ts',
    'world-worker': fileURLToPath(import.meta.resolve('everlight-engine/worlds/web-worker')),
  },
  format: 'esm',
  bundle: true,
  platform: 'browser',
  target: 'es2023',
  minify: true,
  legalComments: 'eof',
  outdir,
})
console.log(outdir)
