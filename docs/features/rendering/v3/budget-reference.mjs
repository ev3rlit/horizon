// Arithmetic witness for a fixed 11 s window, independent of the rendering scheduler.
// Columns are shadow, atmosphere, dome, environment. One number is one part.
import assert from 'node:assert/strict'

const sizes = [6, 4, 7, 1]
const reads = [[], [0], [0, 1], [1, 2]]
for (const [fps, budget, ageLimit] of [
  [24, 6, [2, 2, 3, 11]],
  [30, 5, [4, 3, 4, 14]],
  [60, 3, [8, 8, 9, 29]],
]) {
  const zeros = () => sizes.map(() => 0)
  const count = zeros(),
    gap = zeros(),
    age = zeros(),
    last = zeros()
  const first = zeros(),
    visible = zeros(),
    progress = zeros()
  const pending = [],
    firstSlots = []
  let cost = 0,
    released = 0
  for (let frame = 1; frame < 11 * fps; frame++) {
    const period = Math.floor((8 * frame) / fps)
    if (period > released) {
      released = period
      sizes.forEach((n, id) => {
        if (id !== 3 || period % 4 === 0) pending.push(...Array(n).fill(id))
      })
    }
    const held = new Set(reads.flatMap((sources, i) => (progress[i] ? sources : [])))
    const slots = pending.splice(0, budget)
    if (frame >= fps) cost += slots.length
    if (frame >= fps && frame < fps + 4) firstSlots.push(slots.join(''))
    const finished = new Set()
    for (const id of slots) {
      assert.ok(!finished.has(id))
      if (!progress[id]) first[id] = frame
      if (++progress[id] !== sizes[id]) continue
      assert.ok(!held.has(id))
      finished.add(id)
      if (frame >= fps) {
        count[id]++
        gap[id] = Math.max(gap[id], frame - last[id])
      }
      last[id] = frame
      visible[id] = first[id]
      progress[id] = 0
    }
    if (frame >= fps) visible.forEach((f, id) => (age[id] = Math.max(age[id], frame - f)))
  }
  assert.deepEqual(count, [80, 80, 80, 20])
  assert.deepEqual(gap, [Math.ceil(fps / 8), Math.ceil(fps / 8), Math.ceil(fps / 8), fps / 2])
  assert.deepEqual(age, ageLimit)
  assert.equal(cost, 1380)
  console.log(JSON.stringify({ fps, budget, count, gap, age, cost, firstSlots }))
}
