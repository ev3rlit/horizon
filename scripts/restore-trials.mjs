import assert from 'node:assert/strict'
import { existsSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Point at an independently built, trusted checkout to replay an older game.
// Its imports (including its own installed engine) resolve from that checkout.
const baseline = process.env.EVERLIGHT_BASELINE
const root = fileURLToPath(new URL('../', import.meta.url))
export function reference(url, legacy) {
  if (!baseline) return import(url)
  assert.ok(isAbsolute(baseline), 'EVERLIGHT_BASELINE must be an absolute checkout path')
  const here = fileURLToPath(url)
  const candidate = join(baseline, relative(root, here))
  const old = realpathSync(
    legacy && !existsSync(candidate) ? join(baseline, relative(root, fileURLToPath(legacy))) : candidate,
  )
  assert.notEqual(old, realpathSync(here), 'The control must be a different checkout')
  return import(pathToFileURL(old))
}

// Serialize the same values as the browser. Round-trip only the second run,
// keeping the first world alive as the independent, uninterrupted control.
export const snapshot = (run) => JSON.parse(JSON.stringify(run.snapshot()))

// Check the new run before replacing it. A reload from the control must
// never erase evidence of a divergent command, timer, RNG cursor or plan.
export function checkpoint(control, current) {
  const book = snapshot(current)
  if (!baseline) return book
  const old = snapshot(control)
  assert.deepEqual(book, old)
  return old
}

export function restoreTrials(firstSeed, play) {
  const [first = firstSeed, count = 24] = process.argv.slice(2).map(Number)
  assert.ok(
    Number.isSafeInteger(first) &&
      Number.isSafeInteger(count) &&
      first > 0 &&
      count > 0 &&
      first + count - 1 <= 999999,
    'use a positive first seed and count up to seed 999999',
  )
  for (let seed = first; seed < first + count; seed++) {
    let checks = 0,
      cursor,
      random = (seed ^ 0x44130a) >>> 0
    const trial = {
      seed,
      // Independent input generator. It cannot consume either game's dice.
      pick(size) {
        assert.ok(Number.isSafeInteger(size) && size > 0)
        random = (Math.imul(random, 1664525) + 1013904223) >>> 0
        return Math.floor((random * size) / 2 ** 32)
      },
      at(position) {
        cursor = position
      },
      compare(control, resumed) {
        assert.deepEqual(snapshot(resumed), snapshot(control))
        checks++
      },
    }
    try {
      const result = play(trial)
      assert.ok(checks > 0)
      console.log(JSON.stringify({ seed, checks, ...result }))
    } catch (error) {
      console.error('Failed restore trial', { seed, cursor, checks })
      throw error
    }
  }
}
