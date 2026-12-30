// Compare the restored first-frame PNGs written by the native device probes.
// Display-code differences cannot establish linear-light bias or path identity.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { read } from './metrics.mjs'

const root = process.argv[2]
if (!root) throw new Error('Usage: node compare-native.mjs <native artifact directory>')
const sizes = read('shots').views.map((v) => v.size)
const bases = readdirSync(root)
  .filter((s) => /^(scan|editor)-(webgpu|webgl2)-[123]-base\.png$/.test(s))
  .sort()
const variants = ['hybrid', 'direct', 'indirect', 'edges', 'combined', 'both', 'measured']
const pairs = [],
  matchedCounters = [],
  skipped = []

function open(stem) {
  const [, api, shot, variant] = stem.split('-')
  const bytes = readFileSync(join(root, stem + '.png'))
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const { width, height, data } = PNG.sync.read(bytes)
  const [w, h] = sizes[Number(shot) - 1]
  if (width !== w || height !== h) throw new Error(stem + ' has the wrong sensor extent')
  const path = join(root, stem + '.json')
  let metadata = null
  if (existsSync(path)) {
    const report = JSON.parse(readFileSync(path, 'utf8'))
    const first = report.frames?.find((f) => f.kind === 'restored')
    if (
      !first ||
      first.sha256 !== sha256 ||
      String(report.shot) !== shot ||
      report.api !== api ||
      report.variant !== variant ||
      first.width !== w ||
      first.height !== h ||
      first.raw !== 'false' ||
      Number(first.spp) !== 1 ||
      Number(first.paths) !== w * h ||
      !Number.isFinite(Number(first.ev))
    )
      throw new Error(stem + ' does not match its restored-frame receipt')
    metadata = {
      ev: Number(first.ev),
      warm: first.warm,
      mist: first.mist,
      history: Number(first.history),
    }
  }
  return { stem, sha256, width, height, data, metadata }
}
function totals() {
  return { pixels: 0, sum: 0, squared: 0, baseY: 0, otherY: 0, counts: new Uint32Array(256) }
}
function compare(base, other, all) {
  const local = totals()
  const a = base.data,
    b = other.data
  for (let i = 0; i < a.length; i += 4) {
    const r = b[i] - a[i],
      g = b[i + 1] - a[i + 1],
      blue = b[i + 2] - a[i + 2]
    const delta = Math.max(Math.abs(r), Math.abs(g), Math.abs(blue))
    local.counts[delta]++
    local.pixels++
    local.sum += delta
    local.squared += delta * delta
    local.baseY += 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2]
    local.otherY += 0.2126 * b[i] + 0.7152 * b[i + 1] + 0.0722 * b[i + 2]
  }
  for (const k of ['pixels', 'sum', 'squared', 'baseY', 'otherY']) all[k] += local[k]
  local.counts.forEach((n, i) => {
    all.counts[i] += n
  })
  return summarize(local)
}

function summarize({ pixels, sum, squared, baseY, otherY, counts }) {
  if (!pixels) return null
  const changed = pixels - counts[0]
  const histogram = Object.fromEntries(Array.from(counts, (n, i) => [i, n]).filter(([, n]) => n))
  return {
    pixels,
    changed,
    changedFraction: changed / pixels,
    peak: Math.max(...Object.keys(histogram).map(Number)),
    mean: sum / pixels,
    rms: Math.sqrt(squared / pixels),
    meanCodeY: [baseY / pixels, otherY / pixels],
    histogram,
  }
}
const total = totals()
const measuredTotal = totals()
for (const name of bases) {
  const stem = name.slice(0, -'base.png'.length)
  const [host, api, shot] = stem.split('-')
  let base
  try {
    base = open(stem + 'base')
  } catch (error) {
    skipped.push({ name, reason: error.message })
    continue
  }
  const measured = existsSync(join(root, stem + 'measured.png')) ? open(stem + 'measured') : null
  for (const variant of variants) {
    const name = stem + variant
    if (!existsSync(join(root, name + '.png'))) continue
    try {
      const other = open(name)
      if (
        base.metadata &&
        other.metadata &&
        JSON.stringify(base.metadata) !== JSON.stringify(other.metadata)
      )
        throw new Error('Mismatched exposure, display look or history')
      if (measured && variant !== 'measured') {
        if (
          !measured.metadata ||
          !other.metadata ||
          JSON.stringify(measured.metadata) !== JSON.stringify(other.metadata)
        )
          throw new Error('Mismatched counter-enabled control')
        matchedCounters.push({
          host,
          api,
          shot,
          variant,
          sha256: [measured.sha256, other.sha256],
          ...compare(measured, other, measuredTotal),
        })
      }
      pairs.push({
        host,
        api,
        shot,
        variant,
        size: [base.width, base.height],
        exposureEV: [base.metadata?.ev ?? null, other.metadata?.ev ?? null],
        receiptVerified: !!(base.metadata && other.metadata),
        sha256: [base.sha256, other.sha256],
        ...compare(base, other, total),
      })
    } catch (error) {
      skipped.push({ name, reason: error.message })
    }
  }
}
console.log(
  JSON.stringify(
    {
      metric: 'maximum absolute RGB difference per pixel in 8-bit display code values',
      pairs,
      matchedCounters,
      aggregate: summarize(total),
      skipped,
    },
    null,
    2,
  ),
)
if (!pairs.length || skipped.length) process.exitCode = 1
