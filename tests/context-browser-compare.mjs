import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const [hardware, software] = process.argv.slice(2)
assert(hardware && software, 'Expected output directories for accelerated and software Canvas runs')
const read = (dir, name) => readFileSync(join(dir, name))
const report = (dir) => JSON.parse(read(dir, 'browser.json').toString())
const a = report(hardware)
const b = report(software)
assert(a.environment.gpu)
assert.doesNotMatch(a.environment.gpu, /SwiftShader|llvmpipe|software/i)
assert.equal(a.environment.canvas, 'enabled')
assert.match(b.environment.gpu, /SwiftShader/i)
assert.match(b.environment.canvas, /software/i)
assert.equal(a.environment.browser, b.environment.browser)
for (const path of ['context.json', 'index.html', 'inventory-test.html', 'text-only/index.html']) {
  assert(
    read(hardware, path).equals(read(software, path)),
    path + ' differs. Reuse the same VOICE_DIR and source files.',
  )
}

function frames(run) {
  return [
    ...run.initial.frames,
    ...run.batch.next,
    run.mobile.german,
    run.mobile.arabic,
    run.mobile.ja,
    run.delay.before,
    run.delay.pending,
    run.delay.after,
    run.delay.last,
    run.failure.fallback,
    run.voice.last,
  ]
}
function visible(frame) {
  const { locale, size, theme, label, lang, direction, ready, errors, version, imageSize } = frame
  return {
    locale,
    size,
    theme,
    label,
    lang,
    direction,
    ready,
    errors,
    version,
    imageSize,
    audible: frame.clip.audible,
    lines: frame.lines.map(({ key, text, plan }) => ({ key, text, wrapped: plan.lines })),
  }
}

// Antialiasing and pixel encoding can differ. Compare what a player reads,
// which frame supplies it and where the same physical input would land.
const first = frames(a.runs)
const second = frames(b.runs)
let maxDelta = 0
for (const [i, left] of first.entries()) {
  const right = second[i]
  assert.deepEqual(visible(left), visible(right), 'frame ' + i)
  for (const rect of ['button', 'native']) {
    for (const key of ['x', 'y', 'width', 'height']) {
      const delta = Math.abs(left[rect][key] - right[rect][key])
      assert(delta < 1, 'frame ' + i + ' ' + rect + '.' + key + ' differs by ' + delta + ' CSS px')
      maxDelta = Math.max(maxDelta, delta)
    }
  }
}
assert.deepEqual(a.runs.initial.names, b.runs.initial.names)
assert.deepEqual(a.runs.mobile.names, b.runs.mobile.names)
assert.deepEqual(a.runs.textOnly, b.runs.textOnly)
assert.deepEqual(a.runs.voice.order, b.runs.voice.order)
console.log('PASS', first.length, 'frames, accessible names, captions and voice events')
console.log('Maximum button and hit target difference', maxDelta, 'CSS px')
