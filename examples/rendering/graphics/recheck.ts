/** Reproduce timing and image statistics from committed samples, without a browser. */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { select } from './masks'
import { visibility } from './visibility'
import { route } from './route'
import { verifyArchive, type Archive } from './unpack'

const dir = 'docs/features/graphics/v1/measurements'
const read = (file: string): Archive => JSON.parse(gunzipSync(readFileSync(join(dir, file))).toString())
const ids = new Set<string>()
const jobs = readdirSync(dir).filter((file) => /^web(gpu|gl2)-(720|1080)-\w+-\w+\.json\.gz$/.test(file))
const frozen = read('webgpu-720-native-baseline.json.gz').input
for (const api of ['webgpu', 'webgl2']) {
  for (const height of [720, 1080] as const) {
    const prefix = api + '-' + height + '-'
    const records = jobs.filter((file) => file.startsWith(prefix)).sort()
    if (!records.length) continue
    const native = read(prefix + 'native-baseline.json.gz')
    const masks = select(height)
    const totals = {
      records: 0,
      trials: 0,
      frames: 0,
      valid: 0,
      missing: 0,
      depth: 0,
      contacts: 0,
      maxContactMm: 0,
    }
    const baseline = visibility()
    for (const file of records) {
      const record = read(file)
      assert.equal(file, [record.api, record.height, record.mode, record.version].join('-') + '.json.gz')
      assert.equal(record.input, frozen)
      const { samples, contacts, pixels, valid, surfaces, detail } = verifyArchive(record, native, masks)
      if (record.version === 'baseline') {
        for (const key of Object.keys(surfaces) as (keyof typeof surfaces)[]) {
          const target = baseline.surfaces[key],
            sample = surfaces[key]
          target.count += sample.count
          target.maxRelative = Math.max(target.maxRelative, sample.maxRelative)
          target.maxHeightMm = Math.max(target.maxHeightMm, sample.maxHeightMm)
        }
        detail.forEach((n, i) => (baseline.detail[i] += n))
      }
      for (const run of [record.capture, ...record.runs]) {
        assert.ok(run.id && !ids.has(run.id), 'Repeated visit in ' + file)
        ids.add(run.id)
      }
      totals.records++
      totals.trials += record.runs.length
      totals.frames += pixels
      totals.valid += valid
      totals.missing += record.runs.length * route.frames - valid
      totals.depth += samples
      totals.contacts += contacts
      if (record.capture.data.kind === 'capture')
        totals.maxContactMm = Math.max(totals.maxContactMm, record.capture.data.contact * 1000)
    }
    console.log(prefix, JSON.stringify(totals))
    console.log('baseline', JSON.stringify(baseline.surfaces), 'detail frames', baseline.detail)
  }
}
