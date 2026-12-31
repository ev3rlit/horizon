// Report per-trial failures independently from global eligibility. Timestamps cannot prove screen presentation.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
const [root]=process.argv.slice(2)
const read=file=>JSON.parse(readFileSync(join(root,file+'.json')))
const optional=file=>existsSync(join(root,file+'.json'))?read(file):null
const manifest=read('measurements')
const edits=read('edits')
const signals=read('signals')
const review=read('review')
const audit=optional('audit')
const pins=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url)))
assert(manifest.complete&&manifest.sessions===60)
assert.equal(edits.length,12)
assert.equal(review.length,20)
const {build}=manifest.machine
const trials=manifest.records.filter(r=>r.policy==='B')
const starts=[]
const contrasts=[]
const timing=[]
const motion=[]
const phy=[]
const range=values=>{
  const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b)
  return sorted.length===values.length?[sorted[0],(sorted[Math.floor((sorted.length-1)/2)]+sorted[Math.floor(sorted.length/2)])/2,sorted.at(-1)]:null
}
for(const {api,observation,run,first,segments,transition} of trials){
  const other=manifest.records.find(t=>t.policy==='A'&&t.api===api&&t.observation===observation&&t.run===run)
  assert(other)
  const peak=s=>Math.max(...s.map(v=>v.peak))
  const extra=peak(segments)-peak(other.segments)
  starts.push({api,observation,run,extra,ready:first.readyMs,firstCompletion:first.doneMs,
    extraCompletion:first.doneMs-first.readyMs-other.first.doneMs+other.first.readyMs,
    firstHybridIndex:transition.firstReady,display:first.shownMs})
}
for(const api of ['webgpu','webgl2']){
  const shots=trials.filter(r=>r.api===api)
  const parts=shots.flatMap(r=>r.segments)
  const failures=parts.filter(s=>s.status!=='pass')
  const sets=starts.filter(s=>s.api===api)
  const operations=edits.filter(s=>s.api===api).flatMap(r=>[r.edit.p95,r.undo.p95])
  const rate=parts.filter(r=>r.fps>=60).length
  timing.push({api,rate,passed:parts.length-failures.length,displayed:parts.filter(s=>s.display==='pass').length,
    segments:parts.length,fps:range(parts.map(s=>s.fps)),p95:range(parts.map(s=>s.p95)),ties:range(parts.map(s=>s.ties)),
    main:range(parts.map(s=>s.main)),refresh:range(parts.map(s=>s.refresh)),total:range(parts.map(s=>s.total)),
    extra:range(sets.map(s=>s.extra)),initialCompletion:range(sets.map(s=>s.firstCompletion)),extraCompletion:range(sets.map(s=>s.extraCompletion)),
    editCompletionP95:range(operations),editsOverBudget:operations.filter(n=>n>1000/30).length})
  const scores=read(api+'/summary')
  assert.equal(scores.build,build)
  const targets={}
  const checks=[]
  for(const {id,size,roi} of pins.views){
    const still=read(api+'/'+id)
    assert.equal(still.build,build)
    const metric=signals.find(r=>r.id===id&&r.api===api)
    assert(metric.fixed&&metric.build===build&&metric.regions.full.mismatch===0)
    const shot=review.filter(r=>r.api===api&&r.id===id)
    assert.equal(shot.length,2)
    assert.equal(shot.find(r=>r.host==='standalone').build,build)
    for(const group of shot)assert.deepEqual(group.size,size)
    for(const [name,g] of Object.entries(still.regions)){
      targets[id+'.'+name]=g.indirect
      for(const k of ['indirect','total']){
        const {base,next,noise}=g[k]
        if(next>Math.max(base,noise))checks.push({id,name,k,base,next,noise})
      }
    }
    const moving=optional(api+'/'+id+'-motion')
    if(!moving)continue
    assert.equal(moving.samples.length,24)
    const extra=optional(api+'/'+id+'-extremes')
    const shots=[...moving.samples,...(extra?.samples??[])]
    for(const sample of shots)assert.deepEqual(Object.keys(sample.regions).sort(),['full',...Object.keys(roi??{})].sort())
    const errors=[]
    for(const {name,i,regions} of shots)for(const [label,v] of Object.entries(regions)){
      for(const key of ['indirect','total'])if(!v[key].pass)errors.push({name,i,label,key,...v[key]})
    }
    motion.push({id,api,observations:shots.length,failures:errors.length,failuresByChannel:['indirect','total'].map(k=>errors.filter(v=>v.key===k).length),
      worstExcess:errors.sort((a,b)=>b.b-Math.max(b.noise,b.a)-(a.b-Math.max(a.noise,a.a)))[0]??null})
  }
  const keys=[['tower.bridge'],['basin.shoulder','detail.left']]
  contrasts.push({api,status:scores.byScene,regression:checks,quality:keys.map(group=>{
    const base=group.reduce((t,k)=>t+targets[k].base,0)/group.length
    const next=group.reduce((t,k)=>t+targets[k].next,0)/group.length
    return {group,base,next,improvement:base>0?1-next/base:null}
  })})
  const basis=optional('chamber/'+api+'-basis')
  phy.push({api,mode:'basis',uniform:basis?.value.results[0].max??null,
    impulse:basis?Math.max(...basis.value.results.slice(1).map(s=>s.max)):null})
  for(const mode of ['moments','distance','reset']){
    const result=optional('chamber/'+api+'-'+mode)?.result
    phy.push({api,mode,ratio:result?.ratio??null,reset:result?.reset??null})
  }
}
console.log(JSON.stringify({schema:'lighting.04.result',build,starts,timing,contrasts,motion,phy,
  inspectedFrames:audit?.frames??0,inspectionErrors:audit?.errors??null,
  confirmedDisplay:manifest.display,throughput:manifest.throughput,
  peakBytesAreResourceEstimates:true},(_,x)=>typeof x==='number'&&!Number.isInteger(x)?Number(x.toFixed(7)):x))
