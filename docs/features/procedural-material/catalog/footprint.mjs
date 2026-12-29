// Public API surface held constant. No editor, gallery, browser renderer or worker is bundled here.
import { build, version } from 'esbuild'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
const resolveDir = fileURLToPath(new URL('../../../../', import.meta.url))
const common =
  'export {createMaterialGraph,bakeMaterial,restoreMaterial,materialPrimitives,materialPalette} from "@everlight/rendering/material";'
async function measure(symbols) {
  const source = symbols
    ? common + 'export {' + symbols + '} from "./examples/rendering/materials/catalog/index.ts";'
    : common
  const result = await build({
    stdin: { contents: source, loader: 'ts', resolveDir },
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    minify: true,
    write: false,
  })
  const data = result.outputFiles[0].contents
  return { bytes: data.length, gzip: gzipSync(data, { level: 9 }).byteLength }
}
const engine = await measure('')
const catalog = await measure('catalogHost,openCatalogEntry')
const browsing = await measure(
  'catalogHost,openCatalogEntry,catalogEntries,catalogEntry,catalogVariants,listCatalog',
)
const delta = (result) => ({ bytes: result.bytes - engine.bytes, gzip: result.gzip - engine.gzip })
console.log(
  JSON.stringify(
    {
      version,
      node: process.version,
      engine,
      catalog,
      browsing,
      addCatalog: delta(catalog),
      addBrowsing: delta(browsing),
    },
    null,
    2,
  ),
)
