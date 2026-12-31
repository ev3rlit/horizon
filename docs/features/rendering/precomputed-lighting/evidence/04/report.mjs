// Recompute every segment from raw notifications. Keep cold starts, notification ties and missing cells.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { measure, validatePolicy } from '../../../../../../packages/rendering/src/lighting/metrics.ts'

const [dir,mode] = process.argv.slice(2)
const matrix=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url)))
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const q=(xs,p=0.95)=>{
  const values=xs.filter(Number.isFinite).sort((a,b)=>a-b)
  return values.length?values[Math.ceil(p*values.length)-1]:null
}
const records=[],errors=[],missing=[],rows=[]
let machine
const numeric=(all,key)=>all.map(v=>v[key]).filter(Number.isFinite)
const range=(all,key)=>{
  const xs=numeric(all,key)
  return xs.length!==all.length?null:[Math.min(...xs),q(xs,.5),Math.max(...xs)]
}
const groups=new Set()
const views=matrix.views.map(v=>v.id)
for(const file of readdirSync(dir).filter(x=>x.endsWith('-720.json.gz')).sort()){
  const payload=readFileSync(join(dir,file))
  const r=JSON.parse(gunzipSync(payload))
  const {api,observation,policy,run,build,system,chrome,adapter}=r
  assert.equal(file,['standalone',api,observation,policy,run,720].join('-')+'.json.gz')
  assert.equal(r.mode,'throughput')
  assert.equal(r.host,'standalone')
  assert.ok(['A','B'].includes(policy) && ['webgpu','webgl2'].includes(api))
  assert.ok(views.includes(observation) && [1,2,3].includes(run))
  const key=[api,observation,policy,run].join('/')
  if(r.errors.length){errors.push({file,errors:r.errors});continue}
  const config={build,system,chrome,adapter}
  machine??=config
  assert.deepEqual(machine,config)
  assert(adapter && !/software|swiftshader|llvmpipe/i.test(adapter))
  assert(!groups.has(key))
  groups.add(key)
  const fixed=matrix.views.find(v=>v.id===observation)
  const data=r.data
  assert.equal(data.status,'done')
  assert.equal(data.observation,observation)
  assert.equal(data.api,api)
  assert.equal(data.frames,720)
  const required=policy==='A'?'direct':'hybrid'
  assert.equal(r.canvas.policy,required)
  assert.deepEqual(data.size,fixed.size)
  assert.deepEqual(r.canvas.active,fixed.size)
  const all=data.rows
  const transition=validatePolicy(all,required)
  const receipt=measure(data,matrix.segments)
  assert.deepEqual(receipt,r.summaries)
  const segments=receipt.segments.map((part,j)=>{
    const window=all.slice(j*720,(j+1)*720)
    const trace=createHash('sha256')
    for(const row of window) trace.update(JSON.stringify([row.id,row.time,row.sourceKey,row.viewKey])+'\n')
    assert.equal(trace.digest('hex'),fixed.motion[j===2?1:0])
    const delays=window.map((v,i)=>i?v.done-window[i-1].done:0)
    const costs=window.map(v=>v.submit-v.input)
    const gpu=new Map()
    const stats=window.map(row=>row.stats)
    for(const s of stats) if(s.measuredFrame!=null)gpu.set(s.measuredSubmission??s.measuredFrame,s)
    const samples=Array.from(gpu.values())
    const worst=(values)=>values.indexOf(Math.max(...values))
    return {
      segment:part.segment,fps:part.completed.fps,p95:part.completed.p95,p99:q(delays.slice(1),.99),
      ties:part.completed.ties,status:part.throughput,display:part.display,
      submitToDone:part.submitToDoneMs,fromInput:window[0].done-window[0].input,
      maxInterval:{id:worst(delays),ms:q(delays,1)},maxCpu:{id:worst(costs),ms:q(costs,1)},
      cpu:q(costs),cpuMedian:q(costs,.5),samples:samples.length,
      total:q(numeric(samples,'gpuMs')),main:q(numeric(samples,'mainGpuMs')),
      refresh:q(numeric(samples,'refreshGpuMs')),peak:q(numeric(stats,'allocatedBytes'),1),
      published:q(numeric(stats,'published'),1),reused:q(numeric(stats,'reused'),1),
      longestWait:q(numeric(stats,'oldestMs'),1),starved:q(numeric(stats,'starved'),1),
      admitted:stats.filter(s=>s.admitted>0).length,ready:stats.filter(s=>s.policy===required).length
    }
  })
  records.push({api,observation,policy,run,at:r.at,file,sha256:digest(payload),first:receipt.first,transition,segments})
}
for(const api of ['webgl2','webgpu'])for(const view of views)for(const policy of ['A','B']){
  for(const run of [1,2,3])if(!groups.has([api,view,policy,run].join('/')))missing.push({api,view,policy,run})
  const group=records.filter(v=>v.api===api && v.observation===view && v.policy===policy)
  if(group.length!==3)continue
  const segments=group.flatMap(s=>s.segments)
  const row={api,view,policy,passed:segments.filter(s=>s.status==='pass').length,
  displayed:segments.filter(s=>s.display==='pass').length,rate:segments.filter(s=>s.fps>=60).length,
  ranges:Object.fromEntries(['fps','p95','p99','cpu','cpuMedian','ties','main','refresh','total','peak','longestWait','starved'].map(k=>[k,range(segments,k)])),
  firstMs:range(group.map(r=>r.first),'doneMs'),published:range(group.map(r=>r.segments.at(-1)),'published'),perSegment:{}}
  for(const name of matrix.segments){
    const part=segments.filter(s=>s.segment===name)
    row.perSegment[name]={fps:range(part,'fps'),p95:range(part,'p95'),p99:range(part,'p99')}
  }
  rows.push(row)
}
const tests=records.filter(v=>v.policy==='B').flatMap(s=>s.segments)
const complete=missing.length===0 && errors.length===0 && tests.length===120
const pass=key=>complete&&tests.every(s=>s[key]==='pass')
console.log(JSON.stringify({schema:'hybrid.benchmark.04',machine,complete,throughput:pass('status'),display:pass('display'),sessions:records.length,errors,missing,rows,records},
  (_,v)=>typeof v==='number'&&!Number.isInteger(v)?Number(v.toFixed(5)):v))
if(mode!=='--partial')assert(complete,'Incomplete comparison. Retain missing cases and errors.')
