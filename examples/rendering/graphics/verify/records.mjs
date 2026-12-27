import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { near } from './clock.mjs'
import { cameraZ } from './surface.mjs'

export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const inputHash = '33dfbfadd0bfd5be14bee1c2b1e5e625bc0c33d7db1ff9fc8e4c1088d25e602b'
const revisions = {
  baseline: '03eab09ca264c61b7268d9ce54d35b2768cef539',
  surface: '9281e97a8b1bfec3a1aefd057f0e12239c25536d',
  bounds: '6c778b2c721d3e301b87a4faa831b7aee1e1c64a',
  boundedTaa: '01936a42294b9c750bff7f88abebc195dea0611a',
  weather: 'ecbc350e8614abe8a2ce1ad880fd1c5a8c757d1b',
}

export function sessions() {
  const seen = new Set(),
    scripts = new Map(),
    adapters = new Map()
  return function check(s, { api, height, mode, version }, name) {
    assert(s.id && !seen.has(s.id), 'repeated browser session')
    seen.add(s.id)
    assert.equal(s.input, inputHash)
    assert.deepEqual(
      [s.api, s.height, s.width, s.data.mode, s.data.name],
      [api, height, (height * 16) / 9, mode, name],
    )
    assert.equal(s.browser, '159.0.8154.113')
    // The first small baseline scenes were recorded before driver profiles.
    const original = api === 'webgpu' && height <= 180 && version === 'baseline'
    if (original) assert.equal(s.head, '3d29f34aed6fd1eab6fdccd819179f0d912e71e8')
    assert.equal(s.driver, original ? undefined : api === 'webgpu' ? 'default' : 'commands')
    assert.equal(s.gpu.adapter.fallback, false)
    assert.match(s.gpu.adapter.name, /Apple M1 Max/)
    if (!adapters.has(api)) adapters.set(api, s.gpu.adapter)
    assert.deepEqual(s.gpu.adapter, adapters.get(api))
    assert(s.stats.textures === 0 && s.stats.buffers === 0)
    if (s.build) {
      assert.equal(s.build.version, version)
      assert.equal(s.build.revision, revisions[version])
      const feature = version === 'boundedTaa' ? (height < 1080 ? 'bounds' : 'combined') : version
      if (version === 'boundedTaa') assert.equal(s.build.features, feature)
      assert.match(s.build.script, /^[0-9a-f]{64}$/)
      if (!scripts.has(feature)) scripts.set(feature, s.build.script)
      assert.equal(s.build.script, scripts.get(feature))
    } else assert(name === 'capture' && height <= 720 && version === 'baseline')
    if (s.data.kind) {
      assert.deepEqual([s.data.api, s.data.height, s.data.version], [api, height, version])
      assert.equal(s.data.start.instances, 414)
      assert.equal(s.data.resources.buffers, 0)
      assert.equal(s.data.resources.textures, 0)
    }
  }
}

// Compare every retained value, including empty passes, against the uncompressed
// browser record. Independently derive the label sequence from the archive.
export function matchCost(raw, stored, labels) {
  const { passTimes, ...summary } = raw.data.summary
  assert(Array.isArray(passTimes))
  const measures = raw.data.measures.map(({ timing, ...row }, i) => {
    const { passes, ...clock } = timing
    const encoded = stored.data.measures[i].timing.passes
    assert.equal(passes.length, encoded.length)
    passes.forEach((p, j) => {
      const [index, ...range] = encoded[j]
      assert.equal(labels[index], p.label)
      if (p.milliseconds === null) assert.equal(range.length, 0)
      else {
        near(p.begin, range[0] / 1e6, 'pass begin')
        near(p.end, range[1] / 1e6, 'pass end')
        near(p.milliseconds, (range[1] - range[0]) / 1e6, 'pass duration')
      }
    })
    return { ...row, timing: { ...clock, passes: encoded } }
  })
  assert.deepEqual({ ...raw, data: { ...raw.data, summary, measures } }, stored)
}

export function lightHistory(data, baseline) {
  const rows = data.measures
  assert.equal(rows.length, 300)
  const timeline = rows.map(({ seq, cycles, light, cascades, z, center, revision, weather }, index) => {
    assert.equal(seq, index)
    near(z, cameraZ(seq), 'camera path')
    near(center, Math.floor(cameraZ(seq) * 4) / 4, 'detail centre')
    assert.equal(revision, seq < 120 ? 1 : Math.min(seq + 1, 240))
    assert.equal(weather, seq < 150 ? 1 : 2)
    assert.equal(cycles.length, 4)
    assert(cycles.reduce((n, c) => n + c[2], 0) <= 3)
    assert(light[2] >= 0 && light[2] <= 1)
    return [seq, cycles, light, cascades]
  })
  const digest = sha(JSON.stringify(timeline))
  assert.equal(data.light, digest)
  if (baseline) assert.equal(digest, baseline)
  const stats = ['cloud.shadow', 'atmosphere.sky', 'cloud.dome', 'lighting.environment'].map((id, k) => {
    let prev = 0,
      count = 0,
      maxAge = 0,
      interval = 0,
      first
    for (const { seq, cycles } of rows) {
      const [done, captured, charged] = cycles[k]
      assert(captured >= 0 && captured <= done && done <= seq && charged >= 0)
      if (done !== prev) {
        assert.equal(done, seq)
        if (seq >= 60) {
          count++
          interval = Math.max(interval, done - prev)
          if (captured >= 150) first ??= seq
        }
        prev = done
      }
      if (seq >= 60) maxAge = Math.max(maxAge, seq - captured)
    }
    assert.deepEqual(
      [count, first],
      [
        [32, 151],
        [32, 153],
        [32, 155],
        [8, 155],
      ][k],
    )
    assert(interval <= [8, 8, 8, 30][k] && maxAge <= [8, 8, 9, 29][k])
    return { id, count, interval, maxAge, first, pass: true }
  })
  assert.deepEqual(data.rates, { stats, pass: true })
  assert.deepEqual(data.summary.rates, data.rates)
  return { digest, timeline: timeline.slice(60), rates: data.rates }
}
