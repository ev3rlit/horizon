import test from 'node:test'
import assert from 'node:assert/strict'
import { assemble, type Pickup } from './assembly'
import { quarter } from './body'
import { cornerJoin, corners } from './corners'
import { presets, defaults } from './parameters'

function border(p: Pickup, id: string) {
  const { mesh, matrix } = p.artifact.instances.find((i) => i.id === id)!
  const edge = new Map<number, number>()
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const z = (mesh.positions[i + 2] + matrix[11]) * 1000
    if (Math.abs(z - p.dimensions.tail + cornerJoin) > 0.001) continue
    const y = Math.round((mesh.positions[i + 1] + matrix[10]) * 1e5)
    const x = mesh.positions[i] * 1000
    edge.set(y, Math.max(edge.get(y) ?? 0, x))
  }
  return edge
}
test('each vertical row on the bed side meets its turned rear corner at the same station', (t) => {
  const body = assemble([quarter, corners])
  t.after(body.dispose)
  let worst = 0,
    count = 0
  for (const p of [
    ...presets.map((item) => item.values),
    { ...defaults, bedLength: 1450, tire: 880, archGap: 155, flare: 115, crown: 60, shoulder: 40 },
    { ...defaults, bedLength: 2130, tire: 740, archGap: 55, flare: 30, crown: 12, shoulder: -30 },
  ])
    for (const preview of [true, false]) {
      const capture = body.evaluate(p, preview)
      const a = border(capture, 'quarter_bodyR'),
        b = border(capture, 'corner_bodyR')
      assert.ok(a.size >= (preview ? 13 : 31))
      for (const [h, x] of a) {
        if (h < capture.dimensions.sill * 100) continue
        assert.ok(b.has(h), String(h))
        worst = Math.max(worst, Math.abs(x - b.get(h)!))
        count++
      }
    }
  t.diagnostic(JSON.stringify({ count, worst }))
  assert.ok(worst < 0.001)
})
