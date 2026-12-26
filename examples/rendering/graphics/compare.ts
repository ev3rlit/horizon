import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { digest, load } from './freeze'
import { compareRgb } from './rgb'
import { file, readCapture } from './series'
import { settings, type Api, type Height, type Mode } from './route'

function rgb(path: string, seq: number, expected: string) {
  const bytes = gunzipSync(readFileSync(join(path + '.frames', seq + '.gz')))
  if (digest(bytes) !== expected) throw Error('Corrupt frame ' + seq)
  return bytes
}

/** A baseline mode comparison is diagnostic. A changed build is compared to the same
 * mode and must preserve the light publication history and the linear metrics too. */
export function compare(api: Api, height: Height, mode: Mode, version: string) {
  const { input, frames } = load(height)
  const { width } = settings(height, mode)
  const refMode = version === 'baseline' ? 'native' : mode
  const a = readCapture(api, height, refMode, input),
    b = readCapture(api, height, mode, input, version)
  const base = file(api, height, refMode, 'capture'),
    candidate = file(api, height, mode, 'capture', version)
  if (a.browser !== b.browser || JSON.stringify(a.gpu.adapter) !== JSON.stringify(b.gpu.adapter))
    throw Error('Cannot compare across browsers or devices')
  if (a.data.pixels.length !== frames.length || b.data.pixels.length !== frames.length)
    throw Error('Nonmatching capture lengths')
  const table = compareRgb(width, height)
  let same = 0
  for (const [i, mask] of frames.entries()) {
    const before = a.data.pixels[i],
      after = b.data.pixels[i]
    if (before.seq !== mask.seq || after.seq !== mask.seq) throw Error('Wrong mask')
    if (before.digest === after.digest) {
      same++
      table.frame(mask, null)
    } else
      table.frame(mask, [rgb(base, mask.seq, before.digest), rgb(candidate, mask.seq, after.digest)])
  }
  const result = table.finish()
  const light = a.data.light === b.data.light
  const stable = b.data.metrics.deviation <= a.data.metrics.deviation
  const reveal = b.data.metrics.revealed.p95 <= a.data.metrics.revealed.p95
  const summary = {
    input,
    api,
    height,
    mode,
    version,
    refMode,
    reference: a.id,
    comparison: b.id,
    same,
    light,
    stable,
    reveal,
    result,
    pass: version === 'baseline' ? null : result.pass && light && stable && reveal,
  }
  writeFileSync(candidate + '.diff.json', JSON.stringify(summary, null, 2) + '\n')
  return summary
}
