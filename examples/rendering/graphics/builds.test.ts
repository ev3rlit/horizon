import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { revisionFor, sourceFor } from './builds'
import { digest } from './freeze'

test('the control uses its pinned source and fingerprints the executed code without the sourcemap', async () => {
  assert.throws(() => revisionFor('../test'), /Unknown build/)
  assert.throws(() => revisionFor('constructor'), /Unknown build/)
  const { info, plugin } = sourceFor('baseline')
  const options = {
    stdin: { contents: 'globalThis.sample = 2 + 3' },
    write: false,
    bundle: true,
    plugins: [plugin],
  } as const
  const expected = await build({ ...options, plugins: [] })
  await build({ ...options, plugins: [plugin], sourcemap: 'inline' })
  assert.equal(info.script, digest(expected.outputFiles[0].text))
})
