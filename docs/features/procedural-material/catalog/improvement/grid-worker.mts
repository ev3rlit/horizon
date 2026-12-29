// One bounded CPU observer per specimen. Raw GPU data can be discarded after
// the input checksums, float hashes, measurements and display cards are recorded.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { writeFileSync, renameSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { compareMaterial } from '@everlight/rendering/material'
import { readNativeReference } from './native-reference.mjs'
import { captures } from './light.mjs'
import { hash, read } from './reference.mjs'
import { colorForComparison } from './grid-color.mjs'
import { tileValues } from './observations.mts'
import { fixed, distribution } from './structure.mjs'

async function observe() {
  const { root, record, input, basis, output } = read(process.argv[2])
  const { id, width, height, extentM } = basis,
    n = width * height
  const out = output
  mkdirSync(out, { recursive: true })
  const stream = Buffer.allocUnsafeSlow(n * 64 * record.plates.length)
  let offset = 0
  for await (const chunk of process.stdin) {
    assert.ok(offset + chunk.length <= stream.length)
    chunk.copy(stream, offset)
    offset += chunk.length
  }
  assert.equal(offset, stream.length)
  const target = readNativeReference(root, input, basis)
  const display = Uint8Array.from({ length: 65536 }, (_, i) => {
    const v = i / 65535
    return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))
  })
  // The sheet is always generated from floats *after* evaluation. Lossy WebP is
  // for visual inspection, never a quality input. Three full light frames, no resize.
  function image(side: string, captures: any) {
    const pixels = Buffer.alloc(n * 9)
    for (const [p, name] of ['diffuse', 'directional', 'hdri'].entries()) {
      const values = captures[name]
      assert.equal(values.length, n * 3)
      for (let i = 0; i < values.length; i++) {
        if (!(values[i] >= 0 && values[i] <= 1)) throw Error('bad light ' + i)
        pixels[3 * n * p + i] = display[Math.round(values[i] * 65535)]
      }
    }
    const header = Buffer.from('P6\n' + width + ' ' + 3 * height + '\n255\n')
    // Avoid competing input and output pipes when compressing a complete 1K triptych.
    const file = join(out, id + '-' + side + '.webp')
    const ppm = file + '.' + process.pid + '.ppm'
    writeFileSync(ppm, Buffer.concat([header, pixels]), { flag: 'wx' })
    try {
      execFileSync('cwebp', ['-quiet', '-q', '92', '-m', '2', '-o', file + '.part', '--', ppm], {
        stdio: ['ignore', 'ignore', 'pipe'],
        timeout: 60000,
      })
    } finally {
      unlinkSync(ppm)
    }
    const bytes = readFileSync(file + '.part')
    assert.equal(bytes.subarray(8, 12).toString(), 'WEBP')
    renameSync(file + '.part', file)
    return { pixels: hash(pixels), webp: hash(bytes), length: bytes.length }
  }
  const referenceLight = captures(target.set, 'plane', target.alpha)
  const reference = { ...target.set, captures: referenceLight }
  const negative = !!target.negativeZ
  // Some wire surfaces have no measured silhouette. Do not certify a lighting score.
  const missingMask = record.metric === 'opening' && !target.alpha
  const observed = {
    ...reference,
    ...(negative ? { normal: undefined } : {}),
    ...(negative || missingMask ? { captures: undefined } : {}),
  }
  const source = {
    channels: target.layout,
    negativeZ: target.negativeZ,
    missingMask,
    rawNormalStrength: input.binding.normal,
    ao: target.ao ? distribution(target.ao) : null,
    images: image('original', referenceLight),
  }

  const scored = new Map()
  function score(side: string, backend: string, plate: any) {
    const start = record.plates.indexOf(plate) * n * 64
    const data = stream.subarray(start, start + n * 64)
    assert.equal(data.length, n * 64)
    const raw = hash(data)
    plate.raw = raw
    if (scored.has(raw)) return { ...plate, ...scored.get(raw) }
    const planes = Array.from(
      { length: 4 },
      (_, i) => new Float32Array(data.buffer, data.byteOffset + n * 16 * i, 4 * n),
    )
    colorForComparison(planes[0], backend)
    const { set, alpha, ao } = tileValues({ x: 0, y: 0, width, height, planes }, extentM)
    const generated = { ...set, captures: captures(set, 'plane', alpha) }
    const measure = compareMaterial(observed, generated)
    assert.notEqual(measure.status, 'invalid', JSON.stringify(measure))
    const q = distribution(ao) as number[]
    const fraction = (a: Float32Array) => {
      let s = 0
      for (let i = 0; i < n; i++) s += Number(a[i] >= 0.5)
      return fixed(1 - s / n)
    }
    // Nearest rank among texels with coverage. Exclude uncovered material
    // without imposing a new threshold on partially visible threads.
    let visible = 0
    const bins = new Uint32Array(90001)
    for (let i = 0; i < n; i++) {
      if (alpha[i] <= 0) continue
      const v = set.normal!
      const angle = Math.atan2(Math.hypot(v[3 * i], v[3 * i + 1]), v[3 * i + 2])
      bins[Math.round((angle * 180000) / Math.PI)]++
      visible++
    }
    let p90 = 0,
      targetRank = Math.ceil(visible * 0.9)
    while (targetRank > bins[p90]) targetRank -= bins[p90++]
    assert.ok(visible > 0 && p90 < bins.length)
    const body = {
      p90: p90 / 1000,
      visible,
      status: measure.status,
      emss: fixed(measure.emss),
      scores: measure.scores.map(fixed),
      reasons: measure.reasons,
      diagnostics: Object.fromEntries(
        Object.entries(measure.diagnostics).map(([name, v]) => [name, fixed(v)]),
      ),
      ao: q,
      aoError: source.ao
        ? fixed(
            q.reduce((s: number, v: number, i: number) => s + Math.abs(v - (source.ao as number[])[i]), 0) / q.length,
          )
        : null,
      ...(target.alpha || missingMask ? { opening: fraction(alpha) } : {}),
      ...(backend !== 'webgl2' ? { images: image(side, generated.captures) } : {}),
    }
    scored.set(raw, body)
    return { ...plate, ...body }
  }
  const samples = []
  for (const plate of record.plates) samples.push(score(plate.side, plate.backend, plate))
  const { plates, ...metadata } = record
  const filename = join(out, id + '.json')
  writeFileSync(filename + '.part', JSON.stringify({ ...metadata, source, samples }) + '\n')
  renameSync(filename + '.part', filename)
  console.log(id, scored.size, ...samples.map((s) => s.emss ?? s.status))
}
observe().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
