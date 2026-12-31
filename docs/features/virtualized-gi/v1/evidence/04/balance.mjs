// Additional signed diagnostics; the official decision remains the original five-view H0 score.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { film } from './film.mjs'
import { fixture, hash } from '../03/collect.mjs'
const [label, prior = 'V0', subset = 'tower-fhd,basin-fhd,tower,basin,detail'] = process.argv.slice(2)
function live(label, api, spec, policy) {
  const dir = join('artifacts/virtualized-gi/04', label, 'layers')
  const name = join(dir, ['standalone', api, spec.id, policy, 1, 'layers'].join('-') + '.json')
  if (!existsSync(name)) return
  const binary = readFileSync(name)
  const r = JSON.parse(binary)
  assert.deepEqual(r.frame, {
    size: spec.size,
    sourceKey: spec.source[0],
    viewKey: spec.stillView[0],
    time: 7.68,
  })
  assert(r.api === api && r.policy === policy)
  if (policy === 'V') assert(r.independentClosure && r.closure.pass)
  const data = (k) => {
    const file = r.files[k],
      b = readFileSync(join(dir, file.name))
    assert.equal(hash(b), file.sha256)
    assert.equal(
      b.length,
      spec.size[0] * spec.size[1] * (k === 'surface' ? 1 : k === 'confidence' ? 4 : 12),
    )
    return k === 'surface' ? b : new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)
  }
  return {
    digest: hash(binary),
    build: r.build,
    c: data('confidence'),
    s: data('surface'),
    i: data('indirect'),
    t: data('total'),
    e: data('emission'),
    d: data('direct'),
  }
}
function compare(spec, prev, next, ref) {
  const [width, height] = spec.size
  const l = (a, i) => a[3 * i] * 0.2126 + a[3 * i + 1] * 0.7152 + a[3 * i + 2] * 0.0722
  const zones = {}
  for (const [id, [x, y, w, h]] of Object.entries({ full: [0, 0, width, height], ...spec.roi })) {
    let visible = 0,
      high = 0,
      positive = 0,
      changed = 0,
      lost = 0,
      gained = 0,
      emission = 0,
      indirectChangeAtZero = 0
    const channels = {}
    for (const channel of ['i', 't']) {
      let oldError = 0,
        error = 0,
        base = 0,
        now = 0,
        expected = 0,
        noise = 0,
        under = 0,
        over = 0,
        absChange = 0
      const [a, b] = ref[channel],
        before = prev[channel],
        after = next[channel]
      for (let j = y; j < y + h; j++)
        for (let k = x; k < x + w; k++) {
          const i = j * width + k
          const a0 = l(a, i),
            a1 = l(b, i),
            mean = (a0 + a1) * 0.5
          const v = l(after, i),
            u = l(before, i)
          base += u
          now += v
          expected += Math.abs(mean)
          noise += Math.abs(a0 - a1)
          oldError += Math.abs(u - mean)
          error += Math.abs(v - mean)
          absChange += Math.abs(v - u)
          under += Math.max(0, mean - v)
          over += Math.max(0, v - mean)
          if (channel === 'i') {
            changed += Number(u !== v)
            emission += Number(l(prev.e, i) !== l(next.e, i))
            if (ref.hit[i] < 0) continue
            const old = prev.s[i] && prev.c[i] >= 0.8,
              current = next.s[i] && next.c[i] >= 0.8
            visible++
            high += Number(current)
            positive += Number(next.s[i] && next.c[i] > 0)
            lost += Number(old && !current)
            gained += Number(!old && current)
            indirectChangeAtZero += Number(u !== v && prev.c[i] === 0 && next.c[i] === 0)
          }
        }
      const den = Math.max(0.01 * w * h, expected)
      channels[channel] = {
        prior: oldError / den,
        err: error / den,
        diff: (error - oldError) / den,
        noise: noise / den,
        under: under / den,
        over: over / den,
        signal: expected,
        priorY: base,
        nextY: now,
        absChange,
      }
      assert(Math.abs(error - under - over) / den < 1e-8)
    }
    zones[id] = {
      visible,
      high,
      positive,
      lost,
      gained,
      changed,
      emission,
      indirectChangeAtZero,
      channels,
    }
  }
  return zones
}
const rows = []
for (const spec of fixture.views.filter((v) => subset.split(',').includes(v.id))) {
  const pair = [1306, 1879].map((seed) => film(spec, seed))
  const ref = {
    hit: pair[0].read('instance', Int32Array),
    i: pair.map((f) => f.read('indirect')),
    t: pair.map((f) => f.read('radiance')),
  }
  assert.deepEqual(ref.hit, pair[1].read('instance', Int32Array))
  for (const api of ['webgpu', 'webgl2']) {
    const next = live(label, api, spec, 'V'),
      prev = live(prior, api, spec, prior === label ? 'B' : 'V')
    if (!next || !prev) continue
    const zones = compare(spec, prev, next, ref)
    const score = join(import.meta.dirname, 'quality', label, api, spec.id + '.json')
    if (existsSync(score)) {
      const q = JSON.parse(readFileSync(score))
      assert.equal(q.build, next.build)
      for (const [id, r] of Object.entries(zones)) {
        assert(Math.abs(r.channels.i.err - q.regions[id].indirect.next) < 1e-8)
        assert(Math.abs(r.channels.t.err - q.regions[id].total.next) < 1e-8)
      }
      assert.equal(q.coverage.visible, zones.full.visible)
      assert.equal(q.coverage.covered, zones.full.high)
    }
    const r = {
      id: spec.id,
      api,
      previous: [prior, prior === label ? 'B' : 'V', prev.build, prev.digest],
      next: [label, 'V', next.build, next.digest],
      zones,
    }
    rows.push(r)
    console.log(
      api,
      r.id,
      zones.full.high,
      zones.full.gained - zones.full.lost,
      Object.entries(zones)
        .map(
          ([k, v]) =>
            k +
            ' ' +
            v.channels.i.err.toFixed(5) +
            ' (' +
            v.channels.i.under.toFixed(4) +
            ' / ' +
            v.channels.i.over.toFixed(4) +
            ')',
        )
        .join(' '),
    )
  }
}
mkdirSync(join(import.meta.dirname, 'reports'), { recursive: true })
writeFileSync(
  join(import.meta.dirname, 'reports', label + '-from-' + prior + '.json'),
  JSON.stringify(rows, null, 2) + '\n',
)
