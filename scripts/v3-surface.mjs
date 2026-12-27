// node --import tsx scripts/v3-surface.mjs [webgpu|webgl2]
// One exclusive real-device session. Store measurements separately from acceptance assertions.
import { withGpuPage } from '../packages/rendering/tools/gpu-page.ts'
import { within } from '../packages/rendering/tools/gpu-guard.ts'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'

const dir = 'docs/features/semantic-spatial-interface/v3'
const cases = JSON.parse(readFileSync(join(dir, 'contract-cases.json'), 'utf8'))
const font = readFileSync('node_modules/@fontsource/ibm-plex-mono/files/' + cases.display.font)
assert.equal(createHash('sha256').update(font).digest('hex'), cases.display.fontSha256)
const svg = readFileSync(join(dir, 'reference-panel.svg'), 'utf8')
const out = join(
  'artifacts/semantic-spatial-interface/v3',
  new Date().toISOString().replaceAll(':', '-'),
  'surface',
)
mkdirSync(out, { recursive: true })
const backends = process.argv.length > 2 ? process.argv.slice(2) : ['webgpu', 'webgl2']
assert.ok(backends.every((k) => k === 'webgpu' || k === 'webgl2'))
const report = {
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  backends,
  outputs: {},
  errors: [],
}
console.log(out)
function save() {
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n')
}
function mask(ref, actual, x, y, w, h) {
  let intersection = 0,
    union = 0
  const box = () => [Infinity, Infinity, -1, -1]
  const boxes = [box(), box()]
  for (let j = y; j < y + h; j++)
    for (let i = x; i < x + w; i++) {
      const idx = 4 * (i + j * ref.width)
      const flags = [ref, actual].map(({ data }, k) => {
        if (data[idx] < 128) return false
        const b = boxes[k]
        b[0] = Math.min(i, b[0])
        b[1] = Math.min(j, b[1])
        b[2] = Math.max(i, b[2])
        b[3] = Math.max(j, b[3])
        return true
      })
      if (flags.some(Boolean)) union++
      if (flags.every(Boolean)) intersection++
    }
  const iou = intersection / union
  assert.ok(iou >= 0.95, 'IoU ' + iou + ' at ' + [x, y])
  assert.ok(boxes[0].every((v, i) => Math.abs(v - boxes[1][i]) <= 1))
  return { iou, boxes }
}
function compare(ref, img) {
  const match = { label: mask(ref, img, 10, 10, 180, 46), icon: mask(ref, img, 348, 58, 42, 36) }
  for (const [name, x, y, w, h] of [
    ['filled', 25, 65, 238, 22],
    ['remaining', 265, 65, 78, 22],
    ['below', 23, 90, 320, 8],
    ['above', 23, 55, 320, 8],
  ]) {
    let same = 0
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) {
        const idx = 4 * (i + j * ref.width)
        if ([0, 1, 2, 3].every((k) => Math.abs(img.data[idx + k] - ref.data[idx + k]) <= 3)) same++
      }
    match[name] = same / (w * h)
    assert.ok(match[name] >= 0.995, name)
    if (['above', 'below'].includes(name)) assert.equal(same, w * h)
  }
  return match
}
try {
  // Wait only before acquiring the shared device reservation. Never remove a peer's lock.
  const lock = join(tmpdir(), 'everlight-execution-gpu.lock')
  const waitMs = Math.min(600000, Number(process.env.EVERLIGHT_SURFACE_WAIT_MS ?? 0))
  const until = Date.now() + waitMs
  report.stage = 'waiting'
  save()
  while (existsSync(lock) && Date.now() < until) await delay(500)
  report.head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  report.stage = 'opening'
  save()
  await withGpuPage(
    'scripts/v3-surface-page.ts',
    async (page, { browser }) => {
      report.browser = browser.version()
      report.stage = 'drawing'
      save()
      const call = (name, arg) =>
        within(name, 15000, () => page.evaluate(([k, v]) => globalThis[k](v), [name, arg]))
      const capture = async (name, width = 400, height = 200) => {
        const bytes = await within('capture', 10000, () =>
          page.screenshot({ clip: { x: 0, y: 0, width, height } }),
        )
        writeFileSync(join(out, name + '.png'), bytes)
        return PNG.sync.read(bytes)
      }
      for (const backend of backends) {
        const output = (report.outputs[backend] = { moves: [], world: [], semantic: [], updates: [] })
        try {
          await page.reload()
          await call('init', { font: font.toString('base64'), svg })
          const ref = await capture(backend + '-expected')
          output.adapter = await call('openGPU', backend)
          assert.ok(
            output.adapter && !/software|llvmpipe|swiftshader|fallback/i.test(output.adapter),
            output.adapter,
          )
          output.reference = await call('reference')
          const img = await capture(backend + '-panel')
          output.match = compare(ref, img)
          for (const value of cases.measurement.values)
            output.updates.push(await call('reference', value))
          for (const [i, x] of [0, 0, 0, 0, ...cases.measurement.cameraX].entries()) {
            const pose = await call('move', x)
            output.moves.push(pose)
            const frame = await capture(backend + '-frame-' + i, 1920, 1080)
            const expected = i < 4 ? 960 : cases.measurement.expectedX[i - 4]
            const marks = []
            for (let j = 510; j <= 570; j++)
              for (let k = 0; k < 1920; k++) {
                if (frame.data[4 * (k + j * 1920)] > 127 && j >= 530 && j < 550)
                  marks.push([k + 0.5, j + 0.5])
              }
            assert.equal(marks.length, 100)
            const center = [0, 1].map(
              (axis) => marks.reduce((sum, m) => sum + m[axis], 0) / marks.length,
            )
            assert.ok(Math.abs(center[0] - expected) <= 1 && Math.abs(center[1] - 540) <= 1)
            assert.equal(pose.glyphs, output.moves[0].glyphs)
            pose.center = center
          }
          output.scaled = []
          let lastX
          for (const [index, x] of [0, ...cases.measurement.cameraX, 0].entries()) {
            const hidden = index === 9
            const expected = 500 - 80 * x
            const pose = await call('scaledMarker', { x, hidden })
            const captureFrame = await capture(backend + '-scaled-' + index, 1000, 700)
            assert.deepEqual(pose.record.outputExtent, [1600, 1200])
            assert.equal(pose.record.scale, 2)
            assert.equal(captureFrame.data[4 * (expected + 350 * 1000)] > 127, !hidden)
            if (lastX !== undefined) await page.mouse.click(lastX, 350)
            await page.mouse.click(expected, 350)
            const inputs = await call('markerInput')
            output.scaled.push({ ...pose, inputs })
            assert.equal(inputs.length, index ? 2 : 1)
            assert.equal(inputs.at(-1).key, hidden ? undefined : 'inspect')
            assert.ok(inputs.every((input) => input.frame === pose.record.frame))
            if (index) assert.equal(inputs[0].key, undefined)
            lastX = expected
          }
          let actions = 0
          for (const [kind, , , , expected] of cases.panel.hits) {
            const pose = await call('panel', kind)
            const started = performance.now()
            const frame = await capture(backend + '-' + kind)
            const waitMs = performance.now() - started
            const { x, y } = pose.point
            const visible = frame.data[4 * (Math.round(x) + 400 * Math.round(y))] >= 128
            await call('setVisibility', visible)
            await page.mouse.click(Math.round(x), Math.round(y))
            const input = await call('read')
            // Capture timing includes the browser and PNG decode, and is never a device timestamp.
            const captureEvidence = { waitMs, rgbaBytes: frame.data.length, frame: input.frame }
            output.world.push({ kind, visible, input, ...pose, captureEvidence })
            assert.equal(visible, pose.fallback.accepted, 'GPU and sampled-depth decisions differ')
            assert.equal(pose.fallback.frame, captureEvidence.frame, 'late observation')
            actions += expected
            assert.equal(+visible, expected, kind)
            assert.equal(input.events, actions, kind)
            assert.ok(
              Math.abs(input.accepted[0] - 100) <= 1e-6 && Math.abs(input.accepted[1] - 150) <= 1e-6,
            )
          }
          const slider = await call('panel', 'brightness')
          const sliderFrame = await capture(backend + '-slider')
          await call('setVisibility', sliderFrame.data[4 * (134 + 138 * 400)] >= 128)
          await page.mouse.click(Math.round(slider.point.x), Math.round(slider.point.y))
          output.brightness = await call('read')
          assert.deepEqual(output.brightness.changes, [65])
          output.counters = await call('closeGPU')
          output.navigation = []
          for (const [i, kind] of ['dom', 'canvas', backend, backend].entries()) {
            if (kind === 'canvas' || i === 2) {
              await page.reload()
              await call('init', { font: font.toString('base64'), svg })
              actions = 0
            }
            const semantics = await call('bind', kind)
            output.semantic.push(semantics)
            assert.deepEqual(semantics, output.semantic[0])
            const button = page.getByRole('button', { name: '상세' })
            const tree = await page
              .locator('section[data-everlight-input]')
              .ariaSnapshot({ timeout: 2500 })
            await button.focus({ timeout: 2500 })
            const focus = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
            const order = [await focus()]
            await page.keyboard.press('Tab')
            order.push(await focus())
            await page.keyboard.press('Shift+Tab')
            order.push(await focus())
            output.navigation.push({ tree, order })
            assert.deepEqual(order, ['상세', '닫기', '상세'])
            assert.deepEqual(tree, output.navigation[0].tree)
            assert.ok(await page.getByRole('button', { name: '판매' }).isDisabled())
            assert.deepEqual(semantics[0].at(-1), [0, 100, 75])
            await page.keyboard.press('Enter')
            assert.equal(await call('unbind'), ++actions)
          }
          const timing = [...output.moves, ...output.updates]
          const missing = timing
            .filter((t) => t.deviceStatus !== 'measured' || !(t.deviceMs > 0))
            .map((t) => t.submission)
          output.measurement = { missing, complete: missing.length === 0 }
          output.passed = true
          console.log(
            backend,
            output.adapter,
            output.match,
            output.counters,
            output.reference.deviceStatus,
          )
        } catch (error) {
          output.passed = false
          report.errors.push(String(error.stack))
          console.error(backend, error)
        } finally {
          save()
        }
      }
    },
    { gpu: 'profile', viewport: { width: 1920, height: 1080 } },
  )
  assert.equal(report.errors.length, 0)
  report.stage = 'complete'
  report.readyForDeviceTiming =
    backends.length === 2 && backends.every((b) => report.outputs[b]?.measurement.complete)
} catch (error) {
  report.errors.push(String(error.stack))
  report.stage = report.browser ? 'failed' : 'not-run'
  throw error
} finally {
  save()
}
