import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { recordRoute } from '../src/continuous/replay.ts'
import { createPassage } from '../src/continuous/physics.ts'

// Run from the repository root. Produces a reusable input tape, not timings.
const tape = await recordRoute()
const cart = await createPassage({ east: 2400, west: 2400 })
const laps = []
try {
  for (let lap = 1; lap <= tape.laps; lap++) {
    const before = cart.read()
    for (const row of tape.cycle) {
      if (row.drive !== undefined) cart.drive(row.drive)
      cart.step()
    }
    const last = cart.read()
    assert.equal(last.step, lap * 600)
    assert.ok(last.contacts > before.contacts && last.passed === 0)
    assert.ok(Math.abs(last.z - 3) < 0.001 && Math.abs(last.velocity) < 0.001)
    laps.push(last)
  }
} finally {
  cart.close()
}
const base = new URL('../../../artifacts/editor/continuous-authoring/', import.meta.url)
await mkdir(base, { recursive: true })
const out = new URL('route.json', base)
await writeFile(out, JSON.stringify({ tape, laps }, null, 2) + '\n')
console.log({ path: out.pathname, steps: laps.at(-1).step, edits: tape.edits.length, last: laps.at(-1) })
