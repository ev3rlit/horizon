// Compare the native primary-coverage bit sets and emitted-light checksums at every index.
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
const [a,b,scores,partial,baseline,baselineLayers]=process.argv.slice(2)
function coverageOf(api,id){
  const file=join(scores,api,id+'.json')
  if(existsSync(file))return JSON.parse(readFileSync(file)).coverage
  // A rejected colour channel can leave a complete surface snapshot. Reuse the
  // mask count only on bit-identical surfaces. Never copy radiometry or support.
  assert(partial&&baseline&&baselineLayers,'Missing score for '+file)
  const stem=['standalone',api,id,'B',1,'layers'].join('-')
  const ref=JSON.parse(readFileSync(join(baseline,api,id+'.json')))
  const meta=readFileSync(join(baselineLayers,stem+'.json'))
  assert.equal(digest(meta),ref.inputs[1])
  const mask=JSON.parse(meta).files.surface
  const raw=readFileSync(join(partial,stem+'-surface.u8'))
  assert.equal(digest(raw),mask.sha256)
  const {visible,mismatchesB}=ref.coverage
  return {visible,mismatchesB,maskOnly:mask.sha256}
}
const pins=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url)))
const digest=data=>createHash('sha256').update(data).digest('hex')
const receipts=new Map()
const percentile=(array,q)=>{
  const values=array.slice().sort((a,b)=>a-b)
  return values.length?values[Math.ceil(q*values.length)-1]:null
}
function receipt(id,api,role,part,name=part){
  const dir=role==='B'?b:a
  const make=tag=>join(dir,[id,api,role,tag,720].join('-')+'.json.gz')
  const path=existsSync(make(part))?make(part):make(name)
  if(!receipts.has(path)){
    const bytes=readFileSync(path)
    const r=JSON.parse(gunzipSync(bytes))
    assert.deepEqual([r.errors,r.id,r.api,r.role,r.length],[[],id,api,role,720])
    receipts.set(path,{...r,sha256:digest(bytes)})
  }
  return receipts.get(path)
}
const rows=[]
for(const {id,field,values,size,source,stillView} of pins.views)for(const api of ['webgl2','webgpu']){
  const fixed=receipt(id,api,'B','still')
  const s=fixed.rows
  const coverage=coverageOf(api,id)
  assert(s.length&&s.at(-1).completed>=2500)
  for(const v of s){
    assert.deepEqual([v.mask,v.emit,v.viewKey,v.sourceKey,v.invalid,v.stale],
      [s[0].mask,s[0].emit,stillView[0],source[0],0,0])
  }
  const {visible,mismatchesB}=coverage
  const floor=r=>Math.max(0,r.covered-mismatchesB)/visible
  const ceil=r=>Math.min(1,r.covered/visible)
  const deadline=s.filter(r=>r.completed<=2000)
  const intervals=s.filter(r=>r.completed>2000)
  const last=deadline.at(-1)
  const reference={visible,mismatchesB,maskOnly:coverage.maskOnly}
  const still={proof:fixed.sha256,reference,frames:s.length,visible:s[0].visible,within:deadline.length,
    at:last?.completed??null,bounds:last?[floor(last),ceil(last)]:null,available:last?.nonzero??null,
    maxByDeadline:deadline.length?Math.max(...deadline.map(ceil)):null,
    firstConfirmed:deadline.find(r=>floor(r)>=.9)?.completed??null,
    floorAfter:Math.min(...intervals.map(floor)),ageP95:percentile(deadline.flatMap(r=>r.ages),.95)}
  for(const [n,name] of pins.segments.entries()){
    const pair=['A','B'].map(role=>receipt(id,api,role,n<2?'start':'end',name))
    const [left,right]=pair.map(side=>side.rows.filter(r=>r.name===name))
    assert.deepEqual([left.length,right.length],[720,720])
    assert.equal(pair[1].build,fixed.build)
    const maskMismatch=[],emissionMismatch=[],invalid=[],previous=[],badInput=[]
    let worst=0,peak=0
    for(const [i,r] of right.entries()){
      const original=left[i]
      assert.deepEqual([i,r.viewKey,r.sourceKey,original.sourceKey],[original.i,original.viewKey,source[n===2?1:0],r.sourceKey])
      assert.equal(r.i,i)
      assert(original.visible<=size[0]*size[1]&&r.visible<=size[0]*size[1])
      if(original.mask!==r.mask||r.visible!==original.visible)maskMismatch.push(i)
      if(original.emit!==r.emit)emissionMismatch.push(i)
      if(r.invalid||original.invalid)invalid.push(i)
      if(r.stale)previous.push(i)
      const [gain,seam,direction]=r.controlled
      const value=field==='gain'?gain:field==='seam'?seam:-Math.sign(direction[0])
      if(value!==values[n]||JSON.stringify(r.controlled)!==JSON.stringify(original.controlled))badInput.push(i)
      const ratio=x=>x.covered/x.visible
      if(ratio(r)<ratio(right[worst]))worst=i
      if(ratio(r)>ratio(right[peak]))peak=i
    }
    rows.push({id,api,name,field,frames:right.length,builds:pair.map(v=>v.build),proof:pair.map(v=>v.sha256),
      maskMismatch,emissionMismatch,badInput,invalid,previous,
      coverage:{worst,peak,low:right[worst].covered/right[worst].visible,high:right[peak].covered/right[peak].visible},
      ageP95:percentile(right.flatMap(r=>r.ages),.95),...(n?{}:{still})})
  }
}
assert.equal(rows.length,40)
const errors=rows.flatMap(({id,api,name,maskMismatch,emissionMismatch,badInput,invalid,previous})=>
  Object.entries({maskMismatch,emissionMismatch,badInput,invalid,previous}).filter(([,v])=>v.length).map(([metric,v])=>({id,api,name,metric,count:v.length,first:v[0]})))
console.log(JSON.stringify({frames:rows.reduce((a,r)=>a+r.frames,0),errors,rows}))
if(errors.length)process.exitCode=1
