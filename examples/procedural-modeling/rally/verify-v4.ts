// Functional runs only. One fresh directory and one explicitly selected API per invocation.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { prepareV4, buildId } from './evidence'
import { capture } from './capture'
import { schedule, comparisons } from './shots'
import { checkPhotos } from './photo-proof'
import type { Variant } from './page'
import type { Stage } from './photography'

export async function runV4(args: string[]) {
  const [mode, dir, api, key = 'M1R1', level = 'photo'] = args
  if (!dir?.trim() || args.length > 5) throw Error('Expected mode and evidence directory')
  const root = resolve(dir)
  if (mode === '--prepare' && args.length === 2) {
    mkdirSync(root)
    const p = await prepareV4(root)
    return { root, build: p.build, outputs: p.outputs, complete: p.complete, motion: p.motion }
  }
  if (mode === '--verify' && args.length === 2) {
    const p = await prepareV4(root, true)
    assert.ok(p.complete)
    const gl = await checkPhotos(root, p.build, 'webgl2')
    const gpu = await checkPhotos(root, p.build, 'webgpu')
    assert.equal(gl.browser, gpu.browser)
    return { root, build: p.build, gl, gpu }
  }
  if (api !== 'webgl2' && api !== 'webgpu') throw Error('Pick one API')
  if (mode === '--control' || mode === '--verify-control') {
    if (
      !['M0R0', 'M0R1', 'M1R0', 'M1R1'].includes(key) ||
      !['light', 'material', 'grain', 'photo'].includes(level) ||
      (level !== 'photo' && key !== 'M0R1')
    )
      throw Error('Unexpected comparison')
    const variant = key as Variant
    const stage = level as Stage
    const build = buildId()
    if (mode === '--control') await capture(root, api, comparisons(), 3840, 2160, variant, stage, true)
    return checkPhotos(root, build, api, variant, stage, true)
  }
  if ((mode === '--functional' || mode === '--check') && args.length === 3) {
    const p = JSON.parse(readFileSync(join(root, 'rally07-v4-prepared.json'), 'utf8'))
    assert.equal(p.series, 'rally07-v4')
    assert.equal(p.complete, true)
    if (mode === '--functional') {
      assert.equal(p.build, buildId(), 'CPU build mismatch')
      await capture(join(root, api), api, schedule(), 3840, 2160, 'M1R1')
    }
    return checkPhotos(root, p.build, api)
  }
  throw Error('Unknown v4 mode')
}
if (import.meta.main) console.log(JSON.stringify(await runV4(process.argv.slice(2)), null, 2))
