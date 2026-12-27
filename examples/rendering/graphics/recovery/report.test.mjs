import assert from 'node:assert/strict'
import test from 'node:test'
import { checkFiles, checkedSeries, sensitivity } from './report.mjs'

function inputs() {
  const specification = {}
  for (const api of ['webgpu', 'webgl2'])
    for (const h of [720, 1080])
      for (const mode of ['native', 'spatial', 'temporal', 'taa']) {
        const key = [api, h, mode].join('-')
        specification[key + '-baseline'] = { timing: { gpu95: 10, valid: 1200 } }
        specification[key + '-one'] = {
          timing: { gpu95: 9, valid: 1200 },
          decision: { image: true, enough: true, pass: true },
          orders: [
            { idle50: 0.95, idle95: 1.1, pass: true },
            { idle50: 0.95, idle95: 1.1, pass: true },
          ],
        }
      }
  return specification
}
test('all cells require matching images, a ten percent gain and both orders', () => {
  const data = inputs()
  const key = 'webgl2-720-temporal'
  assert.equal(checkedSeries(data).accepted.length, 16)
  const x = data[key + '-one']
  x.orders.pop()
  assert.throws(() => checkedSeries(data))
  x.decision.pass = false
  assert.throws(() => checkedSeries(data))
  x.orders.push({ idle50: 0.951, idle95: 1.1, pass: false })
  data[key + '-two'] = structuredClone(x)
  assert.deepEqual(checkedSeries(data).pending, [key])
  assert.equal(checkedSeries(data).rows.find((r) => r.id === key).saved, 'baseline')
  data[key + '-three'] = structuredClone(x)
  assert.throws(() => checkedSeries(data))
})
test('reject a trial after acceptance, invalid evidence or a missing treatment', () => {
  const key = 'webgpu-1080-spatial'
  for (const mutate of [
    (x) => (x[key + '-two'] = structuredClone(x[key + '-one'])),
    (x) => (x[key + '-one'].timing.valid = 1139),
    (x) => (x[key + '-baseline'].timing.gpu95 = Infinity),
    (x) => (x[key + '-baseline'].timing.valid = 1199.5),
    (x) => (x[key + '-one'].timing.gpu95 = -1),
    (x) => (x['webgl2-180-spatial-baseline'] = x[key + '-baseline']),
    (x) => (x[key + '-one'].decision.image = false),
    (x) => (x[key + '-one'].timing.gpu95 = 9.00001),
    (x) => (x[key + '-one'].orders[0].idle95 = 1.101),
    (x) => delete x[key + '-one'],
  ]) {
    const data = inputs()
    mutate(data)
    assert.throws(() => checkedSeries(data))
  }
})
test('a missing or unregistered set of controls cannot silently drop out of the report', () => {
  const key = 'webgl2-720-native-prefix'
  const names = [key, key + '.controls']
  const paths = names.map((n) => n + '.json.gz')
  checkFiles([...paths, 'index.html'], names)
  assert.throws(() => checkFiles(paths.slice(0, 1), names))
  assert.throws(() => checkFiles(paths, names.slice(0, 1)))
})

test('the five runs show whether the gain depends on which two browsers are compared', () => {
  const a = [10, 10, 10, 10, 10]
  const result = sensitivity(a, [8, 9, 9.001, 10, 11])
  assert.equal(result.faster, 15)
  assert.equal(result.tenPercent, 10)
  assert(result.min < 0 && result.max > 0.19)
  assert.throws(() => sensitivity(a, a.slice(0, 4)))
  assert.throws(() => sensitivity([0, ...a.slice(1)], a))
})
