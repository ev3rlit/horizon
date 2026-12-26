import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { revisionFor, sourceFor, selection } from './builds'
import { resolve } from 'node:path'
import { digest } from './freeze'
import { selectModes } from './series'

test('candidate rounds balance only the selected, unique modes', () => {
  assert.deepEqual(selectModes('taa,temporal'), ['temporal', 'taa'])
  assert.deepEqual(selectModes('all'), selectModes())
  for (const input of ['taa,taa', 'native,bad', 'all,taa', '', 'spatial,'])
    assert.throws(() => selectModes(input), /mode/)
})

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

test('feature treatments are scoped to the road and can never replace the input tape', () => {
  const scene = resolve('examples/rendering/graphics/scene.ts')
  assert.equal(selection('baseline', scene), undefined)
  assert.equal(selection('option', scene), resolve('examples/rendering/graphics/choices/option.ts'))
  for (const other of ['ground', 'masks', 'route', 'page', 'choices/option']) {
    assert.equal(selection('option', resolve('examples/rendering/graphics/' + other + '.ts')), undefined)
  }
})
