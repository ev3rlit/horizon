import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { parity } from './parity'
import { keys, presets, bounds, defaults } from './parameters'

function inputs() {
  const digest = (s: string) => createHash('sha256').update(s).digest('hex')
  const original = digest(presets[0].name)
  return ['example', 'editor'].flatMap((host) =>
    ['webgpu', 'webgl2'].map((api) => ({
      host,
      api,
      phase: 'complete',
      measure: true,
      chrome: 'test',
      ready: { adapter: 'test', api: api === 'webgpu' ? 'WebGPU' : 'WebGL 2' },
      build: { 'index.html': digest(host) },
      initial: { hash: original, digest: digest('light') },
      released: { handles: 0, live: { geometry: 0 } },
      previews: Object.fromEntries(keys.map((k) => [k, digest('low' + k)])),
      ...Object.fromEntries(
        keys.map((k) => {
          const { min, max } = bounds(k, defaults)
          return [k, { [defaults[k]]: original, [min]: digest(k + min), [max]: digest(k + max) }]
        }),
      ),
      ...Object.fromEntries(presets.map((p) => [p.name, digest(p.name)])),
    })),
  )
}
test('the same geometry must be observed in both UIs on both APIs', () => {
  assert.equal(parity(inputs()).runs.length, 4)
  assert.throws(() => parity(inputs().slice(1)), /Missing/)
  assert.throws(() => parity([...inputs(), inputs()[0]]), /Duplicate/)
  const changed = inputs()
  changed[3].previews.tread = changed[0].previews.rake
  assert.throws(() => parity(changed), /Mismatch/)
  const mixed = inputs()
  mixed[1].build['index.html'] = mixed[2].build['index.html']
  assert.throws(() => parity(mixed), /Different builds/)
  const leak = inputs()
  leak[0].released.handles = 1
  assert.throws(() => parity(leak))
})
