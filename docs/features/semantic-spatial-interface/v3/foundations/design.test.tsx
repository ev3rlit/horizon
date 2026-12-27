import test from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from 'esbuild'
import { pipe } from 'everlight-engine/result'
import { everlight } from './design/everlight'
import { relay } from './design/relay'
import { variables, withMeter } from './design/foundation'
import { preferences } from './design/preferences'

test('either design bundles with the shared components and no feature or other design', async () => {
  for (const name of ['everlight', 'relay']) {
    const { metafile } = await build({
      absWorkingDir: import.meta.dirname,
      entryPoints: ['design/' + name + '.tsx'],
      packages: 'external',
      bundle: true,
      write: false,
      metafile: true,
    })
    assert.deepEqual(
      Object.keys(metafile.inputs).sort(),
      ['design/foundation.tsx', 'design/' + name + '.tsx'].sort(),
    )
  }
})

test('substituting just the meter preserves tokens, label, button and source', () => {
  const mixed = pipe(everlight, withMeter(relay.Meter))
  assert.deepEqual(variables(mixed, 'dark'), variables(everlight, 'dark'))
  assert.equal(mixed.Button, everlight.Button)
  assert.notEqual(mixed.Meter, everlight.Meter)
  const show = (value: number) =>
    renderToStaticMarkup(React.createElement(mixed.Meter, { label: '출력', value }))
  const html = show(75)
  assert.equal(html.match(/<i>/g)?.length, 10)
  assert.equal(html.match(/width:100%/g)?.length, 7)
  assert.match(html, /width:50%/)
  assert.match(html, /aria-valuenow="75"/)
  assert.match(html, /aria-label="출력"/)
  assert.match(show(NaN), /확인 불가/)
  assert.equal(pipe(mixed, withMeter(everlight.Meter)).Meter, everlight.Meter)
})

test('scoped settings validate changes, isolate sessions and release observers', () => {
  const a = preferences(),
    b = preferences()
  let updates = 0
  const off = a.subscribe(() => updates++)
  a.toggleTheme()
  assert.equal(a.theme(), 'light')
  assert.equal(b.theme(), 'dark')
  a.toggleMeter()
  a.choose('Relay')
  assert.equal(a.borrowMeter(), false)
  assert.equal(a.system(), 'Relay')
  assert.throws(() => a.choose('unknown'))
  assert.equal(a.system(), 'Relay')
  assert.equal(b.system(), 'Everlight')
  off()
  const count = updates
  assert.ok(count > 0)
  a.toggleTheme()
  assert.equal(updates, count)
  a.dispose()
  b.dispose()
})
