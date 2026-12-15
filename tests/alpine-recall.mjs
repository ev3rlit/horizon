import { alpineCase } from './alpine-cases.mjs'
import { timed } from './landscape-metrics.mjs'

// The first lap populates either policy's active buffers. Measure the same
// sequence of cuts after warming. GC is always outside the timed section.
export async function revisit(world, load, heap, queue, laps = 6) {
  const keys = world.bookmarks.map((m) => m.id)
  const frames = Array.from({ length: laps }, () => keys).flat()
  const runs = []
  for (const mode of ['noCache', 'hybrid', 'hybrid', 'noCache']) {
    const change = await load(alpineCase(world, mode), true)
    const before = await heap(true)
    const first = await queue(keys, 0)
    const sample = await queue(frames, 0)
    const after = await heap(true)
    runs.push({ mode, change, before, first, sample, after })
  }
  const result = {}
  for (const mode of ['noCache', 'hybrid']) {
    const rows = runs.filter((r) => r.mode === mode)
    result[mode] = {
      ...timed(rows),
      retained: rows.map((r) => r.after.backingStorageSize ?? null),
      jsHeap: rows.map((r) => r.after.usedSize),
    }
  }
  return { keys, laps, runs, result }
}
