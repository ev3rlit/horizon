/** Offline compatibility check for the final sources. No adapter, browser or GPU calls.
 * Compile the road both at the pinned revision and at HEAD with the same opt-ins. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { build, type Plugin } from 'esbuild'
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { selection, sourceFor, treatment } from './builds'
import { heights, modes, type Height, type Mode } from './route'

async function link(height: Height, mode: Mode, plugin: Plugin) {
  const result = await build({
    entryPoints: [resolve('examples/rendering/graphics/relink-road.ts')],
    tsconfig: 'examples/rendering/tsconfig.json',
    bundle: true,
    platform: 'browser',
    external: ['node:crypto'],
    format: 'esm',
    write: false,
    plugins: [plugin],
  })
  return execFileSync(process.execPath, ['--input-type=module', '-', String(height), mode], {
    encoding: 'utf8',
    input: result.outputFiles[0].text,
  })
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
}

// Every archived WebGPU input is also compiled on the GLSL recording device.
// Do not use a GPU to qualify an unmeasured API or extend the hardware quota.
const records = readdirSync('docs/features/graphics/v1/measurements')
  .filter((file) => /^webgpu-(720|1080)-\w+-\w+\.json\.gz$/.test(file))
  .sort()
assert.ok(records.length > 0)
for (const file of records) {
  const [, size, name, version] = file.split('.')[0].split('-')
  const height = heights.find((h) => String(h) === size)
  const mode = modes.find((m) => m === name)
  if (!height || !mode) throw Error('Unknown road record ' + file)
  const saved = await link(height, mode, sourceFor(version, height).plugin)
  const current = await link(height, mode, {
    name: 'current-road',
    setup(build) {
      build.onResolve({ filter: /^@everlight\/rendering\/features$/ }, ({ importer }) => {
        const path = selection(treatment(version, height), importer)
        return path ? { path } : undefined
      })
    },
  })
  assert.equal(saved.length, 2)
  assert.ok(saved.every((v) => v.pipelines.length > 0))
  assert.deepEqual(current, saved, 'Final pipeline or plan changed for ' + file)
  console.log(version, height, mode, ...current.map((v) => v.pipelines.length))
}
