/** Re-evaluate saved Chrome captures without invoking the renderer or trusting its own pass flag. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'

const folder = process.argv[2]
if (!folder) throw Error('Expected a directory containing a surface report and its PNGs')
const report = JSON.parse(readFileSync(join(folder, 'report.json'), 'utf8'))
const cases = JSON.parse(
  readFileSync('docs/features/semantic-spatial-interface/v3/contract-cases.json', 'utf8'),
)
if (report.stage !== 'complete' || report.errors.length)
  throw Error('Incomplete device run: ' + report.stage)
function pixels(name, width = 400, height = 200) {
  const image = PNG.sync.read(readFileSync(join(folder, name + '.png')))
  assert.equal(image.width, width)
  assert.equal(image.height, height)
  return (x, y) => image.data.subarray((x + width * y) * 4, (x + width * y) * 4 + 3)
}
function score(expected, actual) {
  const values = {}
  for (const [name, x, y, w, h] of [
    ['text', 20, 10, 80, 45],
    ['icon', 348, 60, 32, 36],
  ]) {
    let total = 0,
      agree = 0
    for (let u = x; u < x + w; u++)
      for (let v = y; v < y + h; v++) {
        const a = expected(u, v)[0] >= 128,
          b = actual(u, v)[0] >= 128
        if (a || b) total++
        if (a && b) agree++
      }
    assert.ok(total > 0 && agree / total >= 0.95, name + ' mask differs')
    values[name] = agree / total
  }
  let leak = 0,
    observed = 0
  for (let x = 0; x < 400; x++)
    for (let y = 0; y < 200; y++) {
      if ((x >= 20 && x < 100 && y >= 10 && y < 55) || (x >= 348 && x < 380 && y >= 60 && y < 96))
        continue
      if ([23, 24, 263, 264, 343, 344].includes(x) || [63, 64, 87, 88].includes(y)) continue
      const interior = x >= 24 && x < 344 && y >= 64 && y < 88
      const color = interior ? (x < 264 ? 192 : 64) : 0
      if (actual(x, y).some((c) => Math.abs(c - color) > 3)) {
        if (!interior) throw Error('Out-of-clip pixel ' + [x, y])
        leak++
      }
      if (interior) observed++
    }
  assert.ok(observed && leak / observed <= 0.005)
  return { ...values, agreement: 1 - leak / observed }
}
const result = {}
const captures = []
for (const backend of ['webgpu', 'webgl2']) {
  const rec = report.outputs[backend]
  if (!rec || !rec.adapter || /software|swiftshader|llvmpipe|fallback/i.test(rec.adapter))
    throw Error('Missing hardware ' + backend)
  const image = pixels(backend + '-panel')
  captures.push(image)
  const still = score(pixels(backend + '-expected'), image)
  const measured = [...rec.moves, ...rec.updates]
  assert.equal(rec.moves.length, 12)
  assert.equal(rec.updates.length, 8)
  const checkpoints = []
  for (const [index, camera] of [0, 0, 0, 0, ...cases.measurement.cameraX].entries()) {
    const px = pixels(backend + '-frame-' + index, 1920, 1080)
    const x = 960 - 192 * camera
    let count = 0,
      sx = 0,
      sy = 0
    for (let y = 530; y < 550; y++)
      for (let i = 0; i < 1920; i++) {
        if (px(i, y)[0] < 128) continue
        count++
        sx += i + 0.5
        sy += y + 0.5
      }
    assert.equal(count, 100)
    assert.ok(Math.abs(sx / count - x) <= 1 && Math.abs(sy / count - 540) <= 1)
    checkpoints.push([sx / count, sy / count])
  }
  assert.deepEqual(
    rec.world.map((row) => row.kind),
    cases.panel.hits.map((row) => row[0]),
  )
  for (const [i, [kind, , , , visible]] of cases.panel.hits.entries()) {
    const row = rec.world[i]
    const { x, y } = row.point
    const sample = pixels(backend + '-' + kind)(Math.round(x), Math.round(y))
    assert.equal(Number(sample[0] >= 128), visible, kind)
    assert.equal(Number(row.fallback.accepted), visible)
    assert.equal(row.captureEvidence.frame, row.fallback.frame)
    assert.equal(row.captureEvidence.rgbaBytes, 400 * 200 * 4)
    assert.equal(row.fallback.sampledBytes, kind === 'otherFrame' ? 0 : 4)
    assert.equal(row.input.events, 1)
    assert.ok(
      Math.abs(row.input.accepted[0] - 100) <= 1e-6 && Math.abs(row.input.accepted[1] - 150) <= 1e-6,
    )
  }
  assert.deepEqual(rec.brightness.changes, [65])
  assert.equal(rec.semantic.length, 4)
  for (const roles of rec.semantic) assert.deepEqual(roles, rec.semantic[0])
  assert.ok(rec.semantic[0].some(([role, name]) => role === 'button' && name === '상세'))
  let extended = false
  if (rec.scaled || process.argv.includes('--extended')) {
    assert.equal(rec.scaled.length, 10)
    for (const [index, camera] of [0, ...cases.measurement.cameraX, 0].entries()) {
      const px = pixels(backend + '-scaled-' + index, 1000, 700)
      const row = rec.scaled[index]
      const x = 500 - 80 * camera
      let count = 0,
        sumX = 0,
        sumY = 0
      for (let u = 0; u < 1000; u++)
        for (let v = 330; v < 370; v++) {
          if (px(u, v)[0] < 128) continue
          count++
          sumX += u + 0.5
          sumY += v + 0.5
        }
      const hidden = index === 9
      assert.equal(count, hidden ? 0 : 100)
      if (!hidden) assert.ok(Math.abs(sumX / count - x) <= 1 && Math.abs(sumY / count - 350) <= 1)
      assert.deepEqual(row.record.outputExtent, [1600, 1200])
      assert.equal(row.record.scale, 2)
      assert.equal(row.record.submission, row.submission)
      assert.equal(row.inputs.length, index ? 2 : 1)
      const click = row.inputs.at(-1)
      assert.deepEqual([click.x, click.y, click.key], [x, 350, hidden ? undefined : 'inspect'])
      assert.ok(row.inputs.every((input) => input.frame === row.record.frame))
      if (index) assert.equal(row.inputs[0].key, undefined)
    }
    assert.equal(rec.navigation.length, 4)
    for (const history of rec.navigation) {
      assert.equal(history.tree, rec.navigation[0].tree)
      assert.deepEqual(history.order, ['상세', '닫기', '상세'])
    }
    assert.deepEqual(rec.semantic[0][0].at(-1), [0, 100, 75])
    assert.ok(
      rec.semantic[0].some(
        ([role, name, , disabled]) => role === 'button' && name === '판매' && disabled,
      ),
    )
    extended = true
  }
  const missing = measured.filter((t) => t.deviceStatus !== 'measured' || !(t.deviceMs > 0))
  assert.ok(measured.every((t) => Number.isFinite(t.prepareMs) && Number.isFinite(t.cpuSubmitMs)))
  result[backend] = {
    still,
    checkpoints,
    extended,
    missingDeviceSamples: missing.map((t) => t.submission),
  }
}
result.cross = score(...captures)
result.readyForDeviceTiming = ['webgpu', 'webgl2'].every(
  (key) => !result[key].missingDeviceSamples.length,
)
console.log(JSON.stringify(result, null, 2))
if (!result.readyForDeviceTiming) process.exitCode = 2
