import { build } from 'esbuild'
import { cp, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = dirname(fileURLToPath(import.meta.url))
const outdir = resolve(process.env.WORLD_OUTDIR ?? 'artifacts/multi-world-runtime/site')
await mkdir(outdir, { recursive: true })
for (const file of ['index.html', 'style.css', 'project.yaml'])
  await cp(resolve(source, file), resolve(outdir, file))
for (const [file, ext] of [
  ['index.html', 'html'],
  ['style.css', 'css'],
  ['project.yaml', 'yaml'],
])
  await cp(resolve(source, 'portals', file), resolve(outdir, 'portals.' + ext))
await cp(resolve(source, 'lab/index.html'), resolve(outdir, 'lab.html'))
await cp(resolve(source, 'lab/style.css'), resolve(outdir, 'lab.css'))
await build({
  absWorkingDir: source,
  entryPoints: {
    game: 'main.ts',
    portals: 'portals/main.ts',
    lab: 'lab/entry.ts',
    'lab-worker': 'lab/worker.ts',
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
