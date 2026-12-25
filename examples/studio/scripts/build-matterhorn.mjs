import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'vite'

// Dedicated static entry. This viewer accepts only the packaged world, so
// other elevation grids, full maps and optional scan datasets are unreachable.
function walkAssets() {
  return {
    name: 'matterhorn-assets',
    enforce: 'pre',
    load(id) {
      const [path, query] = id.split('?')
      if (!query?.startsWith('url')) return
      if (path.endsWith('.r16.gz') && !path.endsWith('/matterhorn.r16.gz'))
        return 'export default undefined'
      if (!path.startsWith(resolve('examples/studio/assets') + '/')) return
      if (path.endsWith('/alpine/crags.bin')) return
      if (
        /\/alpine\/compact\/(lava|stone|lichen|shingle|crag-relief|crag-patina|hummocks|heath|moss|shoots)\.(jpg|png)$/.test(
          path,
        )
      )
        return
      return 'export default undefined'
    },
  }
}
const outDir = resolve('artifacts/matterhorn/web/dist')
await build({
  configFile: false,
  root: 'examples/studio/walk',
  base: '../../../scripts/',
  resolve: { alias: [{ find: /^three$/, replacement: 'three/webgpu' }] },
  plugins: [walkAssets()],
  worker: { format: 'es', plugins: () => [walkAssets()] },
  build: { outDir, emptyOutDir: true, target: 'esnext', chunkSizeWarningLimit: 4000 },
})
const credits = [
  'examples/studio/worlds/relief/NOTICE.txt',
  'examples/studio/assets/alpine/NOTICE.txt',
  'examples/studio/assets/tundra/NOTICE.txt',
  'node_modules/three/LICENSE',
  'node_modules/zod/LICENSE',
  'node_modules/jsonc-parser/LICENSE.md',
]
await writeFile(
  resolve(outDir, 'credits.txt'),
  (await Promise.all(credits.map(async (p) => p + '\n\n' + (await readFile(p, 'utf8'))))).join('\n\n'),
)
