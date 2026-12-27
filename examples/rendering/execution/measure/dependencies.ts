// CPU-only replay of the existing sunset graph. --trace also emits each accepted request.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer } from '@everlight/rendering/host'
import { createDisplayGroup } from '@everlight/rendering/integration'
import sunset from '../../sky/sunset.scene'

const ids = ['cloud.shadow', 'atmosphere.sky', 'cloud.dome', 'lighting.environment']
const sizes = [6, 4, 7, 1]
const cases = [
  [24, 6, [2, 2, 3, 11]],
  [30, 5, [4, 3, 4, 14]],
  [60, 3, [8, 8, 9, 29]],
] as const

for (const [fps, budget, ageLimit] of cases) {
  const { world, camera, document, modules } = sunset
  const device = createRecordingDevice()
  const renderer = createRenderer({ device, modules })
  const group = createDisplayGroup()
  const stats = ids.map(() => ({
    count: 0,
    gap: 0,
    age: 0,
    cost: 0,
    last: 0,
    visible: 0,
    first: 0,
    part: 0,
  }))
  const digest = createHash('sha256')
  const pinned = ids.map(() => new Map<string, number[]>())
  const used = new Map<string, number>()
  const links = new Set<string>()
  try {
    const view = await renderer.view({
      id: 'left',
      world,
      camera,
      document,
      size: [320, 180],
      cycleBudget: budget,
      cycleOrder: 'dependency',
    })
    for (let seq = 0; seq < 11 * fps; seq++) {
      const result = group.render({
        seq,
        time: seq / fps,
        delta: seq ? 1 / fps : 0,
        views: [view],
        cycleBudget: budget,
      })
      assert.equal(result.cycles.length, 0)
      const { cycles, warnings, reads } = view.inspect().execution
      assert.deepEqual(warnings, [])
      assert.ok(reads && reads.length)
      const decisions = ids.map((id) => cycles.find((d) => d.id === id)!)
      assert.ok(cycles.reduce((sum, d) => sum + d.charged, 0) <= budget)
      const firstPart = decisions.map((d, i) => {
        const s = stats[i]
        if (d.parts && !s.part) {
          pinned[i].clear()
          s.first = seq
        }
        const completed = d.completed === seq
        assert.equal(s.part + d.parts, completed ? sizes[i] : d.part)
        if (seq >= fps) {
          s.cost += d.charged
          if (completed) {
            s.gap = Math.max(s.gap, seq - s.last)
            s.count++
          }
        }
        if (completed) {
          s.last = seq
          s.visible = s.first
        }
        s.part = d.part
        if (seq >= fps) s.age = Math.max(s.age, seq - s.visible)
        return d.parts || s.part ? s.first : null
      })
      const firstUse = []
      for (const { resource, producer, reader, pass, revision, copy, next, mix } of reads) {
        assert.ok(mix >= 0 && mix <= 1)
        if (used.get(resource) !== revision) {
          firstUse.push({ resource, revision, pass })
          used.set(resource, revision)
        }
        if (!reader || !ids.includes(reader)) continue
        links.add(producer + '>' + reader)
        const captures = pinned[ids.indexOf(reader)]
        const key = pass + '/' + resource
        const pair = [revision, copy, next, mix]
        if (captures.has(key)) assert.deepEqual(pair, captures.get(key), key)
        else captures.set(key, pair)
      }
      const row = JSON.stringify({ fps, budget, seq, firstPart, decisions, reads, firstUse })
      digest.update(row + '\n')
      if (process.argv.includes('--trace')) console.log(row)
      device.clear()
    }
    const count = stats.map((s) => s.count),
      gap = stats.map((s) => s.gap),
      age = stats.map((s) => s.age)
    const cost = stats.reduce((sum, s) => sum + s.cost, 0)
    console.log(
      JSON.stringify({
        fps,
        budget,
        ids,
        count,
        gap,
        age,
        cost,
        links: [...links],
        trace: digest.digest('hex'),
      }),
    )
    assert.deepEqual(count, [80, 80, 80, 20])
    assert.equal(cost, 1380)
    assert.ok(gap.every((value, i) => value <= Math.ceil(fps / (i === 3 ? 2 : 8))))
    assert.ok(age.every((value, i) => value <= ageLimit[i]))
    for (const [source, reader] of [
      [0, 1],
      [0, 2],
      [1, 2],
      [1, 3],
      [2, 3],
    ])
      assert.ok(links.has(ids[source] + '>' + ids[reader]))
  } finally {
    group.dispose()
    renderer.dispose()
    assert.deepEqual(device.live, [])
  }
}
