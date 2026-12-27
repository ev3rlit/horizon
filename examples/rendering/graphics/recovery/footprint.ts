import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { trace, type Mask } from '../masks'
import { eyeZ, settings, type Height } from '../route'
import { digest } from '../freeze'
import { distribution, type Capture } from '../stats'

const root = 'docs/features/graphics/v1/measurements/'
export type Temporal = 'taa' | 'temporal'

/** Map an output centre to the closest jittered camera ray. At a half-texel
 * tie the actual chosen ray depends on shader rounding and floating point. */
export function footprint(h: Height, mode: Temporal, seq: number, pixel: number) {
  const {
    width,
    inner: [w, y],
  } = settings(h, mode)
  const phase = 1 + (seq % Math.max(8, Math.floor(8 * (h / y) ** 2)))
  const shift = (radix: number) =>
    Array.from(phase.toString(radix))
      .reverse()
      .reduce((v, d, i) => v + Number(d) / radix ** (i + 1), -0.5)
  const jx = shift(2),
    jy = shift(3)
  const ax = (((pixel % width) + 0.5) * w) / width + jx
  const ay = ((Math.floor(pixel / width) + 0.5) * y) / h + jy
  const at = (i: number, j: number) => trace((i + 0.5 - jx) / w, (j + 0.5 - jy) / y, eyeZ(seq))
  if ([ax, ay].some((v) => Math.abs(v - Math.round(v)) < 0.00025)) return 'tie'
  const cx = Math.floor(ax),
    cy = Math.floor(ay)
  const ray = at(cx, cy)
  if (!ray || ray.clearance < 0.005) return 'uncertain'
  if (ray.id !== 'bed') return 'foreground'
  const around = Array.from({ length: 9 }, (_, k) => at(cx + (k % 3) - 1, cy + Math.floor(k / 3) - 1))
  if (around.some((hit) => hit && hit.id !== 'bed' && hit.distance < ray.distance * 0.92))
    return 'boundary'
  return 'open'
}

export function separate(
  h: Height,
  mode: Temporal,
  masks: Mask[],
  ref: Capture[],
  base: Capture[],
  trial: Capture[],
) {
  if (masks.length !== 240 || [ref, base, trial].some((set) => set.length !== 240))
    throw Error('Incomplete comparison')
  const groups = new Map<string, { first: number; before: number[]; after: number[] }>()
  const worst = { growth: 0, seq: 0, x: 0, y: 0, age: 0, kind: '', before: 0, after: 0 }
  const { width } = settings(h, mode)
  for (const [i, mask] of masks.entries()) {
    const { seq, reveals } = mask
    const samples = [ref[i], base[i], trial[i]]
    if (
      seq !== 60 + i ||
      samples.some((s) => s.seq !== seq || s.values.reveals.length !== reveals.length)
    )
      throw Error('Mismatch at ' + seq)
    for (const [k, [pixel, , age]] of reveals.entries()) {
      const kind = footprint(h, mode, seq, pixel)
      const bucket = groups.get(kind) ?? { first: 0, before: [], after: [] }
      if (age === 0) bucket.first++
      const [target, a, b] = samples.map((s) => s.values.reveals[k])
      const before = Math.abs(a - target),
        after = Math.abs(b - target)
      if (after - before > worst.growth)
        Object.assign(worst, {
          growth: after - before,
          seq,
          x: pixel % width,
          y: Math.floor(pixel / width),
          age,
          kind,
          before,
          after,
        })
      bucket.before.push(before)
      bucket.after.push(after)
      groups.set(kind, bucket)
    }
  }
  const rows = Object.fromEntries(
    Array.from(groups, ([kind, v]) => [
      kind,
      {
        n: v.before.length,
        first: v.first,
        before: distribution(v.before).p95,
        after: distribution(v.after).p95,
        improved: v.before.filter((x, i) => v.after[i] < x).length,
        worse: v.before.filter((x, i) => v.after[i] > x).length,
      },
    ]),
  )
  return { h, mode, rows, worst }
}

export function archived(h: 720 | 1080, mode: Temporal) {
  const spec = JSON.parse(readFileSync(root + 'input.json', 'utf8'))
  const raw = gunzipSync(readFileSync(root + 'masks/' + h + '.json.gz'))
  if (digest(raw) !== spec.files.find((v: { height: number }) => v.height === h).hash)
    throw Error('Invalid source mask')
  const masks = JSON.parse(raw.toString()).frames
  const get = (key: string, version: string) => {
    const data = JSON.parse(
      gunzipSync(readFileSync(root + 'webgpu-' + h + '-' + key + '-' + version + '.json.gz')).toString(),
    )
    if (data.height !== h || data.mode !== key || data.version !== version || data.api !== 'webgpu')
      throw Error('Mismatched source')
    return data.capture.data.pixels
  }
  return separate(h, mode, masks, get('native', 'baseline'), get(mode, 'baseline'), get(mode, 'surface'))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(
    JSON.stringify(
      ([720, 1080] as const).flatMap((h) => (['temporal', 'taa'] as const).map((m) => archived(h, m))),
      null,
      2,
    ),
  )
