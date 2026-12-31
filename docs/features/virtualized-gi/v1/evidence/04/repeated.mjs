// Match each still capture to its own raw receipts, and A/B/V to a single immutable input.
// Do not pool pixels, select the best trial, or infer the crossing time from an endpoint.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { fixture, hash } from '../03/collect.mjs'
import { fingerprint } from './build.mjs'
import { dist } from './ledger.mjs'

const root = import.meta.dirname
const path = (...p) => join(root, ...p)
const json = (file) => JSON.parse(readFileSync(file))
export function checkTrial({ score, spec, api, build, trial, records, ref }) {
  assert.deepEqual([score.api, score.observation, score.build], [api, spec.id, build])
  const phases = ['A', 'B', 'V']
  assert.equal(records.length, phases.length)
  assert.deepEqual([...records.map((r) => r.digest), ref], score.inputs)
  for (const [index, { receipt: r, meta: m }] of records.entries()) {
    const role = phases[index]
    assert.deepEqual([r.build, r.api, r.policy], [build, api, role])
    assert.deepEqual(r.frame, {
      viewKey: spec.stillView[0], sourceKey: spec.source[0], time: 7.68, size: spec.size,
    })
    assert.deepEqual([m.host,m.api,m.view,m.size,m.requested,m.trial,m.mode,m.build,m.input],
      ['standalone',api,spec.id,spec.size,role,trial,'layers',build,hash(JSON.stringify(spec))])
    assert.deepEqual(m.errors, [])
    assert(m.admittedAt && Date.parse(m.end) - Date.parse(m.admittedAt) < 90000)
    assert.equal(m.system.scale, 1)
    assert.equal(m.adapter, records[0].meta.adapter)
    assert.equal(m.chrome, records[0].meta.chrome)
  }
  const v = records[2].receipt
  const c = score.coverage
  assert(v.independentClosure && v.closure?.pass && v.closure.outside === 0)
  assert(v.execution.virtual?.selection)
  assert(c.visible > 0 && c.covered >= 0 && c.covered <= c.visible)
  assert.equal(c.covered / c.visible, c.ratio)
  assert.equal(c.completedMs, v.completedMs)
  return { trial, observedMs: v.completedMs, startupMs: v.startupMs, published: v.execution.published,
    bound: v.execution.support, high: c.covered, denominator: c.visible, ratio: c.ratio,
    mismatch: c.mismatchesV, indirect: score.regions.full.indirect.next,
    total: score.regions.full.total.next, proof: null }
}
function compare(label) {
  const build = fingerprint(join('artifacts/virtualized-gi',
    label === 'V0' ? '03/20261231-v0' : '04/' + label, 'standalone'))
  const all = {label, build, endpoint: [], missing: [], protectedAreas: []}
  const names = [label,label+'-S2',label+'-S3']
  const run = (key) => {
    const f = path('reports',key+'.json')
    return existsSync(f) ? json(f) : null
  }
  for (const api of ['webgpu','webgl2']) {
    for (const spec of fixture.views) {
      const samples = []
      const ref = hash(readFileSync(join('artifacts/hybrid-lighting/04/reference',spec.id,'cold/still/pair.json')))
      for (const [k, name] of names.entries()) {
        const trial = k+1
        const dir = path('quality',name,api)
        const file = join(dir,spec.id+'.json')
        if (!existsSync(file)) { all.missing.push({api, id:spec.id, trial}); continue }
        const score = json(file)
        const records = ['A','B','V'].map((role) => {
          const f = join(dir,'receipts',['standalone',api,spec.id,role,trial,'layers'].join('-')+'.json')
          const raw = readFileSync(f)
          return { receipt: JSON.parse(raw), digest: hash(raw),
            meta: JSON.parse(gunzipSync(readFileSync(f+'.gz'))) }
        })
        samples.push(checkTrial({score,spec,api,build,trial,records,ref}))
      }
      assert(new Set(samples.map((r)=>r.denominator)).size<=1)
      const n = samples.length
      const ratio = dist(samples.map((s)=>s.ratio))
      const full = n===3
      const high = samples.map((s)=>s.high)
      const above = samples.filter((s)=>s.ratio>=0.9).length
      all.endpoint.push({api,id:spec.id,full,n,samples,ratio,high,above,proof:null})
      console.log(label,api,spec.id,high.join('/'),full ? (100*ratio.p50).toFixed(5)+'%' : 'partial')
    }
    for (const [t,name] of names.entries()) {
      const q = run(name)?.quality.find((a)=>a.api===api)
      if (!q || q.views.length !== 5) continue
      const counts = (role) => q.guards.filter((g)=>g.fails.includes(role)).length
      all.protectedAreas.push({api,trial:t+1, A: counts('A'), B: counts('B'),
        scenes:q.criteria, errors:q.guards.map(({key,channel,fails})=>({key,channel,fails}))})
    }
  }
  writeFileSync(path('reports',label+'-repeated.json'), JSON.stringify(all,null,2)+'\n')
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  for (const label of process.argv.slice(2)) compare(label)
