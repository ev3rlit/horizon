import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { revisionFor, sourceFor, selection, treatment, retained } from './builds'
import { resolve } from 'node:path'
import { digest } from './freeze'
import { selectModes } from './series'
import { compare } from './compare'

test('candidate rounds balance only the selected, unique modes', () => {
  assert.deepEqual(selectModes('taa,temporal'), ['temporal', 'taa'])
  assert.deepEqual(selectModes('all'), selectModes())
  for (const input of ['taa,taa', 'native,bad', 'all,taa', '', 'spatial,'])
    assert.throws(() => selectModes(input), /mode/)
})

test('only full HD TAA retained the first history treatment for the shadow comparison', () => {
  assert.throws(() => treatment('boundedTaa'), /resolution/)
  for (const h of [90, 180, 720] as const) assert.equal(treatment('boundedTaa', h), 'bounds')
  assert.equal(treatment('boundedTaa', 1080), 'combined')
  assert.equal(treatment('bounds', 1080), 'bounds')
  assert.throws(() => treatment('combined', 720), /Unknown build/)
  assert.equal(retained('boundedTaa', 1080, 'taa'), 'surface')
  assert.equal(retained('weather', 720, 'native'), 'bounds')
  assert.equal(retained('weather', 1080, 'spatial'), 'bounds')
  assert.throws(() => compare('webgpu', 720, 'taa', 'boundedTaa', false, true), /retained first/)
  assert.throws(() => compare('webgpu', 1080, 'temporal', 'weather', false, true), /retained first/)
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

test('the staged sky experiment retains the validated resolve only on temporal modes', () => {
  for (const h of [720, 1080] as const) {
    for (const m of selectModes()) {
      assert.equal(retained('covered', h, m), null)
      assert.equal(retained('prefix', h, m), null)
      assert.equal(retained('coveredSky', h, m), ['taa', 'temporal'].includes(m) ? 'covered' : null)
    }
    assert.equal(revisionFor('covered'), revisionFor('coveredSky'))
    assert.notEqual(revisionFor('prefix'), revisionFor('coveredSky'))
  }
})

test('only the soil graph can opt into a projected terrain filter', async () => {
  const survey = resolve('examples/rendering/graphics/recovery/survey.ts')
  assert.equal(
    selection('projected', survey),
    resolve('examples/rendering/graphics/choices/projected.ts'),
  )
  assert.equal(selection('projected', resolve('examples/rendering/graphics/scene.ts')), undefined)
  assert.throws(() => sourceFor('projected', 720))
  const { plugin } = sourceFor('projected', 180)
  const r = await build({
    entryPoints: [survey],
    bundle: true,
    write: false,
    tsconfig: 'examples/rendering/tsconfig.json',
    metafile: true,
    plugins: [plugin],
  })
  const path = 'examples/rendering/graphics/choices/projected.ts'
  const refs = Object.entries(r.metafile.inputs).filter(([, v]) =>
    v.imports.some((k) => k.path === path),
  )
  assert.deepEqual(
    refs.map(([p]) => resolve(p)),
    [survey],
  )
})
