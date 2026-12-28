import test from 'node:test'
import assert from 'node:assert/strict'
import { Triangle, Vector3 } from 'three'
import { buildCar } from './car'
import { base, matrix } from './parts'
import { wingSource } from './fender'
import { bindingTable, verifyBindings, boundFinish, publication, fingerprint } from './binding'
const car = buildCar(),
  a = car.artifact(),
  source = wingSource(1, 0)
const item = (id: string) => a.instances.find((i) => i.id === id)!
test('One checked row per placement. A shared mesh may have different finishes', async () => {
  const table = await bindingTable(car, source, {}, {}),
    bound = boundFinish(car)
  const chrome = item('FrontMedallion'),
    alloy = item('RearCollar-1')
  assert.equal(chrome.mesh, alloy.mesh)
  assert.notDeepEqual(bound.paint(chrome, base), bound.paint(alloy, base))
  assert.deepEqual(bound.placement(item('LeftFrontFender')), ['body', 'LeftFrontFender'])
  assert.equal(verifyBindings(car, table, JSON.parse(JSON.stringify(table))).rows.length, 1361)
  for (const bad of [
    table.rows.slice(1),
    [...table.rows, table.rows[0]],
    ...[
      { owner: { kind: 'assembly' } },
      { role: 'glass' },
      { optics: { kind: 'sheet', thicknessM: 0 } },
      { finish: 'grille' },
      { bogus: 'key' },
    ].map((change) =>
      table.rows.map((r) => (r.instance === 'LeftFrontFender' ? { ...r, ...change } : r)),
    ),
  ]) {
    assert.throws(() => verifyBindings(car, table, { ...table, rows: bad }))
  }
  assert.throws(() => verifyBindings(car, table, { ...table, assemblyDigest: '0'.repeat(64) }))
  assert.equal(await fingerprint({ a: 1, b: 2 }), await fingerprint({ b: 2, a: 1 }))
})
test('Full hit data and edit owner advance only after acknowledgment, stale tokens expire', async () => {
  const p = publication(source)
  try {
    const { mesh, matrix: m, id } = item('LeftFrontFender')
    const [v, w, x] = Array.from(mesh.indices.slice(0, 3), (i) =>
      new Vector3().fromArray(mesh.positions, i * 3).applyMatrix4(matrix(m)),
    )
    const tri = new Triangle(v, w, x),
      n = tri.getNormal(new Vector3())
    const ray = {
      instance: id,
      revision: 0,
      origin: tri.getMidpoint(new Vector3()).addScaledVector(n, 0.0005).toArray(),
      direction: n.negate().toArray(),
    }
    const token = await p.present(car, a, a, 'detail', 1, async () => 11)
    assert.equal(p.pick(token, ray).address?.part, 'left')
    await assert.rejects(p.present(car, a, a, 'preview', 1, async () => 12))
    const b = car.artifact({ ...base, revision: 1 })
    const pending = Promise.withResolvers<number>()
    const job = p.present(car, b, b, 'detail', 1, () => pending.promise)
    assert.equal(p.pick(token, ray).address?.source, 'flare')
    pending.resolve(13)
    const next = await job
    assert.throws(() => p.pick(token, ray))
    p.invalidate(1)
    assert.throws(() => p.pick(next, { ...ray, revision: 1 }))
    await assert.rejects(p.present(car, b, b, 'detail', 1, async () => 14))
    assert.equal((await p.present(car, b, b, 'detail', 2, async () => 15)).frame, 15)
  } finally {
    p.dispose()
  }
})
