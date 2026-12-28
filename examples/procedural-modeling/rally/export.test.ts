import assert from 'node:assert/strict'
import test from 'node:test'
import { Car, base, edited, Z } from './parts'
import { buildCar } from './car'
import { exportCar, verifyCarGlb } from './export'

for (const state of [base, edited]) {
  test(
    'Rally GLB retains the ' +
      (state.lit ? 'edited illuminated' : 'base unlit') +
      ' assembly in both readers',
    async () => {
      const car = buildCar(state)
      const { bytes, report } = await verifyCarGlb(car, state)
      const json = JSON.parse(
        Buffer.from(bytes).toString('utf8', 20, 20 + new DataView(bytes.buffer).getUint32(12, true)),
      )
      assert.equal(report.mapping.length, car.parts.length)
      assert.equal(report.losses.filter((i) => i.item === 'surface').length, 4)
      assert.ok(report.losses.some((i) => i.item === 'pattern'))
      assert.ok(report.losses.some((i) => i.item === 'thickness'))
      assert.deepEqual(json.extensionsRequired, json.extensionsUsed)
      assert.ok(json.extensionsRequired.includes('KHR_materials_clearcoat'))
      assert.ok(json.extensionsRequired.includes('KHR_materials_transmission'))
      assert.equal(json.extensionsRequired.includes('KHR_materials_emissive_strength'), state.lit)
      assert.equal(json.images.filter((img: { name: string }) => img.name === 'doorNumber').length, 1)
    },
  )
}
test('Independent reader catches altered tangent signs before consulting the unchanged report', async () => {
  const car = new Car(base)
  car.group('Test').box('Panel', 'body', Z, [12, 21, 42])
  const file = exportCar(car, base)
  const bytes = Buffer.from(file.bytes)
  const end = 20 + bytes.readUInt32LE(12)
  const doc = JSON.parse(bytes.toString('utf8', 20, end))
  const accessor = doc.accessors[doc.meshes[0].primitives[0].attributes.TANGENT]
  const sign = end + 8 + doc.bufferViews[accessor.bufferView].byteOffset + 12
  bytes.writeFloatLE(-bytes.readFloatLE(sign), sign)
  await assert.rejects(verifyCarGlb(car, base, { ...file, bytes }), /independent\/tangent/)
})
test('Delivery refuses stale assembly mappings and losses independently of the byte stream', async () => {
  const car = new Car(base)
  car.group('Test').box('Glass', 'glass', Z, [12, 21, 42])
  const file = exportCar(car, base)
  for (const report of [
    { ...file.report, mapping: [] },
    { ...file.report, losses: file.report.losses.filter((i) => i.item !== 'thickness') },
  ])
    await assert.rejects(verifyCarGlb(car, base, { ...file, report }))
})

test('V4 approves each measured thickness and procedural fallback at its own placement', async () => {
  const { buildV4 } = await import('./car')
  const { verifyLosses } = await import('./export')
  const car = buildV4()
  const { report } = exportCar(car, base)
  const effects = report.losses.filter((l) => l.item === 'program')
  assert.deepEqual([...new Set(effects.map((l) => l.path.at(-1)))].sort(), [
    'coat',
    'compound',
    'hide',
    'machined',
  ])
  for (const loss of [effects[0], report.losses.find((l) => l.item === 'thickness')!]) {
    assert.throws(
      () =>
        verifyLosses(
          car,
          base,
          report.losses.map((l) => (l === loss ? { ...l, path: ['rally07', 'alien'] } : l)),
        ),
      /placement/,
    )
  }
})
