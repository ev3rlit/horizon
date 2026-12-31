// A/B construction and original observations are checked by report.mjs. Compare B to the same device before and after.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const [before,candidate,after]=process.argv.slice(2).map(path=>JSON.parse(readFileSync(path)))
assert(before.complete && candidate.complete)
assert.equal(after.sessions,30)
assert(after.records.every(r=>r.policy==='B'))
const {build,...environment}=before.machine
for(const row of [candidate,after]){
  const {build:tag,...rest}=row.machine
  assert.deepEqual(rest,environment)
  assert.equal(row.errors.length,0)
}
assert.equal(after.machine.build,build)
assert.notEqual(build,candidate.machine.build)
const tests=[]
for(const row of candidate.rows.filter(v=>v.policy==='B')){
  const {api,view}=row
  const frame=(report,segment)=>{
    const runs=report.records.filter(r=>r.api===api&&r.observation===view&&r.policy==='B')
    return runs.map(r=>({run:r.run,...r.segments.find(s=>s.segment===segment)}))
  }
  for(const name of Object.keys(row.perSegment)){
    const [left,middle,right]=[before,candidate,after].map(r=>frame(r,name))
    assert.equal(right.length,3)
    assert.equal(left.length,3)
    assert.equal(middle.length,3)
    const measures={}
    for(const key of ['fps','p95','p99','cpu','total','main','refresh','ties','published','reused','longestWait']){
      const stats=group=>group.map(r=>r[key]).sort((a,b)=>a-b)
      const previous=stats(left),next=stats(middle),control=stats(right),base=stats([...left,...right])
      if([...base,...next].some(x=>!Number.isFinite(x)))continue
      const high=['fps','published','reused'].includes(key)
      const change=next[0]>base.at(-1)?high?'better':'worse':next.at(-1)<base[0]?high?'worse':'better':'overlap'
      measures[key]={previous,next,control,change}
    }
    tests.push({api,view,segment:name,measures})
  }
}
assert.equal(tests.length,40)
const totals={}
for(const t of tests)for(const [key,{change}] of Object.entries(t.measures)){
  totals[key]??={better:0,overlap:0,worse:0}
  totals[key][change]++
}
console.log(JSON.stringify({previous:build,candidate:candidate.machine.build,tests,totals}))
