import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { validateVirtual } from '../../../../../../packages/rendering/src/lighting/metrics.ts'
import { hash, policies } from './collect.mjs'

// Keep raw linear samples and diagnostics in separate native files. No pixel readback in timing runs.
export async function layers(page, report, view, dir, stem) {
  const handle = await page.waitForFunction(
    () => {
      const error = document.querySelector('output[data-status=error],.spatial-scan [role=alert]')
      if (error) throw Error(error.innerText)
      const data = window.__lightingLayers,
        c = document.querySelector('canvas[data-lighting]')
      if (!data || !c?.dataset.rendered) return
      const { raw, ...meta } = data
      return { ...meta, api: c.dataset.api, policy: c.dataset.policy, size: [c.width, c.height] }
    },
    undefined,
    { timeout: 45000 },
  )
  const capture = (report.capture = await handle.jsonValue())
  const policy = policies[report.requested]
  assert.deepEqual(capture.frame, {
    size: view.size,
    sourceKey: view.source[0],
    viewKey: view.stillView[0],
    time: 7.68,
  })
  assert.deepEqual(
    [capture.size, capture.api, capture.policy, capture.stats.policy, capture.stats.pipeline],
    [view.size, report.api, policy, policy, policy],
  )
  assert(
    !capture.stats.unsupported &&
      !capture.stats.preparing &&
      capture.count > 0 &&
      capture.elapsedMs >= 2000,
  )
  if (policy === 'virtual') validateVirtual(capture.stats)
  const files = (capture.files = {})
  const n = view.size[0] * view.size[1]
  const shape = {
    surface: 'u8',
    confidence: 'f32',
    row: 'i8',
    weight: 'f32',
    emission: 'rgb',
    direct: 'rgb',
    indirect: 'rgb',
    total: 'rgb',
  }
  const format = { u8: Uint8Array, i8: Int8Array, f32: Float32Array, rgb: Float32Array }
  const sum = policy === 'virtual' ? new Float64Array(3 * n) : undefined
  let surface, confidence, row
  for (const [field, kind] of Object.entries(shape)) {
    const Type = format[kind]
    const values = new Type(kind === 'rgb' ? n * 3 : n)
    const out = Buffer.from(values.buffer)
    for (let start = 0; start < out.length;) {
      const end = Math.min(out.length, start + 1024 * 1024)
      const chunk = await page.evaluate(
        ({ field, start, end, bytes, type }) => {
          const raw = window.__lightingLayers.raw[field]
          if (raw.constructor.name !== type || raw.byteLength !== bytes)
            throw Error('Invalid channel ' + field)
          const data = new Uint8Array(raw.buffer, raw.byteOffset + start, end - start)
          if (data.toBase64) return data.toBase64()
          let b = ''
          for (let i = 0; i < data.length; i += 16384)
            b += String.fromCharCode(...data.subarray(i, i + 16384))
          return btoa(b)
        },
        { field, start, end, bytes: out.length, type: Type.name },
      )
      assert.equal(out.write(chunk, start, 'base64'), end - start)
      start = end
    }
    if (field === 'surface') {
      assert(values.every((v) => v === 0 || v === 1))
      surface = values
    } else if (field === 'row') {
      assert(values.every((v) => v >= -1 && v < 32))
      row = values
    } else {
      assert(
        values.every((v) => Number.isFinite(v) && v >= 0),
        'invalid ' + field,
      )
      if (field === 'confidence') {
        confidence = values
        let visible = 0,
          nonzero = 0,
          covered = 0,
          peak = 0
        for (let i = 0; i < n; i++) {
          if (values[i] > 1 || (!surface[i] && values[i] !== 0)) throw Error('confidence range')
          visible += surface[i]
          nonzero += Number(values[i] > 0)
          covered += Number(values[i] >= 0.8)
          peak = Math.max(peak, values[i])
        }
        capture.coverage = {
          visible,
          nonzero,
          covered,
          peak,
          ratio: visible ? covered / visible : null,
          independentMask: false,
        }
      }
      if (field === 'weight')
        for (let i = 0; i < n; i++) {
          if (values[i] > confidence[i] || (row[i] < 0 && confidence[i] > 0))
            throw Error('inconsistent dominant share')
        }
      if (field === 'indirect') {
        let nonzero = 0,
          peak = 0
        for (let i = 0; i < n; i++) {
          const max = Math.max(values[i * 3], values[i * 3 + 1], values[i * 3 + 2])
          nonzero += Number(max > 0)
          peak = Math.max(peak, max)
        }
        capture.indirect = { nonzero, peak }
      }
      if (sum && kind === 'rgb') {
        if (field !== 'total') {
          for (let i = 0; i < values.length; i++) sum[i] += values[i]
        } else {
          let outside = 0,
            peak = 0,
            worst = 0
          for (let i = 0; i < values.length; i++) {
            const error = Math.abs(sum[i] - values[i])
            const tolerance = Math.max(1e-4, 0.001 * values[i])
            if (error > tolerance) outside++
            peak = Math.max(peak, error)
            worst = Math.max(worst, error / tolerance)
          }
          capture.closure = { channels: values.length, outside, peak, worst, pass: outside === 0 }
        }
      }
    }
    const name = stem + '-' + field + '.' + (kind === 'rgb' ? 'f32' : kind)
    writeFileSync(join(dir, name), out, { flag: 'wx' })
    files[field] = { name, sha256: hash(out) }
  }
  writeFileSync(
    join(dir, stem + '.json'),
    JSON.stringify(
      {
        schema: 'lighting.layers.1',
        frame: capture.frame,
        api: report.api,
        policy: report.requested,
        build: report.build,
        files,
        startupMs: capture.startupMs,
        completedMs: capture.completedMs,
        direct: policy === 'virtual' ? 'independent direct' : 'total - emission - indirect, residual',
        independentClosure: policy === 'virtual',
        ...(policy === 'virtual' && { closure: capture.closure, execution: capture.stats }),
      },
      null,
      2,
    ) + '\n',
    { flag: 'wx' },
  )
}
