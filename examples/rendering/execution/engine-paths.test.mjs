import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'
import { build as vite } from 'vite'

const root = 'examples/rendering'
const tsconfig = root + '/tsconfig.joint.json'
const paths = JSON.parse(readFileSync(tsconfig, 'utf8')).compilerOptions.paths
const alias = Object.entries(paths).map(([id, [file]]) => ({
  find: new RegExp('^' + id + '$'),
  replacement: resolve(root, file),
}))
function unique(ids) {
  assert.deepEqual(
    ids.filter((x) => /\bdist\/core\//.test(x)),
    [],
  )
  for (const name of ['result', 'execution/plan']) {
    assert.equal(ids.filter((x) => x.endsWith('packages/engine/src/' + name + '.ts')).length, 1, name)
  }
}
test('the shared example and measurement bundle use one engine implementation', async () => {
  const entry = root + '/execution/valley.ts'
  for (const file of [entry, root + '/execution/measure/page.ts']) {
    const result = await build({
      tsconfig,
      entryPoints: [file],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2023',
      write: false,
      metafile: true,
    })
    unique(Object.keys(result.metafile.inputs))
  }
  const result = await vite({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias },
    build: { write: false, target: 'es2023', lib: { entry: resolve(entry), formats: ['es'] } },
  })
  const chunks = [result]
    .flat()
    .flatMap((item) => item.output)
    .filter((c) => c.type === 'chunk')
  assert.deepEqual(
    chunks.flatMap((c) => c.imports),
    [],
  )
  unique(chunks.flatMap((c) => c.moduleIds))
})
test('the example runner preserves a host fault across the public result boundary', async () => {
  const { attempt } = await import('everlight-engine/result')
  const { createRecordingDevice } = await import('@everlight/rendering/device')
  const { createRenderer } = await import('@everlight/rendering/host')
  const device = createRecordingDevice()
  try {
    const result = attempt(() => createRenderer({ device, uploadBudget: 0 }))
    assert(!result.ok)
    const { code, phase, path } = result.error
    assert.deepEqual([code, phase, path], ['render.outOfRange', 'validation', ['uploadBudget']])
    assert.deepEqual(device.live, [])
  } finally {
    device.dispose()
  }
})
