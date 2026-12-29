// Reconstruct exactly the two previously captured graph files. The original 03
// example did not know the wall's extent. Use the measured extent from P0 to
// reproduce A without changing the original checkout or retraining parameters.
import { build } from 'esbuild'
import { join, resolve } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { hash, read, lines } from './reference.mjs'
import assert from 'node:assert/strict'
const root = resolve(process.argv[2])
const base = join(root, 'baseline/work')
const out = join(root, 'native')
const entries = lines('after.jsonl').filter((r) => r.family.startsWith('F'))
assert.equal(entries.length, 878)
for (const side of ['before', 'after']) {
  const dir = side === 'before' ? base : process.cwd()
  const target = join(out, side + '-definitions.cjs')
  mkdirSync(join(out, side + '-graphs'), { recursive: true })
  await build({
    stdin: {
      resolveDir: dir,
      contents: "export {openCatalogEntry} from './examples/rendering/materials/catalog/index'",
    },
    tsconfig: join(dir, 'tsconfig.json'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    mainFields: ['module', 'main'],
    outfile: target,
    plugins:
      side !== 'before'
        ? []
        : [
            {
              name: 'extent',
              setup(api) {
                api.onLoad({ filter: /materials\/catalog\/data\.ts$/ }, ({ path }) => {
                  const rows = readFileSync(path, 'utf8').split('\n')
                  const index = rows.findIndex((line) => line.startsWith('{"id":"byzantine_stone_wall"'))
                  assert.ok(index >= 0)
                  const value = read(join(root, 'A/byzantine_stone_wall.json')).extentM
                  rows[index] = rows[index].replace(
                    '"extentM":null',
                    '"extentM":' + JSON.stringify(value),
                  )
                  return { loader: 'ts', contents: rows.join('\n') }
                })
              },
            },
          ],
  })
  const { openCatalogEntry } = createRequire(import.meta.url)(target)
  let done = 0
  for (const { id, stage } of entries) {
    const graph = openCatalogEntry(id)
    const text = JSON.stringify(graph)
    const reference = read(join(root, side === 'before' ? 'A' : stage, id + '.json'))
    assert.equal(hash(text), reference.key, id)
    writeFileSync(join(out, side + '-graphs', id + '.json'), text)
    done++
  }
  console.log({ side, done })
}
